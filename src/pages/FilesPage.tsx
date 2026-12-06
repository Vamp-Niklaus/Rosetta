import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowUp, Check, ChevronRight, Clipboard, Copy, Download, ExternalLink, FilePlus2, FileText,
  Folder as FolderIcon, FolderOpen, FolderPlus, Image as ImageIcon, LayoutGrid, Link2,
  List, MoreVertical, MousePointer, Pencil, PlaySquare, Scissors, Search, Trash2, Upload,
} from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { AskDialog, ConfirmDialog } from "@/components/AskDialog";
import { FileOverlayModal } from "@/components/FileOverlayModal";
import { ResizableSidebar } from "@/components/ResizableSidebar";
import { api, BACKEND_URL, downloadFileItem, getToken, type FileItemOut, type FolderOut } from "@/lib/api";
import { cn, formatExternalUrl } from "@/lib/utils";

const FKEY = ["folders"];
const IKEY = ["items"];
const PREVIEW_CACHE_KEY = "rosetta_link_previews_v1";
const EMPTY_FOLDERS: FolderOut[] = [];
const EMPTY_ITEMS: FileItemOut[] = [];

type LinkPreviewMeta = { thumbnail_url: string; favicon_url: string; title?: string };

type ContextMenuPayload =
  | { kind: "folder"; folder: FolderOut }
  | { kind: "item"; item: FileItemOut };

type ContextMenuState = (ContextMenuPayload & { x: number; y: number }) | null;

type MarqueeBox = { left: number; top: number; width: number; height: number };

function extractHostname(rawUrl: string): string {
  if (!rawUrl) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
    return u.hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function extractYouTubeInfo(rawUrl: string): { videoId: string; isPlaylist: boolean; isYouTube: boolean } {
  if (!rawUrl) return { videoId: "", isPlaylist: false, isYouTube: false };
  try {
    const u = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
    const host = u.hostname.toLowerCase();
    const isYouTube = host.includes("youtube.com") || host === "youtu.be";
    if (!isYouTube) return { videoId: "", isPlaylist: false, isYouTube: false };
    let videoId = "";
    if (host === "youtu.be") {
      videoId = u.pathname.replace(/^\/+/, "").split("/")[0] || "";
    } else if (u.searchParams.get("v")) {
      videoId = u.searchParams.get("v") || "";
    } else {
      const m = /^\/(shorts|embed|live)\/([^/?#]+)/.exec(u.pathname);
      if (m) videoId = m[2];
    }
    const isPlaylist = Boolean(u.searchParams.get("list")) && (!videoId || u.pathname.includes("/playlist"));
    return { videoId, isPlaylist, isYouTube };
  } catch {
    return { videoId: "", isPlaylist: false, isYouTube: false };
  }
}

function resolveUploadSrc(url: string): string {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  return `${BACKEND_URL.replace(/\/+$/, "")}${url}`;
}

function tileIcon(type: string, sizeCls = "size-8") {
  if (type === "pdf") return <FileText className={cn(sizeCls, "stroke-[1.7] text-[var(--rust)]")} />;
  if (type === "image") return <ImageIcon className={cn(sizeCls, "stroke-[1.7] text-[var(--ink)]")} />;
  if (type === "link") return <Link2 className={cn(sizeCls, "stroke-[1.7] text-[var(--ink)]")} />;
  return <FileText className={cn(sizeCls, "stroke-[1.7] text-[var(--ink)]")} />;
}

function tileTone(type: string) {
  if (type === "link") return "bg-[var(--mint)]";
  if (type === "pdf") return "bg-[var(--orange)]";
  if (type === "image") return "bg-[var(--blue)]";
  return "bg-[var(--green)]";
}

function itemTypeLabel(type: string) {
  if (type === "pdf") return "PDF";
  if (type === "image") return "Image";
  if (type === "link") return "Link";
  return "Note";
}

export function FilesPage() {
  if (!getToken()) {
    return (
      <AppShell requireAuth>
        <div />
      </AppShell>
    );
  }
  return <FilesContent />;
}

function FilesContent() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const current = searchParams.get("folder") || null;

  const { data: folders = EMPTY_FOLDERS } = useQuery({
    queryKey: FKEY,
    queryFn: () => api.folders.list(),
    staleTime: Infinity,
  });
  const { data: items = EMPTY_ITEMS } = useQuery({
    queryKey: IKEY,
    queryFn: () => api.items.list(),
    staleTime: Infinity,
  });

  const reload = async () => {
    await qc.invalidateQueries({ queryKey: FKEY });
    await qc.invalidateQueries({ queryKey: IKEY });
  };

  const [q, setQ] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
    if (typeof window === "undefined") return "grid";
    return localStorage.getItem("rosetta_files_view") === "list" ? "list" : "grid";
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeOverlayItem, setActiveOverlayItem] = useState<FileItemOut | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<{
    mode: "cut" | "copy";
    folderIds: string[];
    itemIds: string[];
  } | null>(null);

  const [askingFolder, setAskingFolder] = useState(false);
  const [askingLink, setAskingLink] = useState(false);
  const [askingNote, setAskingNote] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState<FolderOut | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<FolderOut | null>(null);
  const [deletingItem, setDeletingItem] = useState<FileItemOut | null>(null);
  const [confirmDeleteSelection, setConfirmDeleteSelection] = useState(false);

  // Cached link previews (YouTube playlist thumbnails, OG images, favicons)
  const [linkPreviews, setLinkPreviews] = useState<Record<string, LinkPreviewMeta>>(() => {
    if (typeof window === "undefined") return {};
    try {
      return JSON.parse(localStorage.getItem(PREVIEW_CACHE_KEY) || "{}");
    } catch {
      return {};
    }
  });
  const fetchedUrlsRef = useRef<Set<string>>(new Set());

  // Marquee box selection state
  const surfaceRef = useRef<HTMLDivElement>(null);
  const tileRefs = useRef<Map<string, HTMLElement>>(new Map());
  const justMarqueeRef = useRef(false);
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);

  const registerTileRef = (key: string) => (el: HTMLElement | null) => {
    if (el) tileRefs.current.set(key, el);
    else tileRefs.current.delete(key);
  };

  const children = useMemo(
    () =>
      folders.filter(
        (f) => (f.parent_id || null) === current && (!q || f.name.toLowerCase().includes(q.toLowerCase())),
      ),
    [folders, current, q],
  );
  const contents = useMemo(
    () =>
      items.filter(
        (i) =>
          (i.folder_id || null) === current &&
          (!q || `${i.title} ${(i.tags || []).join(" ")} ${i.url}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [items, current, q],
  );

  // Count children inside each folder for folder badges
  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of folders) {
      if (f.parent_id) map.set(f.parent_id, (map.get(f.parent_id) || 0) + 1);
    }
    for (const it of items) {
      if (it.folder_id) map.set(it.folder_id, (map.get(it.folder_id) || 0) + 1);
    }
    return map;
  }, [folders, items]);

  // Fetch missing link previews (YouTube playlist thumbnails, OG images) in background
  useEffect(() => {
    const missing = contents.filter(
      (it) =>
        it.type === "link" &&
        it.url &&
        !it.thumbnail_url &&
        !linkPreviews[it.url]?.thumbnail_url &&
        !fetchedUrlsRef.current.has(it.url),
    );
    if (missing.length === 0) return;

    let cancelled = false;
    (async () => {
      const batch = missing.slice(0, 12);
      batch.forEach((b) => fetchedUrlsRef.current.add(b.url));
      const updates: Record<string, LinkPreviewMeta> = {};
      await Promise.all(
        batch.map(async (it) => {
          try {
            const meta = await api.items.linkPreview(it.url);
            updates[it.url] = meta;
          } catch {
            // Keep silent fallback to client-side favicon/YT ID
          }
        }),
      );
      if (!cancelled && Object.keys(updates).length > 0) {
        setLinkPreviews((prev) => {
          const next = { ...prev, ...updates };
          try {
            localStorage.setItem(PREVIEW_CACHE_KEY, JSON.stringify(next));
          } catch {}
          return next;
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [contents, linkPreviews]);

  const crumbs = useMemo(() => {
    const path: FolderOut[] = [];
    let id: string | null = current;
    while (id != null) {
      const f = folders.find((x) => x.id === id);
      if (!f) break;
      path.unshift(f);
      id = f.parent_id || null;
    }
    return path;
  }, [current, folders]);

  const currentFolder = crumbs.length > 0 ? crumbs[crumbs.length - 1] : null;
  const parentFolderId = currentFolder ? currentFolder.parent_id || null : null;

  const setAndSaveViewMode = (next: "grid" | "list") => {
    setViewMode(next);
    if (typeof window !== "undefined") localStorage.setItem("rosetta_files_view", next);
  };

  const clearSelection = () => {
    setSelectedFolderIds([]);
    setSelectedItemIds([]);
  };

  const navigateFolder = (folderId: string | null) => {
    clearSelection();
    setContextMenu(null);
    setDrawerOpen(false);
    if (folderId) setSearchParams({ folder: folderId });
    else setSearchParams({});
  };

  const openItemDirectly = (i: FileItemOut) => {
    if (i.type === "link" && i.url) {
      window.open(formatExternalUrl(i.url), "_blank", "noopener,noreferrer");
      return;
    }
    setActiveOverlayItem(i);
  };

  const toggleSelectFolder = (id: string) => {
    setSelectedFolderIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  const toggleSelectItem = (id: string) => {
    setSelectedItemIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  const handleCut = (override?: { folderIds: string[]; itemIds: string[] }) => {
    const fIds = override ? override.folderIds : selectedFolderIds;
    const iIds = override ? override.itemIds : selectedItemIds;
    if (!fIds.length && !iIds.length) return;
    setClipboard({ mode: "cut", folderIds: [...fIds], itemIds: [...iIds] });
    toast.info("Cut to clipboard");
  };

  const handleCopy = (override?: { folderIds: string[]; itemIds: string[] }) => {
    const fIds = override ? override.folderIds : selectedFolderIds;
    const iIds = override ? override.itemIds : selectedItemIds;
    if (!fIds.length && !iIds.length) return;
    setClipboard({ mode: "copy", folderIds: [...fIds], itemIds: [...iIds] });
    toast.info("Copied to clipboard");
  };

  const handlePaste = async () => {
    if (!clipboard) return;
    try {
      if (clipboard.mode === "cut") {
        for (const id of clipboard.itemIds) await api.items.patch(id, { folder_id: current });
        for (const id of clipboard.folderIds) {
          const fObj = folders.find((f) => f.id === id);
          if (fObj && id !== current) await api.folders.rename(id, fObj.name, current);
        }
        setClipboard(null);
        toast.success("Moved items here");
      } else {
        for (const id of clipboard.itemIds) {
          const it = items.find((i) => i.id === id);
          if (it) {
            await api.items.create({
              folder_id: current,
              type: it.type,
              title: `${it.title} (Copy)`,
              content: it.content,
              url: it.url,
              tags: it.tags,
              thumbnail_url: it.thumbnail_url,
              favicon_url: it.favicon_url,
            });
          }
        }
        for (const id of clipboard.folderIds) {
          const f = folders.find((x) => x.id === id);
          if (f) await api.folders.create(`${f.name} (Copy)`, current);
        }
        toast.success("Pasted duplicates");
      }
      await reload();
      clearSelection();
    } catch {
      toast.error("Paste failed");
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenu(null);
        clearSelection();
      }
      if (["INPUT", "TEXTAREA"].includes((e.target as HTMLElement)?.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        if (selectedFolderIds.length || selectedItemIds.length) { e.preventDefault(); handleCopy(); }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x") {
        if (selectedFolderIds.length || selectedItemIds.length) { e.preventDefault(); handleCut(); }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        if (clipboard) { e.preventDefault(); handlePaste(); }
      } else if (e.key === "Delete") {
        if (selectedFolderIds.length || selectedItemIds.length) { e.preventDefault(); setConfirmDeleteSelection(true); }
      }
    };
    const closeMenu = () => setContextMenu(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", closeMenu);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", closeMenu);
    };
  }, [selectedFolderIds, selectedItemIds, clipboard, current]);

  // Left-click marquee box selection on directory surface
  const handleSurfaceMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || viewMode !== "grid") return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-file-tile]") || target.closest("button") || target.closest("a") || target.closest("input")) {
      return;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const additive = e.ctrlKey || e.metaKey;
    const baseFolders = additive ? [...selectedFolderIds] : [];
    const baseItems = additive ? [...selectedItemIds] : [];
    let dragged = false;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragged && Math.hypot(dx, dy) < 5) return;
      dragged = true;

      const left = Math.min(startX, ev.clientX);
      const top = Math.min(startY, ev.clientY);
      const width = Math.abs(dx);
      const height = Math.abs(dy);
      setMarquee({ left, top, width, height });

      const selF = new Set<string>(baseFolders);
      const selI = new Set<string>(baseItems);
      const boxRight = left + width;
      const boxBottom = top + height;

      for (const f of children) {
        const el = tileRefs.current.get(`folder:${f.id}`);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!(r.right < left || r.left > boxRight || r.bottom < top || r.top > boxBottom)) {
          selF.add(f.id);
        }
      }
      for (const it of contents) {
        const el = tileRefs.current.get(`item:${it.id}`);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!(r.right < left || r.left > boxRight || r.bottom < top || r.top > boxBottom)) {
          selI.add(it.id);
        }
      }
      setSelectedFolderIds([...selF]);
      setSelectedItemIds([...selI]);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (dragged) {
        justMarqueeRef.current = true;
        setTimeout(() => { justMarqueeRef.current = false; }, 50);
      }
      setMarquee(null);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const openMenuAt = (e: React.MouseEvent, payload: ContextMenuPayload) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 190;
    const menuH = 240;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
    setContextMenu({ ...payload, x: Math.max(8, x), y: Math.max(8, y) });
  };

  const handleDropOnFolder = async (e: React.DragEvent, targetId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    try {
      const raw = e.dataTransfer.getData("application/json");
      if (!raw) return;
      const { folderIds = [], itemIds = [] } = JSON.parse(raw) as { folderIds: string[]; itemIds: string[] };
      for (const id of itemIds) await api.items.patch(id, { folder_id: targetId });
      for (const id of folderIds) {
        if (id !== targetId) {
          const f = folders.find((x) => x.id === id);
          if (f) await api.folders.rename(id, f.name, targetId);
        }
      }
      await reload();
      clearSelection();
      toast.success("Moved successfully");
    } catch {
      toast.error("Move failed");
    }
  };

  const uploadFile = async (file: File) => {
    try {
      await api.items.upload(file, current);
      await reload();
      toast.success(`"${file.name}" uploaded`);
    } catch (e: any) {
      toast.error(e.message || "Upload failed");
    }
  };

  const getVisuals = (i: FileItemOut) => {
    const cached = i.url ? linkPreviews[i.url] : undefined;
    const host = extractHostname(i.url);
    const yt = extractYouTubeInfo(i.url);
    const ytThumb = yt.videoId ? `https://i.ytimg.com/vi/${yt.videoId}/hqdefault.jpg` : "";
    const thumbnailUrl = i.thumbnail_url || cached?.thumbnail_url || ytThumb || "";
    const faviconUrl =
      i.favicon_url ||
      cached?.favicon_url ||
      (host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64` : "");
    return { host, yt, thumbnailUrl, faviconUrl };
  };

  const hasSelection = selectedFolderIds.length > 0 || selectedItemIds.length > 0;
  const selectionCount = selectedFolderIds.length + selectedItemIds.length;

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-3.5 py-3">
        <div className="flex items-center gap-2">
          <FolderIcon className="size-4 text-[var(--ink)]" />
          <span className="text-[12.5px] font-extrabold uppercase tracking-wider text-[var(--ink)]">
            Explorer
          </span>
        </div>
        <button
          onClick={() => setAskingFolder(true)}
          className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--line-strong)] bg-[var(--sheet)] px-2 py-1 text-[11px] font-bold text-[var(--ink)] hover:bg-[var(--green)]"
          title="New folder"
        >
          <FolderPlus className="size-3.5" /> New
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-2.5">
        <button
          onClick={() => navigateFolder(null)}
          onDragOver={(e) => { e.preventDefault(); setDragOverFolderId("ROOT"); }}
          onDragLeave={() => setDragOverFolderId(null)}
          onDrop={(e) => handleDropOnFolder(e, null)}
          className={cn(
            "w-full flex items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-xs font-bold transition-all mb-1",
            current === null ? "btn-pop bg-[var(--green)] text-[var(--ink)]" : "text-[var(--ink)] hover:bg-[var(--paper-2)]",
            dragOverFolderId === "ROOT" && "ring-2 ring-[var(--ink)]",
          )}
        >
          {current === null ? <FolderOpen className="size-4 shrink-0" /> : <FolderIcon className="size-4 shrink-0" />}
          <span className="flex-1 truncate">Root</span>
          <span className="text-[11px] font-semibold opacity-75 tabular-nums">
            {folders.filter((f) => !f.parent_id).length + items.filter((i) => !i.folder_id).length}
          </span>
        </button>

        <FolderTree
          folders={folders}
          parentId={null}
          current={current}
          onSelect={navigateFolder}
          onDelete={setDeletingFolder}
          onRename={setRenamingFolder}
          onDropOnFolder={handleDropOnFolder}
          dragOverFolderId={dragOverFolderId}
          setDragOverFolderId={setDragOverFolderId}
        />
      </div>

      <div className="border-t border-[var(--line)] bg-[var(--paper-2)] px-3.5 py-2.5 text-[11px] font-semibold text-[var(--muted-ink)] flex justify-between">
        <span>{folders.length} folders</span>
        <span>{items.length} files &amp; links</span>
      </div>
    </div>
  );

  return (
    <AppShell
      fullBleed
      hasSidebar
      onToggleMobileDrawer={() => setDrawerOpen((d) => !d)}
    >
      <div className="flex min-h-[calc(100vh-3.5rem)] w-full">
        <ResizableSidebar
          storageKey="rosetta_files_sidebar_w"
          defaultWidth={268}
          minWidth={200}
          maxWidth={420}
          drawerOpen={drawerOpen}
          onCloseDrawer={() => setDrawerOpen(false)}
        >
          {sidebarContent}
        </ResizableSidebar>

        <main className="flex-1 min-w-0 p-3 sm:p-5">
          <div className="paper-card paper-grid flex flex-col min-h-[calc(100vh-6rem)] overflow-hidden">
            {/* File Manager Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--sheet)] px-4 py-3">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  onClick={() => navigateFolder(parentFolderId)}
                  disabled={current === null}
                  title="Go up one folder"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--ink)] hover:bg-[var(--sand)] disabled:opacity-35"
                >
                  <ArrowUp className="size-4" />
                </button>
                <div className="flex flex-wrap items-center gap-1 text-xs">
                  <button
                    onClick={() => navigateFolder(null)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => handleDropOnFolder(e, null)}
                    className="rounded px-1.5 py-0.5 font-extrabold text-[var(--ink)] hover:bg-[var(--paper-2)]"
                  >
                    Home
                  </button>
                  {crumbs.map((c) => (
                    <span key={c.id} className="flex items-center gap-1">
                      <ChevronRight className="size-3.5 text-[var(--muted-ink)]" />
                      <button
                        onClick={() => navigateFolder(c.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => handleDropOnFolder(e, c.id)}
                        className="rounded px-1.5 py-0.5 font-bold text-[var(--ink)] hover:bg-[var(--paper-2)]"
                      >
                        {c.name}
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--muted-ink)]" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Filter folder…"
                    className="h-8 w-44 sm:w-52 rounded-[7px] border border-[var(--line-strong)] bg-[var(--elevated)] pl-8 pr-3 text-xs text-[var(--ink)] placeholder:text-[var(--muted-ink)] outline-none focus:border-[var(--ink)]"
                  />
                </div>
                <div className="inline-flex rounded-[7px] border border-[var(--line-strong)] bg-[var(--paper-2)] p-0.5">
                  <button
                    onClick={() => setAndSaveViewMode("grid")}
                    title="Grid view"
                    className={cn(
                      "rounded-[5px] p-1.5 transition-colors",
                      viewMode === "grid" ? "bg-[var(--sheet)] text-[var(--ink)] shadow-xs" : "text-[var(--muted-ink)] hover:text-[var(--ink)]",
                    )}
                  >
                    <LayoutGrid className="size-3.5" />
                  </button>
                  <button
                    onClick={() => setAndSaveViewMode("list")}
                    title="List view"
                    className={cn(
                      "rounded-[5px] p-1.5 transition-colors",
                      viewMode === "list" ? "bg-[var(--sheet)] text-[var(--ink)] shadow-xs" : "text-[var(--muted-ink)] hover:text-[var(--ink)]",
                    )}
                  >
                    <List className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Explorer Command Ribbon */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--paper-2)]/75 px-4 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setAskingFolder(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--line-strong)] bg-[var(--sheet)] px-3 font-bold text-[var(--ink)] hover:bg-[var(--sand)]"
                >
                  <FolderPlus className="size-3.5" /> New folder
                </button>
                <button
                  onClick={() => setAskingNote(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--line-strong)] bg-[var(--sheet)] px-3 font-bold text-[var(--ink)] hover:bg-[var(--sand)]"
                >
                  <FilePlus2 className="size-3.5" /> New note
                </button>
                <button
                  onClick={() => setAskingLink(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--line-strong)] bg-[var(--sheet)] px-3 font-bold text-[var(--ink)] hover:bg-[var(--mint)]"
                >
                  <Link2 className="size-3.5" /> New link
                </button>
                <button
                  onClick={() => uploadRef.current?.click()}
                  className="btn-pop inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-[var(--green)] px-3 font-bold text-[var(--ink)]"
                >
                  <Upload className="size-3.5" /> Upload
                </button>
                <input
                  ref={uploadRef}
                  type="file"
                  className="hidden"
                  accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.svg,.md,.markdown,.txt"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) uploadFile(f);
                    e.target.value = "";
                  }}
                />
                {clipboard && (
                  <button
                    onClick={handlePaste}
                    className="btn-pop inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-[var(--violet)] px-3 font-bold text-[var(--ink)]"
                  >
                    <Clipboard className="size-3.5" /> Paste ({clipboard.mode})
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {hasSelection ? (
                  <>
                    <span className="rounded-full border border-[var(--ink)] bg-[var(--sand)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--ink)]">
                      {selectionCount} selected
                    </span>
                    <button
                      onClick={() => handleCut()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--line-strong)] bg-[var(--sheet)] px-2.5 font-semibold text-[var(--ink)] hover:border-[var(--ink)]"
                    >
                      <Scissors className="size-3.5" /> Cut
                    </button>
                    <button
                      onClick={() => handleCopy()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--line-strong)] bg-[var(--sheet)] px-2.5 font-semibold text-[var(--ink)] hover:border-[var(--ink)]"
                    >
                      <Copy className="size-3.5" /> Copy
                    </button>
                    <button
                      onClick={() => setConfirmDeleteSelection(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-destructive/40 bg-destructive/15 px-2.5 font-bold text-destructive hover:bg-destructive hover:text-destructive-foreground transition-colors"
                    >
                      <Trash2 className="size-3.5" /> Delete
                    </button>
                    <button onClick={clearSelection} className="px-2 py-1 text-[var(--muted-ink)] hover:text-[var(--ink)] font-semibold">
                      Clear
                    </button>
                  </>
                ) : (
                  <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-[var(--muted-ink)]">
                    <MousePointer className="size-3.5" /> Click to open · Drag background to box-select · Right-click for options
                  </span>
                )}
              </div>
            </div>

            {/* Directory Surface with Marquee Selection */}
            <div
              ref={surfaceRef}
              className="relative flex-1 p-3 sm:p-4 select-none"
              onMouseDown={handleSurfaceMouseDown}
              onClick={() => {
                if (justMarqueeRef.current) return;
                clearSelection();
                setContextMenu(null);
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => handleDropOnFolder(e, current)}
            >
              {viewMode === "grid" ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(144px,1fr))] gap-3">
                  {children.map((f) => {
                    const isSelected = selectedFolderIds.includes(f.id);
                    const isDragTarget = dragOverFolderId === f.id;
                    const childTotal = folderCounts.get(f.id) || 0;
                    return (
                      <div
                        key={f.id}
                        ref={registerTileRef(`folder:${f.id}`)}
                        data-file-tile
                        draggable
                        onDragStart={(e) => {
                          const dragFolders = isSelected ? selectedFolderIds : [f.id];
                          const dragItems = isSelected ? selectedItemIds : [];
                          e.dataTransfer.setData("application/json", JSON.stringify({ folderIds: dragFolders, itemIds: dragItems }));
                        }}
                        onDragOver={(e) => { e.preventDefault(); setDragOverFolderId(f.id); }}
                        onDragLeave={() => setDragOverFolderId(null)}
                        onDrop={(e) => handleDropOnFolder(e, f.id)}
                        onContextMenu={(e) => openMenuAt(e, { kind: "folder", folder: f })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setContextMenu(null);
                          if (e.ctrlKey || e.metaKey) {
                            toggleSelectFolder(f.id);
                            return;
                          }
                          navigateFolder(f.id);
                        }}
                        className={cn(
                          "group relative flex h-[132px] flex-col justify-between rounded-[9px] border-[1.5px] bg-[var(--sand)] p-2.5 cursor-pointer transition-all",
                          isSelected
                            ? "btn-pop border-[var(--ink)] ring-2 ring-[var(--ink)]"
                            : "border-[var(--ink)]/75 shadow-[1.5px_2px_0_var(--drop)] hover:-translate-y-0.5 hover:border-[var(--ink)] hover:shadow-[2.5px_3px_0_var(--drop)]",
                          isDragTarget && "ring-2 ring-[var(--ink)] scale-[1.02]",
                        )}
                        title={`Open folder "${f.name}"`}
                      >
                        {/* Top folder tab accent */}
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSelectFolder(f.id);
                            }}
                            aria-label={`Select folder ${f.name}`}
                            className={cn(
                              "grid size-5 place-items-center rounded-[5px] border transition-opacity",
                              isSelected
                                ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] opacity-100"
                                : "border-[var(--ink)]/50 bg-[var(--paper)]/85 text-transparent opacity-0 group-hover:opacity-100",
                            )}
                          >
                            <Check className="size-3" />
                          </button>

                          <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => openMenuAt(e, { kind: "folder", folder: f })}
                            className="grid size-6 place-items-center rounded-[6px] bg-[var(--paper)]/75 text-[var(--ink)] opacity-90 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-[var(--paper)] transition-opacity"
                            title="Folder options"
                            aria-label={`Options for ${f.name}`}
                          >
                            <MoreVertical className="size-3.5" />
                          </button>
                        </div>

                        <div className="flex flex-col items-center text-center gap-1 my-auto">
                          <FolderIcon className="size-9 stroke-[1.7] text-[var(--ink)] shrink-0" />
                          <span className="line-clamp-2 w-full text-[12px] font-extrabold leading-tight text-[var(--ink)] break-words">
                            {f.name}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[10px] font-bold text-[var(--ink-2)] opacity-75">
                          <span>FOLDER</span>
                          <span className="tabular-nums">{childTotal} {childTotal === 1 ? "item" : "items"}</span>
                        </div>
                      </div>
                    );
                  })}

                  {contents.map((i) => {
                    const isSelected = selectedItemIds.includes(i.id);
                    const { host, yt, thumbnailUrl, faviconUrl } = getVisuals(i);
                    const isImageUpload = i.type === "image" && Boolean(i.url);
                    const previewImgSrc = isImageUpload ? resolveUploadSrc(i.url) : thumbnailUrl;
                    return (
                      <div
                        key={i.id}
                        ref={registerTileRef(`item:${i.id}`)}
                        data-file-tile
                        draggable
                        onDragStart={(e) => {
                          const dragFolders = isSelected ? selectedFolderIds : [];
                          const dragItems = isSelected ? selectedItemIds : [i.id];
                          e.dataTransfer.setData("application/json", JSON.stringify({ folderIds: dragFolders, itemIds: dragItems }));
                        }}
                        onContextMenu={(e) => openMenuAt(e, { kind: "item", item: i })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setContextMenu(null);
                          if (e.ctrlKey || e.metaKey) {
                            toggleSelectItem(i.id);
                            return;
                          }
                          openItemDirectly(i);
                        }}
                        className={cn(
                          "group relative flex h-[132px] flex-col overflow-hidden rounded-[9px] border-[1.5px] cursor-pointer transition-all",
                          tileTone(i.type),
                          isSelected
                            ? "btn-pop border-[var(--ink)] ring-2 ring-[var(--ink)]"
                            : "border-[var(--ink)]/75 shadow-[1.5px_2px_0_var(--drop)] hover:-translate-y-0.5 hover:border-[var(--ink)] hover:shadow-[2.5px_3px_0_var(--drop)]",
                        )}
                        title={i.type === "link" && i.url ? `Open ${i.url}` : `Open "${i.title}"`}
                      >
                        {/* Overlay Selection Checkbox & Options Menu Button */}
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectItem(i.id);
                          }}
                          aria-label={`Select ${i.title}`}
                          className={cn(
                            "absolute left-1.5 top-1.5 z-10 grid size-5 place-items-center rounded-[5px] border transition-opacity",
                            isSelected
                              ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] opacity-100"
                              : "border-[var(--ink)]/60 bg-[var(--paper)]/90 text-transparent opacity-0 group-hover:opacity-100",
                          )}
                        >
                          <Check className="size-3" />
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => openMenuAt(e, { kind: "item", item: i })}
                          className="absolute right-1.5 top-1.5 z-10 grid size-6 place-items-center rounded-[6px] bg-[var(--paper)]/90 text-[var(--ink)] opacity-90 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-[var(--paper)] transition-opacity"
                          title="Item options"
                          aria-label={`Options for ${i.title}`}
                        >
                          <MoreVertical className="size-3.5" />
                        </button>

                        {/* Top Preview Area: Thumbnail for YouTube/OG/Image OR Crisp Favicon/Type Icon */}
                        {previewImgSrc ? (
                          <div className="relative h-[68px] w-full shrink-0 border-b border-[var(--ink)]/30 bg-black/20 overflow-hidden">
                            <img
                              src={previewImgSrc}
                              alt={i.title}
                              loading="lazy"
                              className="h-full w-full object-cover"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = "none";
                              }}
                            />
                            {faviconUrl && (
                              <span className="absolute bottom-1 left-1.5 inline-flex items-center gap-1 rounded-[5px] border border-[var(--ink)]/40 bg-[var(--sheet)]/95 px-1.5 py-0.5 text-[9px] font-extrabold text-[var(--ink)]">
                                <img
                                  src={faviconUrl}
                                  alt=""
                                  className="size-3 rounded-xs object-contain"
                                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                                />
                                {yt.isPlaylist ? (
                                  <span className="inline-flex items-center gap-0.5 text-red-600 dark:text-red-400">
                                    <PlaySquare className="size-2.5" /> PLAYLIST
                                  </span>
                                ) : yt.isYouTube ? (
                                  <span>YOUTUBE</span>
                                ) : (
                                  <span>{host}</span>
                                )}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-1 flex-col items-center justify-center pt-3">
                            {i.type === "link" && faviconUrl ? (
                              <div className="grid size-10 place-items-center rounded-[9px] border border-[var(--ink)]/35 bg-white/95 p-1.5 shadow-xs">
                                <img
                                  src={faviconUrl}
                                  alt={host || i.title}
                                  className="size-6 object-contain"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = "none";
                                  }}
                                />
                              </div>
                            ) : (
                              tileIcon(i.type, "size-8")
                            )}
                          </div>
                        )}

                        {/* Bottom Title + Type/Host Caption */}
                        <div className="flex flex-1 flex-col justify-between px-2.5 py-1.5 text-center">
                          <span className="line-clamp-2 w-full text-[11.5px] font-extrabold leading-tight text-[var(--ink)] break-words">
                            {i.title}
                          </span>
                          <div className="mt-0.5 flex items-center justify-center gap-1 text-[9.5px] font-bold text-[var(--ink-2)] opacity-80">
                            <span className="uppercase">{itemTypeLabel(i.type)}</span>
                            {i.type === "link" && host && (
                              <>
                                <span>·</span>
                                <span className="truncate max-w-[92px]">{host}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {children.length === 0 && contents.length === 0 && (
                    <p className="col-span-full py-12 text-center text-xs text-[var(--muted-ink)]">
                      This folder is empty. Create a folder, note, link, or upload a file.
                    </p>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-[10px] border border-[var(--line-strong)] bg-[var(--sheet)]">
                  <table className="w-full text-sm">
                    <thead className="bg-[var(--paper-2)] text-xs uppercase text-[var(--ink)]">
                      <tr>
                        <th className="p-2.5 text-left font-extrabold">Name</th>
                        <th className="w-24 p-2.5 text-left font-extrabold">Type</th>
                        <th className="p-2.5 text-left font-extrabold hidden md:table-cell">Target / Details</th>
                        <th className="w-44 p-2.5 text-right font-extrabold">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {children.map((f) => {
                        const isSelected = selectedFolderIds.includes(f.id);
                        return (
                          <tr
                            key={f.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (e.ctrlKey || e.metaKey) toggleSelectFolder(f.id);
                              else navigateFolder(f.id);
                            }}
                            onContextMenu={(e) => openMenuAt(e, { kind: "folder", folder: f })}
                            className={cn(
                              "border-t border-[var(--line)] cursor-pointer transition-colors",
                              isSelected ? "bg-[var(--sand)]/60" : "hover:bg-[var(--paper-2)]/70",
                            )}
                          >
                            <td className="p-2.5 font-bold text-[var(--ink)]">
                              <div className="flex items-center gap-2.5">
                                <FolderIcon className="size-5 shrink-0 text-[var(--ink)]" />
                                <span className="truncate">{f.name}</span>
                              </div>
                            </td>
                            <td className="p-2.5 text-xs font-semibold text-[var(--muted-ink)]">Folder</td>
                            <td className="p-2.5 text-xs text-[var(--muted-ink)] hidden md:table-cell">
                              {folderCounts.get(f.id) || 0} items
                            </td>
                            <td className="p-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  onClick={(e) => { e.stopPropagation(); navigateFolder(f.id); }}
                                  className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-2 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--green)]"
                                >
                                  Open
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); setRenamingFolder(f); }}
                                  className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] p-1.5 text-[var(--ink)] hover:bg-[var(--sand)]"
                                  title="Rename"
                                >
                                  <Pencil className="size-3.5" />
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); setDeletingFolder(f); }}
                                  className="rounded-[6px] border border-destructive/30 bg-destructive/10 p-1.5 text-destructive hover:bg-destructive hover:text-destructive-foreground"
                                  title="Delete"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {contents.map((i) => {
                        const isSelected = selectedItemIds.includes(i.id);
                        const { host, faviconUrl } = getVisuals(i);
                        return (
                          <tr
                            key={i.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (e.ctrlKey || e.metaKey) toggleSelectItem(i.id);
                              else openItemDirectly(i);
                            }}
                            onContextMenu={(e) => openMenuAt(e, { kind: "item", item: i })}
                            className={cn(
                              "border-t border-[var(--line)] cursor-pointer transition-colors",
                              isSelected ? "bg-[var(--green)]/45" : "hover:bg-[var(--paper-2)]/70",
                            )}
                          >
                            <td className="p-2.5 font-bold text-[var(--ink)]">
                              <div className="flex items-center gap-2.5">
                                {i.type === "link" && faviconUrl ? (
                                  <img src={faviconUrl} alt="" className="size-5 rounded-xs shrink-0 object-contain" />
                                ) : (
                                  tileIcon(i.type, "size-5 shrink-0")
                                )}
                                <span className="truncate">{i.title}</span>
                              </div>
                            </td>
                            <td className="p-2.5 text-xs font-semibold text-[var(--muted-ink)]">{itemTypeLabel(i.type)}</td>
                            <td className="p-2.5 text-xs text-[var(--muted-ink)] truncate max-w-[260px] hidden md:table-cell">
                              {host || i.url || "—"}
                            </td>
                            <td className="p-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  onClick={(e) => { e.stopPropagation(); openItemDirectly(i); }}
                                  className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-2 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--green)]"
                                >
                                  {i.type === "link" ? "Visit" : "Open"}
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); setActiveOverlayItem(i); }}
                                  className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] p-1.5 text-[var(--ink)] hover:bg-[var(--sand)]"
                                  title="Edit details"
                                >
                                  <Pencil className="size-3.5" />
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); setDeletingItem(i); }}
                                  className="rounded-[6px] border border-destructive/30 bg-destructive/10 p-1.5 text-destructive hover:bg-destructive hover:text-destructive-foreground"
                                  title="Delete"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {children.length === 0 && contents.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-10 text-center text-xs text-[var(--muted-ink)]">
                            This folder is empty.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Marquee Rubber-Band Selection Overlay */}
              {marquee && (
                <div
                  style={{
                    left: marquee.left,
                    top: marquee.top,
                    width: marquee.width,
                    height: marquee.height,
                  }}
                  className="pointer-events-none fixed z-40 rounded-[4px] border-[1.5px] border-[var(--ink)] bg-[var(--green-2)]/30"
                />
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Floating Right-Click / ⋮ Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 min-w-[186px] rounded-[10px] border-[1.5px] border-[var(--ink)] bg-[var(--sheet)] py-1.5 text-[13px] font-semibold text-[var(--ink)] shadow-[3px_4px_0_var(--drop)]"
        >
          {contextMenu.kind === "folder" ? (
            <>
              <button
                onClick={() => { navigateFolder(contextMenu.folder.id); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <FolderOpen className="size-4" /> Open Folder
              </button>
              <button
                onClick={() => { setRenamingFolder(contextMenu.folder); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <Pencil className="size-4" /> Rename
              </button>
              <button
                onClick={() => { handleCut({ folderIds: [contextMenu.folder.id], itemIds: [] }); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <Scissors className="size-4" /> Cut
              </button>
              <button
                onClick={() => { handleCopy({ folderIds: [contextMenu.folder.id], itemIds: [] }); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <Copy className="size-4" /> Copy
              </button>
              <div className="my-1 border-t border-[var(--line)]" />
              <button
                onClick={() => { setDeletingFolder(contextMenu.folder); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-destructive hover:bg-destructive/15"
              >
                <Trash2 className="size-4" /> Delete
              </button>
            </>
          ) : (
            <>
              {contextMenu.item.type === "link" && contextMenu.item.url && (
                <a
                  href={formatExternalUrl(contextMenu.item.url)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setContextMenu(null)}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
                >
                  <ExternalLink className="size-4" /> Open Link in New Tab
                </a>
              )}
              <button
                onClick={() => { setActiveOverlayItem(contextMenu.item); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <Pencil className="size-4" /> {contextMenu.item.type === "link" ? "Edit Link / Notes" : "Open / Edit"}
              </button>
              <button
                onClick={() => { downloadFileItem(contextMenu.item); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <Download className="size-4" /> Download
              </button>
              <button
                onClick={() => { handleCut({ folderIds: [], itemIds: [contextMenu.item.id] }); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <Scissors className="size-4" /> Cut
              </button>
              <button
                onClick={() => { handleCopy({ folderIds: [], itemIds: [contextMenu.item.id] }); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <Copy className="size-4" /> Copy
              </button>
              <div className="my-1 border-t border-[var(--line)]" />
              <button
                onClick={() => { setDeletingItem(contextMenu.item); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-destructive hover:bg-destructive/15"
              >
                <Trash2 className="size-4" /> Delete
              </button>
            </>
          )}
        </div>
      )}

      <FileOverlayModal item={activeOverlayItem} onClose={() => setActiveOverlayItem(null)} onSaved={reload} />

      <AskDialog
        open={askingFolder}
        title="Create Folder"
        fields={[{ name: "name", label: "Folder Name" }]}
        onCancel={() => setAskingFolder(false)}
        onSubmit={async (v) => {
          const name = v.name?.trim();
          if (!name) return;
          setAskingFolder(false);
          const tempId = `temp-folder-${Date.now()}`;
          const prev = qc.getQueryData<FolderOut[]>(FKEY);
          qc.setQueryData<FolderOut[]>(FKEY, (old = []) => [
            ...old,
            { id: tempId, parent_id: current, name, created_at: new Date().toISOString() },
          ]);
          try {
            const created = await api.folders.create(name, current);
            qc.setQueryData<FolderOut[]>(FKEY, (old = []) =>
              old.map((f) => (f.id === tempId ? created : f)),
            );
            void reload();
          } catch (e: any) {
            if (prev) qc.setQueryData(FKEY, prev);
            toast.error(e?.message || "Failed to create folder");
          }
        }}
      />

      <AskDialog
        open={askingNote}
        title="Create Note"
        fields={[{ name: "title", label: "Note Title" }]}
        onCancel={() => setAskingNote(false)}
        onSubmit={async (v) => {
          const title = v.title?.trim();
          if (!title) return;
          setAskingNote(false);
          const tempId = `temp-note-${Date.now()}`;
          const prev = qc.getQueryData<FileItemOut[]>(IKEY);
          qc.setQueryData<FileItemOut[]>(IKEY, (old = []) => [
            ...old,
            {
              id: tempId,
              folder_id: current,
              type: "note",
              title,
              content: "",
              url: "",
              tags: [],
              file_path: null,
              updated_at: new Date().toISOString(),
            },
          ]);
          try {
            const created = await api.items.create({
              folder_id: current,
              type: "note",
              title,
              content: "",
              url: "",
              tags: [],
            });
            qc.setQueryData<FileItemOut[]>(IKEY, (old = []) =>
              old.map((it) => (it.id === tempId ? created : it)),
            );
            setActiveOverlayItem(created);
            void reload();
          } catch (e: any) {
            if (prev) qc.setQueryData(IKEY, prev);
            toast.error(e?.message || "Failed to create note");
          }
        }}
      />

      <AskDialog
        open={askingLink}
        title="Save Link"
        fields={[
          { name: "title", label: "Link Title" },
          { name: "url", label: "URL (e.g. youtube.com/playlist?list=... or cses.fi)" },
          { name: "content", label: "Notes (Optional)" },
        ]}
        onCancel={() => setAskingLink(false)}
        onSubmit={async (v) => {
          const title = v.title?.trim();
          const rawUrl = v.url?.trim();
          if (!title || !rawUrl) return;
          setAskingLink(false);
          const fullUrl = formatExternalUrl(rawUrl);
          const tempId = `temp-link-${Date.now()}`;
          const prev = qc.getQueryData<FileItemOut[]>(IKEY);
          qc.setQueryData<FileItemOut[]>(IKEY, (old = []) => [
            ...old,
            {
              id: tempId,
              folder_id: current,
              type: "link",
              title,
              content: v.content || "",
              url: fullUrl,
              tags: [],
              file_path: null,
              updated_at: new Date().toISOString(),
            },
          ]);
          try {
            const created = await api.items.create({
              folder_id: current,
              type: "link",
              title,
              content: v.content || "",
              url: fullUrl,
              tags: [],
            });
            qc.setQueryData<FileItemOut[]>(IKEY, (old = []) =>
              old.map((it) => (it.id === tempId ? created : it)),
            );
            void reload();
          } catch (e: any) {
            if (prev) qc.setQueryData(IKEY, prev);
            toast.error(e?.message || "Failed to save link");
          }
        }}
      />

      <AskDialog
        open={!!renamingFolder}
        title={`Rename "${renamingFolder?.name}"`}
        confirmLabel="Save"
        fields={[{ name: "name", label: "New Name", value: renamingFolder?.name || "" }]}
        onCancel={() => setRenamingFolder(null)}
        onSubmit={async (v) => {
          const nextName = v.name?.trim();
          const target = renamingFolder;
          if (!nextName || !target) return;
          setRenamingFolder(null);
          const prev = qc.getQueryData<FolderOut[]>(FKEY);
          qc.setQueryData<FolderOut[]>(FKEY, (old = []) =>
            old.map((f) => (f.id === target.id ? { ...f, name: nextName } : f)),
          );
          try {
            await api.folders.rename(target.id, nextName);
            void reload();
          } catch (e: any) {
            if (prev) qc.setQueryData(FKEY, prev);
            toast.error(e?.message || "Failed to rename folder");
          }
        }}
      />

      <ConfirmDialog
        open={!!deletingFolder}
        title={`Delete folder "${deletingFolder?.name}"?`}
        description="This will permanently delete this folder and cannot be undone."
        onCancel={() => setDeletingFolder(null)}
        onConfirm={async () => {
          const target = deletingFolder;
          if (!target) return;
          setDeletingFolder(null);
          if (current === target.id) navigateFolder(null);
          const prev = qc.getQueryData<FolderOut[]>(FKEY);
          qc.setQueryData<FolderOut[]>(FKEY, (old = []) => old.filter((f) => f.id !== target.id));
          try {
            await api.folders.delete(target.id);
            toast.success("Folder deleted");
            void reload();
          } catch (e: any) {
            if (prev) qc.setQueryData(FKEY, prev);
            toast.error(e?.message || "Failed to delete folder");
          }
        }}
      />

      <ConfirmDialog
        open={!!deletingItem}
        title={`Delete "${deletingItem?.title}"?`}
        description="This action permanently deletes this item and cannot be undone."
        onCancel={() => setDeletingItem(null)}
        onConfirm={async () => {
          const target = deletingItem;
          if (!target) return;
          setDeletingItem(null);
          if (activeOverlayItem?.id === target.id) setActiveOverlayItem(null);
          const prev = qc.getQueryData<FileItemOut[]>(IKEY);
          qc.setQueryData<FileItemOut[]>(IKEY, (old = []) => old.filter((it) => it.id !== target.id));
          try {
            await api.items.delete(target.id);
            toast.success("Item deleted");
            void reload();
          } catch (e: any) {
            if (prev) qc.setQueryData(IKEY, prev);
            toast.error(e?.message || "Failed to delete item");
          }
        }}
      />

      <ConfirmDialog
        open={confirmDeleteSelection}
        title={`Delete ${selectionCount} selected item(s)?`}
        description="This action is permanent and cannot be undone."
        onCancel={() => setConfirmDeleteSelection(false)}
        onConfirm={async () => {
          const itemIds = [...selectedItemIds];
          const folderIds = [...selectedFolderIds];
          setConfirmDeleteSelection(false);
          clearSelection();
          const prevItems = qc.getQueryData<FileItemOut[]>(IKEY);
          const prevFolders = qc.getQueryData<FolderOut[]>(FKEY);
          qc.setQueryData<FileItemOut[]>(IKEY, (old = []) => old.filter((it) => !itemIds.includes(it.id)));
          qc.setQueryData<FolderOut[]>(FKEY, (old = []) => old.filter((f) => !folderIds.includes(f.id)));
          try {
            await Promise.all([
              ...itemIds.map((id) => api.items.delete(id)),
              ...folderIds.map((id) => api.folders.delete(id)),
            ]);
            toast.success("Deleted selected items");
            void reload();
          } catch (e: any) {
            if (prevItems) qc.setQueryData(IKEY, prevItems);
            if (prevFolders) qc.setQueryData(FKEY, prevFolders);
            toast.error(e?.message || "Failed to delete selected items");
          }
        }}
      />
    </AppShell>
  );
}

function FolderTree({
  folders,
  parentId,
  current,
  onSelect,
  onDelete,
  onRename,
  onDropOnFolder,
  dragOverFolderId,
  setDragOverFolderId,
}: {
  folders: FolderOut[];
  parentId: string | null;
  current: string | null;
  onSelect: (id: string) => void;
  onDelete: (f: FolderOut) => void;
  onRename: (f: FolderOut) => void;
  onDropOnFolder: (e: React.DragEvent, targetId: string | null) => void;
  dragOverFolderId: string | null;
  setDragOverFolderId: (id: string | null) => void;
}) {
  const childFolders = folders.filter((f) => (f.parent_id || null) === parentId);
  if (childFolders.length === 0) return null;

  return (
    <ul className="tree-branch space-y-0.5 py-0.5">
      {childFolders.map((f) => {
        const isCurrent = current === f.id;
        const isDragTarget = dragOverFolderId === f.id;
        return (
          <li key={f.id}>
            <div
              onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOverFolderId(f.id); }}
              onDragLeave={() => setDragOverFolderId(null)}
              onDrop={(e) => onDropOnFolder(e, f.id)}
              className={cn(
                "tree-leaf group flex items-center gap-1.5 rounded-[7px] px-2 py-1.5 text-xs cursor-pointer transition-all",
                isCurrent ? "btn-pop bg-[var(--green)] font-bold text-[var(--ink)]" : "text-[var(--ink-2)] hover:bg-[var(--paper-2)]",
                isDragTarget && "ring-2 ring-[var(--ink)]",
              )}
            >
              <FolderIcon className="size-3.5 shrink-0" />
              <button onClick={() => onSelect(f.id)} className="flex-1 truncate text-left">
                {f.name}
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onRename(f); }}
                className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 rounded p-1 hover:bg-[var(--paper)]"
                title="Rename folder"
              >
                <Pencil className="size-3.5" />
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onDelete(f); }}
                className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 rounded p-1 text-destructive hover:bg-destructive/15"
                title="Delete folder"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
            <FolderTree
              folders={folders}
              parentId={f.id}
              current={current}
              onSelect={onSelect}
              onDelete={onDelete}
              onRename={onRename}
              onDropOnFolder={onDropOnFolder}
              dragOverFolderId={dragOverFolderId}
              setDragOverFolderId={setDragOverFolderId}
            />
          </li>
        );
      })}
    </ul>
  );
}
