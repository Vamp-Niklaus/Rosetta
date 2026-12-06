import { useState, useEffect, useRef, type ReactNode } from "react";
import { streamChat, clearChatSession, api } from "@/lib/api";
import { motion, AnimatePresence } from "framer-motion";
import { X, Send, Bot, Loader2, Plus, RotateCcw, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { marked } from "marked";

interface Message {
  role: "user" | "assistant";
  content: string;
}

interface ActionRequired {
  type: "delete_problem" | "delete_section" | "client_tool";
  id?: string;
  name?: string;
  title?: string;
  args?: any;
}

interface AddProblemPayload {
  title: string;
  category: string;
  subtopic: string;
  difficulty: string;
  platform?: string; // deprecated
  practice_url?: string; // deprecated
  article_url?: string;
  youtube_url?: string;
  practice_links?: { platform: string; url: string }[];
}

interface ChatBotProps {
  context: "dsa" | "algo";
  onAddProblem?: (payload: AddProblemPayload) => void;
  onAddMultipleProblems?: (payloads: AddProblemPayload[]) => void;
  onRefresh?: () => void;
  onClose: () => void;
}

function parseAddProblem(content: string): AddProblemPayload | null {
  const match = content.match(/```json\s*([\s\S]*?)```/);
  if (!match) return null;
  try {
    const data = JSON.parse(match[1]);
    if (data.action === "add_problem") return data;
  } catch {}
  return null;
}

function parseAddMultipleProblems(content: string): AddProblemPayload[] | null {
  const match = content.match(/```json\s*([\s\S]*?)```/);
  if (!match) return null;
  try {
    const data = JSON.parse(match[1]);
    if (data.action === "add_multiple_problems" && Array.isArray(data.problems)) {
      return data.problems;
    }
  } catch {}
  return null;
}

export function ChatBot({ context, onAddProblem, onAddMultipleProblems, onRefresh, onClose }: ChatBotProps) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content:
        context === "dsa"
          ? "Hi! I can help you with DSA problems, explain algorithms, or suggest what to practice next. Ask me anything!"
          : "Hi! I'm your algorithm strategy assistant. Ask me about algorithm patterns, complexity, or optimization techniques.",
    },
  ]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [actionReq, setActionReq] = useState<ActionRequired | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const toolCallCountRef = useRef(0);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const send = async (
    overrideMsg?: string, 
    toolResult?: { tool_call_id: string; name: string; args: any; content: string }
  ) => {
    const msg = overrideMsg ?? input.trim();
    if ((!msg && !toolResult) || streaming) return;
    setInput("");
    
    // Clear pending action if user types something, unless we're just sending a tool result
    if (actionReq && !toolResult) {
      if (msg.toLowerCase() !== "yes" && msg.toLowerCase() !== "no") {
         setActionReq(null);
      }
    }

    if (!toolResult) {
      toolCallCountRef.current = 0;
      const userMsg: Message = { role: "user", content: msg };
      setMessages((m) => [...m, userMsg]);
    } else {
      toolCallCountRef.current += 1;
      if (toolCallCountRef.current > 3) {
        setStreaming(false);
        setMessages((m) => [
          ...m,
          {
            role: "assistant",
            content: "⚠️ Tool call limit reached (max 3 steps per turn) to prevent buffering and conserve tokens.",
          },
        ]);
        return;
      }
    }
    
    setStreaming(true);

    if (!toolResult) {
      const assistantMsg: Message = { role: "assistant", content: "" };
      setMessages((m) => [...m, assistantMsg]);
    }

    try {
      for await (const payload of streamChat(msg, context, sessionIdRef.current, toolResult)) {
        if (payload.type === "session_id") {
          setSessionId(payload.session_id);
          sessionIdRef.current = payload.session_id;
        } else if (payload.type === "token") {
          setMessages((m) => {
            const copy = [...m];
            copy[copy.length - 1] = {
              ...copy[copy.length - 1],
              content: copy[copy.length - 1].content + payload.content,
            };
            return copy;
          });
        } else if (payload.type === "action") {
          const action = payload.action;
          if (action.type === "client_tool") {
            // Execute the tool locally!
            const { name, args } = action;
            try {
              let output = "";
              if (name === "query_db") {
                const { collection, query, select, limit, count_only } = args;
                let results: any[] = [];
                const isDeletedQuery = query?.deleted === true;

                if (collection === "problems") {
                  try {
                    const serverProblems = await api.problems.list({ deleted: isDeletedQuery });
                    if (Array.isArray(serverProblems)) results = serverProblems;
                  } catch {}

                  // Apply additional property query filters (category, subtopic, status, difficulty)
                  results = results.filter((p) => {
                    let match = true;
                    for (const [k, v] of Object.entries(query || {})) {
                      if (k === "deleted") continue;
                      if ((p as any)[k] !== v) match = false;
                    }
                    return match;
                  });
                } else if (collection === "categories") {
                  try {
                    results = await api.sections.listCategories();
                  } catch {}
                } else if (collection === "subtopics") {
                  results = [];
                }

                if (count_only) {
                  output = JSON.stringify({ count: results.length });
                } else {
                  let processed = results;
                  if (Array.isArray(select) && select.length > 0) {
                    processed = results.map(r => {
                      const item: Record<string, any> = {};
                      for (const field of select) {
                        const camelField = field === "article_url" ? "articleUrl" :
                                           field === "youtube_url" ? "youtubeUrl" :
                                           field === "practice_links" ? "practiceLinks" : field;
                        if (r[camelField] !== undefined) item[field] = r[camelField];
                        else if (r[field] !== undefined) item[field] = r[field];
                      }
                      return item;
                    });
                  } else {
                    processed = results.map(r => {
                      const { note, ...lean } = r;
                      return lean;
                    });
                  }

                  const maxLimit = limit && limit > 0 ? Math.min(limit, 30) : 30;
                  if (processed.length > maxLimit) {
                    output = JSON.stringify({
                      total_matching: processed.length,
                      showing: maxLimit,
                      message: `Output capped at ${maxLimit} items to save context tokens.`,
                      results: processed.slice(0, maxLimit)
                    });
                  } else {
                    output = JSON.stringify(processed);
                  }
                }
              } else if (name === "add_section") {
                await api.sections.createCategory(args.name);
                output = `Section '${args.name}' created successfully.`;
                onRefresh?.();
              } else if (name === "add_problem") {
                if (onAddProblem) onAddProblem(args as AddProblemPayload);
                output = `Problem added to backend database successfully.`;
              } else if (name === "add_multiple_problems") {
                if (onAddMultipleProblems) onAddMultipleProblems(args.problems as AddProblemPayload[]);
                output = `Problems added to backend database successfully.`;
              } else if (name === "update_problem") {
                const problemId = String(args.id !== undefined ? args.id : args.problem_id);
                const patch: any = {};
                const u = args.updates || {};
                if (u.title !== undefined) patch.title = u.title;
                if (u.category !== undefined) patch.category = u.category;
                if (u.subtopic !== undefined) patch.subtopic = u.subtopic;
                if (u.difficulty !== undefined) patch.difficulty = u.difficulty;
                if (u.status !== undefined) patch.status = u.status;
                if (u.starred !== undefined) patch.starred = u.starred;
                if (u.revision !== undefined) patch.revision = u.revision;
                if (u.note !== undefined) patch.note = u.note;
                if (u.article_url !== undefined) patch.article_url = u.article_url;
                if (u.youtube_url !== undefined) patch.youtube_url = u.youtube_url;

                await api.problems.patch(problemId, patch);
                output = `Problem ID ${problemId} updated successfully in backend database.`;
                onRefresh?.();
              } else if (name === "execute_delete_problem") {
                const pid = String(args.problem_id !== undefined ? args.problem_id : args.id);
                await api.problems.delete(pid);
                output = `Problem ID ${pid} moved to trash successfully in backend database.`;
                onRefresh?.();
              } else if (name === "recover_problem") {
                const pid = String(args.id !== undefined ? args.id : args.problem_id);
                await api.problems.restore(pid);
                output = `Problem ID ${pid} recovered from trash successfully in backend database.`;
                onRefresh?.();
              } else if (name === "execute_delete_section") {
                const sectionName = args.section_name;
                await api.problems.deleteSection(sectionName);
                output = `Section '${sectionName}' and its problems deleted from backend database.`;
                onRefresh?.();
              } else if (name === "execute_delete_all_problems") {
                await api.problems.deleteAll();
                output = `All problems moved to trash and empty sections cleared in backend database.`;
                onRefresh?.();
              } else if (name === "recover_all_problems") {
                await api.problems.restoreAll();
                output = `All deleted problems and sections recovered in backend database.`;
                onRefresh?.();
              } else if (name === "reset_default_problems") {
                const res = await api.problems.seed(false);
                if (res.seeded_count === 0) {
                  output = `Seeding skipped: You already have existing problems in your database. Default problems are only copied when your problem set is empty.`;
                } else {
                  output = `Successfully populated ${res.seeded_count} default problems from default_problems collection into your database.`;
                }
                onRefresh?.();
              }

              // Truncate output length if huge to save tokens
              if (output.length > 2500) {
                output = output.slice(0, 2500) + "... [Output truncated to 2500 chars]";
              }
                
              // Automatically send the result back!
              setTimeout(() => {
                send("", { tool_call_id: "client", name, args, content: output });
              }, 100);
            } catch (err: any) {
              setTimeout(() => {
                send("", { tool_call_id: "client", name: action.name, args: action.args, content: `Error: ${err.message}` });
              }, 100);
            }
          } else {
            setActionReq(action);
          }
        }
      }
    } catch (e: any) {
      const msg = e?.message || "Connection error or API failure.";
      setMessages((m) => {
        const copy = [...m];
        copy[copy.length - 1] = {
          ...copy[copy.length - 1],
          content: `⚠️ ${msg}`,
        };
        return copy;
      });
    } finally {
      setStreaming(false);
    }
  };

  const handleClear = async () => {
    if (sessionId) {
      try {
        await clearChatSession(sessionId);
      } catch(e) {
        toast.error("Failed to clear session.");
      }
    }
    setSessionId(null);
    setMessages([
      {
        role: "assistant",
        content: "Memory cleared. How can I help you?",
      },
    ]);
    setActionReq(null);
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  return (
    <motion.div
      id="chatbot-panel"
      initial={{ x: "100%", opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: "100%", opacity: 0 }}
      transition={{ type: "spring", damping: 25, stiffness: 200 }}
      className="fixed right-0 top-0 z-50 flex h-full w-full max-w-sm flex-col border-l border-border bg-background shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-border p-4">
        <div className="grid size-8 place-items-center rounded-lg bg-accent text-accent-foreground">
          <Bot className="size-4" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-semibold">AI Assistant</p>
          <p className="text-xs text-muted-foreground">
            {context === "dsa" ? "DSA Sheet" : "Algo Sheet"} · gpt-oss-120b (Groq)
          </p>
        </div>
        <button
          onClick={handleClear}
          title="Clear chat memory"
          className="text-muted-foreground hover:text-foreground transition-colors"
        >
          <RotateCcw className="size-4" />
        </button>
        <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
          <X className="size-5" />
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((m, i) => {
          const addPayload = m.role === "assistant" ? parseAddProblem(m.content) : null;
          const addMultiplePayloads = m.role === "assistant" ? parseAddMultipleProblems(m.content) : null;
          const hasJsonBlock = addPayload || addMultiplePayloads;
          const displayContent = hasJsonBlock
            ? m.content.replace(/```json[\s\S]*?```/, "").trim()
            : m.content;

          return (
            <div key={i} className={cn("flex gap-2", m.role === "user" && "flex-row-reverse")}>
              {m.role === "assistant" && (
                 <div className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
                  <Bot className="size-3.5" />
                </div>
              )}
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed",
                  m.role === "user"
                    ? "rounded-tr-sm bg-primary text-primary-foreground"
                    : "rounded-tl-sm border border-border bg-secondary text-secondary-foreground",
                )}
              >
                <div 
                  className="prose prose-sm dark:prose-invert max-w-none break-words leading-relaxed
                    [&>p]:mb-2 [&>p:last-child]:mb-0
                    [&>ul]:list-disc [&>ul]:pl-4 [&>ul]:mb-2 [&>ul>li]:mb-1
                    [&>ol]:list-decimal [&>ol]:pl-4 [&>ol]:mb-2 [&>ol>li]:mb-1
                    [&>pre]:bg-muted [&>pre]:text-foreground [&>pre]:rounded [&>pre]:p-2 [&>pre]:overflow-x-auto [&>pre]:mb-2
                    [&>pre>code]:bg-transparent [&>pre>code]:p-0
                    [&>code]:bg-muted [&>code]:text-foreground [&>code]:rounded [&>code]:px-1 [&>code]:py-0.5
                    [&>a]:underline [&>a]:hover:text-accent-foreground [&>a]:transition-colors"
                  dangerouslySetInnerHTML={{ __html: marked.parse(displayContent, { async: false }) as string }} 
                />
                
                {/* Embedded actions */}
                {addPayload && onAddProblem && (
                  <button
                    onClick={() => onAddProblem(addPayload)}
                    className="mt-2 flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary/90"
                  >
                    <Plus className="size-3.5" /> Add this problem
                  </button>
                )}
                
                {addMultiplePayloads && onAddMultipleProblems && (
                  <button
                    onClick={() => onAddMultipleProblems(addMultiplePayloads)}
                    className="mt-2 flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary/90"
                  >
                    <Plus className="size-3.5" /> Add all {addMultiplePayloads.length} problems
                  </button>
                )}
                
                {i === messages.length - 1 && actionReq && m.role === "assistant" && (
                  <div className="mt-3 rounded-lg border border-red-500/20 bg-red-500/10 p-3">
                    <div className="flex items-center gap-2 text-red-500 font-semibold mb-2">
                       <AlertCircle className="size-4" />
                       <span>Confirmation Required</span>
                    </div>
                    <p className="text-xs text-foreground mb-3">
                      {actionReq.type === "delete_section" 
                        ? `Are you sure you want to delete section "${actionReq.name}"?` 
                        : `Are you sure you want to delete problem "${actionReq.title}"?`}
                    </p>
                    <div className="flex gap-2">
                       <button
                         onClick={() => { setActionReq(null); send("Yes"); }}
                         className="flex-1 rounded bg-destructive py-1.5 text-xs font-bold text-destructive-foreground hover:bg-destructive/90"
                       >
                         Yes, delete
                       </button>
                       <button
                         onClick={() => { setActionReq(null); send("No"); }}
                         className="flex-1 bg-secondary hover:bg-secondary/80 text-foreground text-xs font-medium py-1.5 rounded border border-border"
                       >
                         Cancel
                       </button>
                    </div>
                  </div>
                )}
                
                {i === messages.length - 1 && streaming && m.role === "assistant" && (
                  <Loader2 className="mt-2 size-3.5 animate-spin text-muted-foreground" />
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="border-t border-border p-3">
        <div className="flex items-end gap-2 rounded-xl border border-border bg-card p-2 shadow-inner">
          <textarea
            ref={textRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKey}
            placeholder="Ask about algorithms, problems…"
            rows={1}
            className="flex-1 resize-none bg-transparent text-sm outline-none placeholder-muted-foreground"
            style={{ maxHeight: 120 }}
          />
          <button
            onClick={() => send()}
            disabled={streaming || !input.trim()}
            className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40 transition-colors shadow"
          >
            {streaming ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Send className="size-4" />
            )}
          </button>
        </div>
        <p className="mt-1 text-center text-[10px] text-muted-foreground">
          Enter to send · Shift+Enter for new line
        </p>
      </div>
    </motion.div>
  );
}
