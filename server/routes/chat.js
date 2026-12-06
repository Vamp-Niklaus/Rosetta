import { Router } from "express";
import { ObjectId } from "mongodb";
import { requireUser } from "../auth.js";
import { getDb } from "../db.js";

const router = Router();

function getLlmConfig() {
  if (process.env.GROQ_API_KEY) {
    return {
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: process.env.GROQ_API_KEY,
      model: "llama-3.3-70b-versatile",
    };
  }
  if (process.env.NVIDIA_API_KEY) {
    return {
      url: "https://integrate.api.nvidia.com/v1/chat/completions",
      key: process.env.NVIDIA_API_KEY,
      model: "meta/llama-3.3-70b-instruct",
    };
  }
  return null;
}

router.post("/sheet-assist", requireUser, async (req, res, next) => {
  try {
    const llm = getLlmConfig();
    if (!llm) {
      return res.status(400).json({ detail: "AI assistant not configured (set GROQ_API_KEY or NVIDIA_API_KEY in .env)" });
    }
    const data = req.body || {};
    const system = [
      "You maintain a competitive-programming problem sheet.",
      'Reply ONLY with JSON: {"reply": string, "actions": Action[] }.',
      'Action = { "op": "add"|"update"|"delete", "title": string, "newTitle"?: string, "category"?: string, "subtopic"?: string, "difficulty"?: "Easy"|"Medium"|"Hard", "platform"?: string, "practiceUrl"?: string, "articleUrl"?: string, "youtubeUrl"?: string, "algos"?: string[] }',
      `Existing categories: ${(data.categories || []).join(", ")}`,
      `Existing subtopics: ${(data.subtopics || []).join(", ")}`,
      `Existing algorithm tags: ${(data.algos || []).slice(0, 100).join(", ")}`,
      `Sample problems: ${(data.titles || []).slice(0, 120).join(" | ")}`,
      "Keep reply under 40 words. Return empty actions array if nothing should change.",
    ].join("\n");

    const resp = await fetch(llm.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${llm.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: llm.model,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: String(data.message || "") },
        ],
      }),
    });
    if (!resp.ok) {
      return res.status(resp.status).json({ detail: `LLM request failed (${resp.status})` });
    }
    const json = await resp.json();
    const raw = json.choices?.[0]?.message?.content || "{}";
    try {
      const parsed = JSON.parse(raw);
      return res.json({ reply: parsed.reply || "Done.", actions: parsed.actions || [] });
    } catch {
      return res.json({ reply: raw.slice(0, 400), actions: [] });
    }
  } catch (err) {
    next(err);
  }
});

router.post("/", requireUser, async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const sendEvent = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);

  try {
    const db = getDb();
    const { message, context = "dsa", session_id } = req.body || {};
    let sid = session_id;
    if (!sid) {
      const sDoc = await db.collection("chat_sessions").insertOne({
        user_id: req.userId,
        context,
        created_at: new Date(),
      });
      sid = String(sDoc.insertedId);
    }
    sendEvent({ type: "session_id", session_id: sid });

    if (message) {
      await db.collection("chat_messages").insertOne({
        session_id: sid,
        role: "user",
        content: String(message),
        created_at: new Date(),
      });
    }

    const llm = getLlmConfig();
    if (!llm) {
      sendEvent({ type: "token", content: "AI chat requires `GROQ_API_KEY` or `NVIDIA_API_KEY` in `.env`." });
      res.write("data: [DONE]\n\n");
      return res.end();
    }

    const history = await db
      .collection("chat_messages")
      .find({ session_id: sid })
      .sort({ created_at: 1 })
      .limit(12)
      .toArray();

    const [totalCount, solvedCount] = await Promise.all([
      db.collection("problems").countDocuments({ user_id: req.userId, deleted: { $ne: true } }),
      db.collection("problems").countDocuments({ user_id: req.userId, status: "done", deleted: { $ne: true } }),
    ]);

    const sysPrompt = `You are a concise, expert competitive programming & DSA assistant inside Rosetta Workspace (${context.toUpperCase()} Sheet). The user has ${solvedCount}/${totalCount} problems solved. Give crisp intuition, complexity analysis, and practical tips.`;

    const resp = await fetch(llm.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${llm.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: llm.model,
        stream: true,
        messages: [
          { role: "system", content: sysPrompt },
          ...history.map((h) => ({ role: h.role, content: h.content })),
        ],
      }),
    });

    if (!resp.ok || !resp.body) {
      sendEvent({ error: `Assistant error (${resp.status})` });
      res.write("data: [DONE]\n\n");
      return res.end();
    }

    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let fullReply = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const payload = line.slice(6).trim();
        if (payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload);
          const tok = parsed.choices?.[0]?.delta?.content;
          if (tok) {
            fullReply += tok;
            sendEvent({ type: "token", content: tok });
          }
        } catch {}
      }
    }

    if (fullReply) {
      await db.collection("chat_messages").insertOne({
        session_id: sid,
        role: "assistant",
        content: fullReply,
        created_at: new Date(),
      });
    }
    res.write("data: [DONE]\n\n");
    res.end();
  } catch (err) {
    sendEvent({ type: "error", content: err.message || "Chat error" });
    res.write("data: [DONE]\n\n");
    res.end();
  }
});

router.delete("/session/:sessionId", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    if (ObjectId.isValid(req.params.sessionId)) {
      await db.collection("chat_sessions").deleteOne({ _id: new ObjectId(req.params.sessionId), user_id: req.userId });
    }
    await db.collection("chat_messages").deleteMany({ session_id: req.params.sessionId });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
