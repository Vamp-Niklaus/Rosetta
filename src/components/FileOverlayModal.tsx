import React, { useState, useEffect, useRef } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Download, Maximize2, Minimize2, X, Pencil, Eye, ExternalLink, Save } from "lucide-react";
import { marked } from "marked";
import { CodeEditor } from "./CodeEditor";
import { api, BACKEND_URL as BACKEND, type FileItemOut, downloadFileItem } from "@/lib/api";
import { cn, formatExternalUrl } from "@/lib/utils";
import { toast } from "sonner";

type NoteViewMode = "markdown" | "original" | "links";
const VIEW_MODE_KEY = "rosetta_note_view_mode";

function getInitialViewMode(item?: FileItemOut | null): NoteViewMode {
  if (typeof window !== "undefined") {
    const saved = localStorage.getItem(VIEW_MODE_KEY);
    if (saved === "markdown" || saved === "original" || saved === "links") {
      return saved;
    }
  }
  const itemExt = (item?.title?.split(".").pop() || "").toLowerCase();
  return itemExt === "txt" ? "original" : "markdown";
}

function deriveNoteTitle(content: string): string {
  const firstLine = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!firstLine) return "Untitled Note";
  const cleaned = firstLine.replace(/^#+\s*/, "").replace(/^[-*]\s+/, "").trim();
  if (!cleaned) return "Untitled Note";
  return cleaned.length > 60 ? `${cleaned.slice(0, 60)}…` : cleaned;
}

function renderTextWithLinks(text: string) {
  const urlRe = /(https?:\/\/[^\s<>()]+|file:\/\/\/[^\s<>()]+)/gi;
  const parts = text.split(urlRe);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-600 dark:text-sky-400 underline underline-offset-2 break-all hover:opacity-80"
        >
          {part}
        </a>
      );
    }
    if (/^file:\/\/\//i.test(part)) {
      return (
        <button
          key={idx}
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(part).catch(() => {});
            toast.info("Copied local file:// link to clipboard");
          }}
          className="text-amber-600 dark:text-amber-400 underline underline-offset-2 break-all text-left hover:opacity-80"
          title="Click to copy local file path"
        >
          {part}
        </button>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

interface FileOverlayModalProps {
  item: FileItemOut | null;
  initialEditing?: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export function FileOverlayModal({ item, initialEditing = false, onClose, onSaved }: FileOverlayModalProps) {
  const [draft, setDraft] = useState<FileItemOut | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [viewMode, setViewMode] = useState<NoteViewMode>(() => getInitialViewMode(item));
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraft(item);
    setIsEditing(Boolean(initialEditing));
    setIsFullScreen(false);
    setViewMode(getInitialViewMode(item));
  }, [item, initialEditing]);

  const changeViewMode = (mode: NoteViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {}
  };

  if (!item || !draft) return null;

  const rawUrl = draft.url ? (draft.url.startsWith("http") ? draft.url : `${BACKEND}${draft.url}`) : "";
  const ext = (draft.title.split(".").pop() || "").toLowerCase();

  const isPdf = draft.type === "pdf" || ext === "pdf" || rawUrl.toLowerCase().endsWith(".pdf");
  const isImage = draft.type === "image" || ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext);
  const isVideo = ["mp4", "webm", "ogg", "mov", "mkv"].includes(ext);
  const isAudio = ["mp3", "wav", "ogg", "aac", "flac"].includes(ext);
  const isMd = draft.type === "md" || draft.type === "note" || ext === "md" || ext === "markdown" || ext === "txt";
  const isLink = draft.type === "link";

  const handleSave = async () => {
    if (!item || !draft) return;

    if (!draft.id) {
      if (!draft.title.trim() && !draft.content.trim()) {
        onClose();
        return;
      }
      try {
        const finalTitle = draft.title.trim() || deriveNoteTitle(draft.content);
        const created = await api.items.create({
          folder_id: draft.folder_id,
          type: "note",
          title: finalTitle,
          content: draft.content,
          url: "",
          tags: draft.tags || [],
        });
        setDraft(created);
        toast.success("Note created");
        setIsEditing(false);
        onSaved?.();
      } catch (e: any) {
        toast.error(e.message || "Failed to create note");
      }
      return;
    }

    const titleChanged = draft.title.trim() !== item.title.trim();
    const contentChanged = draft.content !== item.content;
    const urlChanged = draft.url !== item.url;
    const tagsChanged = JSON.stringify(draft.tags) !== JSON.stringify(item.tags);

    if (!titleChanged && !contentChanged && !urlChanged && !tagsChanged) {
      setIsEditing(false);
      return;
    }

    try {
      const finalUrl = isLink ? draft.url.trim() : draft.url;
      await api.items.patch(draft.id, {
        title: draft.title,
        content: draft.content,
        url: finalUrl,
        tags: draft.tags,
      });
      setDraft({ ...draft, url: finalUrl });
      toast.success("Saved successfully");
      setIsEditing(false);
      onSaved?.();
    } catch (e: any) {
      toast.error(e.message || "Failed to save item");
    }
  };

  const toggleFullScreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullScreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullScreen(false);
    }
  };

  const renderedMarkdown = () => {
    try {
      return marked.parse(draft.content || "");
    } catch {
      return draft.content || "";
    }
  };

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        onOpenAutoFocus={(e) => e.preventDefault()}
        className={cn(
          "flex flex-col p-0 gap-0 bg-card border-border transition-all duration-200 overflow-hidden [&>button:last-child]:hidden",
          isFullScreen ? "w-screen h-screen max-w-none rounded-none border-0" : "max-w-4xl h-[85vh] rounded-xl"
        )}
      >
        <div ref={containerRef} className="flex flex-col h-full w-full bg-card text-foreground">
          {/* Top Bar */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted backdrop-blur shrink-0">
            {/* Left Action / Editable Title */}
            <div className="flex items-center gap-3 min-w-0 flex-1 mr-4">
              {isMd || isLink ? (
                <button
                  onClick={() => setIsEditing(!isEditing)}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors border",
                    isEditing
                      ? "bg-accent text-accent-foreground border-border hover:bg-accent/80"
                      : "bg-secondary text-foreground border-border hover:bg-secondary"
                  )}
                >
                  {isEditing ? (
                    <>
                      <Eye className="size-3.5" /> View
                    </>
                  ) : (
                    <>
                      <Pencil className="size-3.5" /> Edit
                    </>
                  )}
                </button>
              ) : null}

              {isMd && !isEditing && (
                <div className="inline-flex rounded-md border border-border bg-secondary/60 p-0.5 text-xs">
                  {(["markdown", "original", "links"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => changeViewMode(m)}
                      className={cn(
                        "px-2.5 py-1 rounded-[5px] font-medium capitalize transition-colors",
                        viewMode === m
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {m === "links" ? "Link" : m}
                    </button>
                  ))}
                </div>
              )}

              {/* Title / Renamable Input */}
              <input
                value={draft.title}
                placeholder="Note title (auto from first line if empty)"
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                onBlur={() => {
                  if (draft.id) void handleSave();
                }}
                className="bg-transparent font-medium text-sm text-foreground border-b border-transparent hover:border-border focus:border-cyan-400 outline-none px-1 py-0.5 truncate transition-colors min-w-[150px] max-w-md"
              />
            </div>

            {/* Right Action Controls */}
            <div className="flex items-center gap-2 shrink-0">
              {isEditing && (isMd || isLink) && (
                <button
                  onClick={handleSave}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  <Save className="size-3.5" /> Save
                </button>
              )}

              <button
                onClick={() => downloadFileItem(draft)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-secondary text-foreground border border-border hover:bg-secondary/80 transition-colors"
                title="Download item"
              >
                <Download className="size-3.5" /> Download
              </button>

              <button
                onClick={toggleFullScreen}
                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                title="Full Screen"
              >
                {isFullScreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </button>

              <button
                onClick={onClose}
                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              >
                <X className="size-5" />
              </button>
            </div>
          </div>

          {/* Main Overlay Body */}
          <div className="flex-1 overflow-auto bg-card p-4 relative">
            {/* .md File View / Edit */}
            {isMd && (
              isEditing ? (
                <CodeEditor
                  mode="prose"
                  value={draft.content}
                  onChange={(val) => setDraft({ ...draft, content: val })}
                  minHeight="100%"
                  className="h-full w-full rounded-lg border border-border"
                />
              ) : viewMode === "links" ? (
                <div className="max-w-4xl mx-auto p-6 bg-muted rounded-xl border border-border text-foreground">
                  <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-foreground">
                    {renderTextWithLinks(draft.content || "")}
                  </pre>
                </div>
              ) : viewMode === "original" ? (
                <div className="max-w-4xl mx-auto p-6 bg-muted rounded-xl border border-border text-foreground">
                  <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-foreground">
                    {draft.content || ""}
                  </pre>
                </div>
              ) : (
                <div className="max-w-4xl mx-auto p-6 bg-muted rounded-xl border border-border text-foreground">
                  <div
                    className="prose prose-invert max-w-none text-sm leading-relaxed"
                    dangerouslySetInnerHTML={{ __html: renderedMarkdown() as string }}
                  />
                </div>
              )
            )}

            {/* Link Item View / Edit */}
            {isLink && (
              isEditing ? (
                <div className="max-w-2xl mx-auto space-y-4 p-4 bg-muted rounded-xl border border-border">
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-1">
                      Link Title
                    </label>
                    <input
                      value={draft.title}
                      onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                      className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-1">
                      URL
                    </label>
                    <input
                      value={draft.url}
                      onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                      className="w-full rounded-md border border-border bg-card px-3 py-2 font-mono text-sm text-foreground outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-1">
                      Remark / Description
                    </label>
                    <CodeEditor
                      mode="prose"
                      value={draft.content}
                      onChange={(val) => setDraft({ ...draft, content: val })}
                      minHeight="180px"
                      className="w-full rounded-md border border-border"
                    />
                  </div>
                </div>
              ) : (
                <div className="max-w-2xl mx-auto p-6 bg-muted rounded-xl border border-border space-y-4">
                  <h2 className="text-lg font-semibold text-foreground">{draft.title}</h2>

                  <div>
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
                      Destination URL
                    </span>
                    <a
                      href={formatExternalUrl(draft.url)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex w-full items-center gap-2 break-all rounded-lg border border-border bg-accent px-3 py-2 font-mono text-sm text-accent-foreground hover:bg-accent/80 hover:underline"
                    >
                      <span className="truncate">{draft.url}</span>
                      <ExternalLink className="size-4 shrink-0" />
                    </a>
                  </div>

                  {draft.content && (
                    <div>
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
                        Remark / Description
                      </span>
                      <div className="text-sm text-foreground whitespace-pre-wrap bg-card p-4 rounded-lg border border-border leading-relaxed">
                        {draft.content}
                      </div>
                    </div>
                  )}
                </div>
              )
            )}

            {/* PDF Viewer - Clean without header viewer toolbar data */}
            {isPdf && (
              <div className="h-full w-full rounded-lg overflow-hidden border border-border bg-muted">
                <object
                  data={`${rawUrl}#toolbar=0&navpanes=0&scrollbar=0`}
                  type="application/pdf"
                  className="h-full w-full border-0"
                >
                  <iframe
                    src={`${rawUrl}#toolbar=0&navpanes=0&scrollbar=0`}
                    className="h-full w-full border-0"
                  />
                </object>
              </div>
            )}

            {/* Image Viewer */}
            {isImage && (
              <div className="flex h-full items-center justify-center p-4">
                <img
                  src={rawUrl}
                  alt={draft.title}
                  className="max-h-full max-w-full rounded-lg object-contain shadow-2xl border border-border"
                />
              </div>
            )}

            {/* Video Viewer */}
            {isVideo && (
              <div className="flex h-full items-center justify-center p-4">
                <video
                  controls
                  autoPlay
                  src={rawUrl}
                  className="max-h-full max-w-full rounded-lg shadow-2xl border border-border"
                />
              </div>
            )}

            {/* Audio Viewer */}
            {isAudio && (
              <div className="flex h-full flex-col items-center justify-center p-8 max-w-md mx-auto">
                <div className="w-full bg-muted border border-border p-6 rounded-xl space-y-4 text-center">
                  <h3 className="font-medium text-foreground">{draft.title}</h3>
                  <audio controls src={rawUrl} className="w-full" />
                </div>
              </div>
            )}

            {/* Fallback Text / Code file */}
            {!isMd && !isLink && !isPdf && !isImage && !isVideo && !isAudio && (
              <div className="h-full w-full">
                <CodeEditor
                  value={draft.content}
                  onChange={(val) => setDraft({ ...draft, content: val })}
                  readOnly={!isEditing}
                  minHeight="100%"
                  className="h-full w-full rounded-lg border border-border"
                />
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
