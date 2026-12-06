import { Router } from "express";
import fs from "fs";
import path from "path";
import { ObjectId } from "mongodb";
import { fileURLToPath } from "url";
import { requireUser } from "../auth.js";
import { getDb } from "../db.js";

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function problemOut(p) {
  const cat = p.category || p.section || "";
  const sub = p.subtopic || p.subsection || "";
  const title = p.title || p.problem || "";
  const practice_links = p.practice_links || p.sources || [];
  const algos = p.algos || p.algorithms || [];

  let platform = p.platform || "";
  let practice_url = p.practice_url || "";
  if (!platform && Array.isArray(practice_links) && practice_links.length > 0) {
    platform = practice_links[0]?.platform || "";
  }
  if (!practice_url && Array.isArray(practice_links) && practice_links.length > 0) {
    practice_url = practice_links[0]?.url || "";
  }

  return {
    id: String(p._id || p.id),
    category: cat,
    subtopic: sub,
    title,
    section: cat,
    subsection: sub,
    problem: title,
    platform,
    practice_url,
    article_url: p.article_url || "",
    youtube_url: p.youtube_url || "",
    difficulty: p.difficulty || "Medium",
    status: p.status || "unsolved",
    starred: Boolean(p.starred),
    note: String(p.note || ""),
    revision: p.revision || "Unrevised",
    order: p.order || 0,
    algos,
    algorithms: algos,
    deleted: Boolean(p.deleted),
    practice_links,
    sources: practice_links,
    created_at: p.created_at || new Date(),
  };
}

function loadProblemsJsonFallback() {
  const jsonPath = path.resolve(__dirname, "../../problems.json");
  if (!fs.existsSync(jsonPath)) return [];
  const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  const list = Array.isArray(raw) ? raw : raw.problems || [];
  return list
    .filter((p) => (p.title || p.problem || "").trim())
    .map((p, idx) => {
      let practice_links = p.practice_links || p.sources || [];
      if (!practice_links.length && p.practice && typeof p.practice === "object") {
        for (const [k, urls] of Object.entries(p.practice)) {
          const plat =
            k === "leetcode"
              ? "LeetCode"
              : k === "gfg"
                ? "GeeksforGeeks"
                : k === "naukri" || k === "code360"
                  ? "CodingNinjas"
                  : k.charAt(0).toUpperCase() + k.slice(1);
          if (Array.isArray(urls)) {
            for (const u of urls) if (u) practice_links.push({ platform: plat, url: u });
          }
        }
      }
      return {
        category: (p.category || "ARRAY").trim(),
        subtopic: (p.subtopic || "General").trim(),
        title: (p.title || p.problem || "").trim(),
        difficulty: p.difficulty || "Medium",
        status: p.status || (p.done ? "done" : "unsolved"),
        starred: Boolean(p.starred),
        note: String(p.note || p.notes || ""),
        revision: typeof p.revision === "string" ? p.revision : "Unrevised",
        article_url: (p.article_url || p.article || "").trim(),
        youtube_url: (p.youtube_url || p.youtube || "").trim(),
        practice_links,
        algorithms: p.algorithms || p.algos || [],
        order: p.order || idx + 1,
      };
    });
}

async function seedUserProblems(userId, reset = false) {
  const db = getDb();
  if (!reset) {
    const existing = await db.collection("problems").countDocuments({ user_id: userId });
    if (existing > 0) return 0;
  } else {
    await Promise.all([
      db.collection("problems").deleteMany({ user_id: userId }),
      db.collection("categories").deleteMany({ user_id: userId }),
      db.collection("subtopics").deleteMany({ user_id: userId }),
    ]);
  }

  let items = await db.collection("default_problems").find({}).sort({ _id: 1 }).toArray();
  if (!items.length) items = loadProblemsJsonFallback();
  if (!items.length) return 0;

  const now = new Date();
  const toInsert = [];
  const catOrder = [];
  const catSubMap = new Map();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const sec = (item.section || item.category || "Uncategorized").trim();
    const sub = (item.subsection || item.subtopic || "General").trim();
    const title = (item.problem || item.title || "").trim();
    if (!title) continue;

    const sources = item.sources || item.practice_links || [];
    const algos = item.algorithms || item.algos || [];
    toInsert.push({
      user_id: userId,
      id_str: item.id || `alg-${i + 1}`,
      section: sec,
      category: sec,
      subsection: sub,
      subtopic: sub,
      problem: title,
      title,
      difficulty: item.difficulty || "Medium",
      algorithms: algos,
      algos,
      patterns: item.patterns || [],
      sources,
      practice_links: sources,
      article_url: item.article_url || "",
      youtube_url: item.youtube_url || "",
      status: item.status || "unsolved",
      starred: Boolean(item.starred),
      revision: item.revision || "Unrevised",
      note: String(item.note || ""),
      order: item.order || i + 1,
      created_at: now,
      deleted: false,
    });

    if (!catSubMap.has(sec)) {
      catOrder.push(sec);
      catSubMap.set(sec, new Set());
    }
    if (sub) catSubMap.get(sec).add(sub);
  }

  const catDocs = [];
  const catIdMap = {};
  for (const name of catOrder) {
    const _id = new ObjectId();
    catDocs.push({ _id, user_id: userId, name, created_at: now });
    catIdMap[name] = String(_id);
  }
  if (catDocs.length) await db.collection("categories").insertMany(catDocs);

  const subDocs = [];
  for (const [catName, subs] of catSubMap.entries()) {
    for (const sname of subs) {
      subDocs.push({ _id: new ObjectId(), user_id: userId, category_id: catIdMap[catName], name: sname, created_at: now });
    }
  }
  if (subDocs.length) await db.collection("subtopics").insertMany(subDocs);
  if (toInsert.length) await db.collection("problems").insertMany(toInsert);
  return toInsert.length;
}

async function ensureCatAndSub(db, userId, cat, sub) {
  const now = new Date();
  if (!cat) return;
  let cDoc = await db.collection("categories").findOne({ user_id: userId, name: cat });
  let cId;
  if (!cDoc) {
    const ins = await db.collection("categories").insertOne({ user_id: userId, name: cat, created_at: now });
    cId = String(ins.insertedId);
  } else {
    cId = String(cDoc._id);
  }
  if (sub && cId) {
    const sDoc = await db.collection("subtopics").findOne({ user_id: userId, category_id: cId, name: sub });
    if (!sDoc) {
      await db.collection("subtopics").insertOne({ user_id: userId, category_id: cId, name: sub, created_at: now });
    }
  }
}

router.get("/", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const { category, status, starred, difficulty, deleted } = req.query;

    if (deleted !== "true") {
      const count = await db.collection("problems").countDocuments({ user_id: req.userId });
      if (count === 0) await seedUserProblems(req.userId);
    }

    const flt = { user_id: req.userId };
    if (category) flt.$or = [{ category }, { section: category }];
    if (status) flt.status = status;
    if (starred === "true" || starred === "false") flt.starred = starred === "true";
    if (difficulty) flt.difficulty = difficulty;
    if (deleted === "true") flt.deleted = true;
    else flt.deleted = { $ne: true };

    const docs = await db.collection("problems").find(flt).sort({ order: 1 }).toArray();
    res.json(docs.map(problemOut));
  } catch (err) {
    next(err);
  }
});

router.post("/seed", requireUser, async (req, res, next) => {
  try {
    const reset = req.query.reset === "true";
    const db = getDb();
    if (!reset && (await db.collection("problems").countDocuments({ user_id: req.userId })) > 0) {
      return res.json({ status: "ok", seeded_count: 0, message: "Already seeded" });
    }
    const seeded_count = await seedUserProblems(req.userId, reset);
    res.json({ status: "ok", seeded_count });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const b = req.body || {};
    const cat = b.category || b.section || "Uncategorized";
    const sub = b.subtopic || b.subsection || "General";
    const title = b.title || b.problem || "";
    const sources = b.practice_links || b.sources || [];
    const algos = b.algos || b.algorithms || [];
    const now = new Date();

    const doc = {
      user_id: req.userId,
      category: cat,
      section: cat,
      subtopic: sub,
      subsection: sub,
      title,
      problem: title,
      platform: b.platform || "",
      practice_url: b.practice_url || "",
      article_url: b.article_url || "",
      youtube_url: b.youtube_url || "",
      difficulty: b.difficulty || "Medium",
      status: b.status || "unsolved",
      starred: Boolean(b.starred),
      note: String(b.note || ""),
      revision: b.revision || "Unrevised",
      order: b.order ?? Date.now(),
      practice_links: sources,
      sources,
      algos,
      algorithms: algos,
      deleted: Boolean(b.deleted),
      created_at: now,
    };

    const r = await db.collection("problems").insertOne(doc);
    await ensureCatAndSub(db, req.userId, cat, sub);
    res.status(201).json(problemOut({ ...doc, _id: r.insertedId }));
  } catch (err) {
    next(err);
  }
});

router.delete("/section/:categoryName", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const categoryName = req.params.categoryName;
    await db.collection("problems").updateMany(
      { user_id: req.userId, $or: [{ category: categoryName }, { section: categoryName }] },
      { $set: { deleted: true } }
    );
    const cat = await db.collection("categories").findOne({ user_id: req.userId, name: categoryName });
    if (cat) {
      await db.collection("subtopics").deleteMany({ category_id: String(cat._id) });
      await db.collection("categories").deleteOne({ _id: cat._id });
    }
    res.json({ status: "ok" });
  } catch (err) {
    next(err);
  }
});

router.delete("/all", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    await db.collection("problems").updateMany({ user_id: req.userId }, { $set: { deleted: true } });
    await db.collection("categories").deleteMany({ user_id: req.userId });
    await db.collection("subtopics").deleteMany({ user_id: req.userId });
    res.json({ status: "ok" });
  } catch (err) {
    next(err);
  }
});

router.post("/empty-trash", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const r = await db.collection("problems").deleteMany({ user_id: req.userId, deleted: true });
    res.json({ status: "ok", deleted_count: r.deletedCount });
  } catch (err) {
    next(err);
  }
});

router.post("/restore-all", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    await db.collection("problems").updateMany({ user_id: req.userId, deleted: true }, { $set: { deleted: false } });
    const docs = await db.collection("problems").find({ user_id: req.userId, deleted: { $ne: true } }).toArray();
    for (const p of docs) {
      await ensureCatAndSub(db, req.userId, p.category || p.section || "", p.subtopic || p.subsection || "");
    }
    res.json({ status: "ok" });
  } catch (err) {
    next(err);
  }
});

router.post("/bulk-status", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const oids = (req.body?.ids || []).filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
    if (!oids.length) return res.json([]);
    await db.collection("problems").updateMany(
      { _id: { $in: oids }, user_id: req.userId },
      { $set: { status: req.body?.status || "unsolved" } }
    );
    const docs = await db.collection("problems").find({ _id: { $in: oids }, user_id: req.userId }).toArray();
    res.json(docs.map(problemOut));
  } catch (err) {
    next(err);
  }
});

router.post("/sync", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    let synced = 0;
    for (const p of req.body?.problems || []) {
      const title = p.title || p.problem;
      if (!title) continue;
      const cat = p.category || p.section || "Uncategorized";
      const sub = p.subtopic || p.subsection || "General";
      const sources = p.practice_links || p.practiceLinks || p.sources || [];
      const algos = p.algos || p.algorithms || [];
      await db.collection("problems").updateOne(
        { user_id: req.userId, $or: [{ title }, { problem: title }] },
        {
          $set: {
            user_id: req.userId,
            category: cat,
            section: cat,
            subtopic: sub,
            subsection: sub,
            title,
            problem: title,
            difficulty: p.difficulty || "Medium",
            status: p.status || "unsolved",
            starred: Boolean(p.starred),
            note: String(p.note || ""),
            revision: p.revision || "Unrevised",
            article_url: p.article_url || p.articleUrl || "",
            youtube_url: p.youtube_url || p.youtubeUrl || "",
            practice_links: sources,
            sources,
            algos,
            algorithms: algos,
            deleted: Boolean(p.deleted),
            updated_at: new Date(),
          },
        },
        { upsert: true }
      );
      synced++;
    }
    res.json({ status: "ok", synced });
  } catch (err) {
    next(err);
  }
});

router.get("/export", requireUser, async (req, res, next) => {
  try {
    const db = getDb();
    const fmt = req.query.fmt === "csv" ? "csv" : "json";
    const docs = await db.collection("problems").find({ user_id: req.userId }).sort({ order: 1 }).toArray();
    const rows = docs.map(problemOut);
    if (fmt === "json") {
      res.setHeader("Content-Disposition", "attachment; filename=problems.json");
      return res.json(rows);
    }
    const fields = ["id", "category", "subtopic", "title", "platform", "difficulty", "status", "starred", "revision"];
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [fields.join(","), ...rows.map((r) => fields.map((f) => esc(r[f])).join(","))].join("\n");
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=problems.csv");
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ detail: "Invalid problem ID" });
    const db = getDb();
    const b = req.body || {};
    const data = { ...b };
    if (b.category !== undefined || b.section !== undefined) {
      data.category = data.section = b.category ?? b.section;
    }
    if (b.subtopic !== undefined || b.subsection !== undefined) {
      data.subtopic = data.subsection = b.subtopic ?? b.subsection;
    }
    if (b.title !== undefined || b.problem !== undefined) {
      data.title = data.problem = b.title ?? b.problem;
    }
    if (b.practice_links !== undefined || b.sources !== undefined) {
      data.practice_links = data.sources = b.practice_links ?? b.sources;
    }
    if (b.algos !== undefined || b.algorithms !== undefined) {
      data.algos = data.algorithms = b.algos ?? b.algorithms;
    }
    delete data.id;
    delete data._id;
    delete data.user_id;

    const updated = await db
      .collection("problems")
      .findOneAndUpdate({ _id: new ObjectId(req.params.id), user_id: req.userId }, { $set: data }, { returnDocument: "after" });
    if (!updated) return res.status(404).json({ detail: "Problem not found" });
    res.json(problemOut(updated));
  } catch (err) {
    next(err);
  }
});

router.post("/:id/restore", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ detail: "Invalid problem ID" });
    const db = getDb();
    const updated = await db
      .collection("problems")
      .findOneAndUpdate({ _id: new ObjectId(req.params.id), user_id: req.userId }, { $set: { deleted: false } }, { returnDocument: "after" });
    if (!updated) return res.status(404).json({ detail: "Problem not found" });
    await ensureCatAndSub(db, req.userId, updated.category || updated.section, updated.subtopic || updated.subsection);
    res.json(problemOut(updated));
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", requireUser, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ detail: "Invalid problem ID" });
    const db = getDb();
    const permanent = req.query.permanent === "true";
    if (permanent) {
      const r = await db.collection("problems").deleteOne({ _id: new ObjectId(req.params.id), user_id: req.userId });
      if (r.deletedCount === 0) return res.status(404).json({ detail: "Problem not found" });
    } else {
      const r = await db
        .collection("problems")
        .updateOne({ _id: new ObjectId(req.params.id), user_id: req.userId }, { $set: { deleted: true } });
      if (r.matchedCount === 0) return res.status(404).json({ detail: "Problem not found" });
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
