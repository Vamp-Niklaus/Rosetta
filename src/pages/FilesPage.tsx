import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp, ChevronRight, Clipboard, Copy, Download, ExternalLink, FilePlus2, FileText,
  Folder as FolderIcon, FolderOpen, FolderPlus, Image as ImageIcon, LayoutGrid, Link2,
  List, MoreVertical, MousePointer, Pencil, Scissors, Search, Trash2, Upload,
} from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { AskDialog, ConfirmDialog } from "@/components/AskDialog";
import { FileOverlayModal } from "@/components/FileOverlayModal";
import { ResizableSidebar } from "@/components/ResizableSidebar";
import { api, downloadFileItem, getToken, type FileItemOut, type FolderOut } from "@/lib/api";
import { cn, formatExternalUrl } from "@/lib/utils";

const FKEY = ["folders"];
const IKEY = ["items"];
const EMPTY_FOLDERS: FolderOut[] = [];
const EMPTY_ITEMS: FileItemOut[] = [];

type ContextMenuPayload =
  | { kind: "folder"; folder: FolderOut }
  | { kind: "item"; item: FileItemOut };

type ContextMenuState = (ContextMenuPayload & { x: number; y: number }) | null;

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

  const [current, setCurrent] = useState<string | null>(null);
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

  const children = folders.filter(
    (f) => (f.parent_id || null) === current && (!q || f.name.toLowerCase().includes(q.toLowerCase())),
  );
  const contents = items.filter(
    (i) =>
      (i.folder_id || null) === current &&
      (!q || `${i.title} ${(i.tags || []).join(" ")} ${i.url}`.toLowerCase().includes(q.toLowerCase())),
  );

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
      if (e.key === "Escape") setContextMenu(null);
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

  const openMenuAt = (e: React.MouseEvent, payload: ContextMenuPayload) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 190;
    const menuH = 230;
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
          onClick={() => { setCurrent(null); setDrawerOpen(false); }}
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
          onSelect={(id) => { setCurrent(id); setDrawerOpen(false); }}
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
      <div className="flex min-h-[calc(100vh-3.5rem)] w-full" onClick={clearSelection}>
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

        <main className="flex-1 min-w-0 p-3 sm:p-5" onClick={(e) => e.stopPropagation()}>
          <div className="paper-card paper-grid flex flex-col min-h-[calc(100vh-6rem)] overflow-hidden">
            {/* File Manager Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--sheet)] px-4 py-3">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  onClick={() => setCurrent(parentFolderId)}
                  disabled={current === null}
                  title="Go up one folder"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--ink)] hover:bg-[var(--sand)] disabled:opacity-35"
                >
                  <ArrowUp className="size-4" />
                </button>
                <div className="flex flex-wrap items-center gap-1 text-xs">
                  <button
                    onClick={() => setCurrent(null)}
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
                        onClick={() => setCurrent(c.id)}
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
                    <MousePointer className="size-3.5" /> Double-click to open · Right-click or ⋮ for options
                  </span>
                )}
              </div>
            </div>

            {/* Directory Surface */}
            <div
              className="flex-1 p-3 sm:p-4"
              onClick={() => { clearSelection(); setContextMenu(null); }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => handleDropOnFolder(e, current)}
            >
              {viewMode === "grid" ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(122px,1fr))] gap-2.5">
                  {children.map((f) => {
                    const isSelected = selectedFolderIds.includes(f.id);
                    const isDragTarget = dragOverFolderId === f.id;
                    return (
                      <div
                        key={f.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("application/json", JSON.stringify({ folderIds: [f.id], itemIds: [] }));
                        }}
                        onDragOver={(e) => { e.preventDefault(); setDragOverFolderId(f.id); }}
                        onDragLeave={() => setDragOverFolderId(null)}
                        onDrop={(e) => handleDropOnFolder(e, f.id)}
                        onContextMenu={(e) => openMenuAt(e, { kind: "folder", folder: f })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setContextMenu(null);
                          setSelectedFolderIds((p) => (e.ctrlKey || e.metaKey ? (p.includes(f.id) ? p.filter((x) => x !== f.id) : [...p, f.id]) : [f.id]));
                          if (!e.ctrlKey && !e.metaKey) setSelectedItemIds([]);
                        }}
                        onDoubleClick={() => setCurrent(f.id)}
                        className={cn(
                          "group relative flex h-[112px] flex-col items-center justify-center gap-2 rounded-[8px] border-[1.5px] bg-[var(--sand)] p-2.5 text-center cursor-pointer select-none transition-all",
                          isSelected
                            ? "btn-pop border-[var(--ink)] ring-2 ring-[var(--ink)]"
                            : "border-[var(--ink)]/70 shadow-[1.5px_2px_0_var(--drop)] hover:-translate-y-0.5 hover:border-[var(--ink)] hover:shadow-[2px_3px_0_var(--drop)]",
                          isDragTarget && "ring-2 ring-[var(--ink)]",
                        )}
                      >
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => openMenuAt(e, { kind: "folder", folder: f })}
                          className="absolute right-1 top-1 grid size-7 place-items-center rounded-[6px] bg-[var(--paper)]/75 text-[var(--ink)] opacity-90 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-[var(--paper)] transition-opacity"
                          title="Folder options"
                          aria-label={`Options for ${f.name}`}
                        >
                          <MoreVertical className="size-4" />
                        </button>

                        <FolderIcon className="size-8 stroke-[1.7] text-[var(--ink)] shrink-0" />
                        <span className="line-clamp-2 w-full text-[12px] font-extrabold leading-tight text-[var(--ink)] break-words">
                          {f.name}
                        </span>
                      </div>
                    );
                  })}

                  {contents.map((i) => {
                    const isSelected = selectedItemIds.includes(i.id);
                    return (
                      <div
                        key={i.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("application/json", JSON.stringify({ folderIds: [], itemIds: [i.id] }));
                        }}
                        onContextMenu={(e) => openMenuAt(e, { kind: "item", item: i })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setContextMenu(null);
                          setSelectedItemIds((p) => (e.ctrlKey || e.metaKey ? (p.includes(i.id) ? p.filter((x) => x !== i.id) : [...p, i.id]) : [i.id]));
                          if (!e.ctrlKey && !e.metaKey) setSelectedFolderIds([]);
                        }}
                        onDoubleClick={() => setActiveOverlayItem(i)}
                        className={cn(
                          "group relative flex h-[112px] flex-col items-center justify-center gap-1.5 rounded-[8px] border-[1.5px] p-2.5 text-center cursor-pointer select-none transition-all",
                          tileTone(i.type),
                          isSelected
                            ? "btn-pop border-[var(--ink)] ring-2 ring-[var(--ink)]"
                            : "border-[var(--ink)]/70 shadow-[1.5px_2px_0_var(--drop)] hover:-translate-y-0.5 hover:border-[var(--ink)] hover:shadow-[2px_3px_0_var(--drop)]",
                        )}
                      >
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => openMenuAt(e, { kind: "item", item: i })}
                          className="absolute right-1 top-1 grid size-7 place-items-center rounded-[6px] bg-[var(--paper)]/75 text-[var(--ink)] opacity-90 sm:opacity-0 sm:group-hover:opacity-100 hover:bg-[var(--paper)] transition-opacity"
                          title="Item options"
                          aria-label={`Options for ${i.title}`}
                        >
                          <MoreVertical className="size-4" />
                        </button>

                        {tileIcon(i.type, "size-8 shrink-0")}
                        <span className="line-clamp-2 w-full text-[12px] font-extrabold leading-tight text-[var(--ink)] break-words">
                          {i.title}
                        </span>
                        {i.type === "link" && i.url && (
                          <span className="max-w-full truncate text-[9.5px] font-medium text-[var(--ink-2)] opacity-75">
                            {i.url.replace(/^https?:\/\//, "")}
                          </span>
                        )}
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
                              setSelectedFolderIds([f.id]);
                              setSelectedItemIds([]);
                            }}
                            onDoubleClick={() => setCurrent(f.id)}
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
                            <td className="p-2.5 text-xs text-[var(--muted-ink)] hidden md:table-cell">—</td>
                            <td className="p-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  onClick={(e) => { e.stopPropagation(); setCurrent(f.id); }}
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
                        return (
                          <tr
                            key={i.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedItemIds([i.id]);
                              setSelectedFolderIds([]);
                            }}
                            onDoubleClick={() => setActiveOverlayItem(i)}
                            onContextMenu={(e) => openMenuAt(e, { kind: "item", item: i })}
                            className={cn(
                              "border-t border-[var(--line)] cursor-pointer transition-colors",
                              isSelected ? "bg-[var(--green)]/45" : "hover:bg-[var(--paper-2)]/70",
                            )}
                          >
                            <td className="p-2.5 font-bold text-[var(--ink)]">
                              <div className="flex items-center gap-2.5">
                                {tileIcon(i.type, "size-5 shrink-0")}
                                <span className="truncate">{i.title}</span>
                              </div>
                            </td>
                            <td className="p-2.5 text-xs font-semibold text-[var(--muted-ink)]">{itemTypeLabel(i.type)}</td>
                            <td className="p-2.5 text-xs text-[var(--muted-ink)] truncate max-w-[260px] hidden md:table-cell">
                              {i.url || "—"}
                            </td>
                            <td className="p-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  onClick={(e) => { e.stopPropagation(); setActiveOverlayItem(i); }}
                                  className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-2 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--green)]"
                                >
                                  Open
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); downloadFileItem(i); }}
                                  className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] p-1.5 text-[var(--ink)] hover:bg-[var(--sand)]"
                                  title="Download"
                                >
                                  <Download className="size-3.5" />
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
            </div>
          </div>
        </main>
      </div>

      {/* Floating Right-Click / ⋮ Context Menu with generous clickable options */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 min-w-[186px] rounded-[10px] border-[1.5px] border-[var(--ink)] bg-[var(--sheet)] py-1.5 text-[13px] font-semibold text-[var(--ink)] shadow-[3px_4px_0_var(--drop)]"
        >
          {contextMenu.kind === "folder" ? (
            <>
              <button
                onClick={() => { setCurrent(contextMenu.folder.id); setContextMenu(null); }}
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
              <button
                onClick={() => { setActiveOverlayItem(contextMenu.item); setContextMenu(null); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
              >
                <Pencil className="size-4" /> Open / Edit
              </button>
              {contextMenu.item.type === "link" && contextMenu.item.url && (
                <a
                  href={formatExternalUrl(contextMenu.item.url)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setContextMenu(null)}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--paper-2)]"
                >
                  <ExternalLink className="size-4" /> Visit URL
                </a>
              )}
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
          if (!v.name?.trim()) return;
          await api.folders.create(v.name.trim(), current);
          await reload();
          setAskingFolder(false);
        }}
      />

      <AskDialog
        open={askingNote}
        title="Create Note"
        fields={[{ name: "title", label: "Note Title" }]}
        onCancel={() => setAskingNote(false)}
        onSubmit={async (v) => {
          if (!v.title?.trim()) return;
          const created = await api.items.create({ folder_id: current, type: "note", title: v.title.trim(), content: "", url: "", tags: [] });
          await reload();
          setAskingNote(false);
          setActiveOverlayItem(created);
        }}
      />

      <AskDialog
        open={askingLink}
        title="Save Link"
        fields={[
          { name: "title", label: "Link Title" },
          { name: "url", label: "URL (e.g. cp-algorithms.com)" },
          { name: "content", label: "Notes (Optional)" },
        ]}
        onCancel={() => setAskingLink(false)}
        onSubmit={async (v) => {
          if (!v.title?.trim() || !v.url?.trim()) return;
          await api.items.create({
            folder_id: current,
            type: "link",
            title: v.title.trim(),
            content: v.content || "",
            url: formatExternalUrl(v.url),
            tags: [],
          });
          await reload();
          setAskingLink(false);
        }}
      />

      <AskDialog
        open={!!renamingFolder}
        title={`Rename "${renamingFolder?.name}"`}
        confirmLabel="Save"
        fields={[{ name: "name", label: "New Name", value: renamingFolder?.name || "" }]}
        onCancel={() => setRenamingFolder(null)}
        onSubmit={async (v) => {
          if (!v.name?.trim() || !renamingFolder) return;
          await api.folders.rename(renamingFolder.id, v.name.trim());
          await reload();
          setRenamingFolder(null);
        }}
      />

      <ConfirmDialog
        open={!!deletingFolder}
        title={`Delete folder "${deletingFolder?.name}"?`}
        description="This will permanently delete this folder and cannot be undone."
        onCancel={() => setDeletingFolder(null)}
        onConfirm={async () => {
          if (!deletingFolder) return;
          await api.folders.delete(deletingFolder.id);
          if (current === deletingFolder.id) setCurrent(null);
          await reload();
          setDeletingFolder(null);
          toast.success("Folder deleted");
        }}
      />

      <ConfirmDialog
        open={!!deletingItem}
        title={`Delete "${deletingItem?.title}"?`}
        description="This action permanently deletes this item and cannot be undone."
        onCancel={() => setDeletingItem(null)}
        onConfirm={async () => {
          if (!deletingItem) return;
          await api.items.delete(deletingItem.id);
          if (activeOverlayItem?.id === deletingItem.id) setActiveOverlayItem(null);
          await reload();
          setDeletingItem(null);
          toast.success("Item deleted");
        }}
      />

      <ConfirmDialog
        open={confirmDeleteSelection}
        title={`Delete ${selectionCount} selected item(s)?`}
        description="This action is permanent and cannot be undone."
        onCancel={() => setConfirmDeleteSelection(false)}
        onConfirm={async () => {
          for (const id of selectedItemIds) await api.items.delete(id);
          for (const id of selectedFolderIds) await api.folders.delete(id);
          await reload();
          clearSelection();
          setConfirmDeleteSelection(false);
          toast.success("Deleted selected items");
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
