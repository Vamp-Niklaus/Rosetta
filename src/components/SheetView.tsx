import { useMemo, useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Send, Bot, BookOpen, Check, ChevronDown, ChevronRight, ExternalLink, FileText,
  Folder, FolderOpen, GripVertical, Maximize2, Minimize2, Pencil, Plus, RotateCcw, Search, Star, Trash2, Youtube,
} from "lucide-react";
import { toast } from "sonner";
import { AnimatePresence } from "framer-motion";
import { AppShell } from "@/components/AppShell";
import { ChatBot } from "@/components/ChatBot";
import { AskDialog, ConfirmDialog } from "@/components/AskDialog";
import { ResizableSidebar } from "@/components/ResizableSidebar";
import { type Problem, type Revision, type Status } from "@/lib/types";
import { SEED, type Difficulty } from "@/lib/seed";
import { useRefresh } from "@/lib/query";
import { api, getToken, type CategoryOut, type SheetBootstrapOut } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CodeEditor } from "@/components/CodeEditor";

const EMPTY_PROBLEMS: Problem[] = [];
const EMPTY_CATEGORIES: CategoryOut[] = [];
const EMPTY_SUBTOPICS: any[] = [];

const FOLDER_TINTS = [
  "bg-[var(--sand)] text-[var(--ink)]",
  "bg-[var(--violet)] text-[var(--ink)]",
  "bg-[var(--green)] text-[var(--ink)]",
  "bg-[var(--orange)] text-[var(--ink)]",
  "bg-[var(--blue)] text-[var(--ink)]",
  "bg-[var(--mint)] text-[var(--ink)]",
  "bg-[var(--red)] text-[var(--ink)]",
];

type SheetAction = {
  op: "add" | "update" | "delete";
  title: string;
  newTitle?: string;
  category?: string;
  subtopic?: string;
  difficulty?: Difficulty;
  platform?: string;
  practiceUrl?: string;
  articleUrl?: string;
  youtubeUrl?: string;
  algos?: string[];
};

const BOOTSTRAP_KEY = ["sheet-bootstrap"] as const;
const SHEET_CACHE_KEY = "rosetta_sheet_cache_v1";

type SheetBootstrapData = {
  problems: Problem[];
  trashedProblems: Problem[];
  categories: CategoryOut[];
  subtopics: { id: string; categoryId: string; name: string }[];
  uiState: SheetBootstrapOut["ui_state"];
};

function readSheetCache(): SheetBootstrapData | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(SHEET_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as SheetBootstrapData;
    if (!parsed || (!parsed.problems?.length && !parsed.categories?.length)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

const DIFF_CLASS: Record<string, string> = {
  Easy: "bg-[var(--mint)] text-[var(--ink)]",
  Medium: "bg-[var(--orange)] text-[var(--ink)]",
  Hard: "bg-[var(--red)] text-[var(--ink)]",
};
const REVISIONS: Revision[] = ["Unrevised", "Rev 1", "Rev 2", "Mastered"];

function normalizeProblem(p: any): Problem {
  const cat = p.category || p.section || "";
  const sub = p.subtopic || p.subsection || "";
  const title = p.title || p.problem || "";
  const practiceLinks = p.practice_links || p.sources || (p.practice_url ? [{ platform: p.platform || "LeetCode", url: p.practice_url }] : []);
  const algos = p.algos || p.algorithms || [];

  return {
    id: p.id || p._id,
    category: cat,
    subtopic: sub,
    title: title,
    platform: p.platform || (practiceLinks?.[0]?.platform ?? "LeetCode"),
    practiceUrl: p.practice_url || (practiceLinks?.[0]?.url ?? ""),
    articleUrl: p.article_url || "",
    youtubeUrl: p.youtube_url || "",
    practiceLinks: practiceLinks,
    difficulty: p.difficulty || "Medium",
    status: p.status || "unsolved",
    starred: p.starred ? 1 : 0,
    note: p.note || "",
    revision: p.revision || "Unrevised",
    order: p.order || 0,
    algos: algos,
    deleted: Boolean(p.deleted),
  };
}

const emptyProblem = (category: string, subtopic: string): Problem => ({
  category,
  subtopic,
  title: "",
  platform: "LeetCode",
  practiceUrl: "",
  articleUrl: "",
  youtubeUrl: "",
  difficulty: "Medium",
  status: "unsolved",
  starred: 0,
  note: "",
  revision: "Unrevised",
  order: Date.now(),
  algos: [],
});

export function SheetView({ mode }: { mode: "dsa" | "algo" }) {
  const qc = useQueryClient();
  const { data: bootstrap, isPending, isFetching } = useQuery<SheetBootstrapData>({
    queryKey: BOOTSTRAP_KEY,
    queryFn: async () => {
      const b = await api.problems.bootstrap();
      const parsed: SheetBootstrapData = {
        problems: b.problems.map(normalizeProblem),
        trashedProblems: b.trashed_problems.map(normalizeProblem),
        categories: b.categories,
        subtopics: b.subtopics.map((s) => ({ id: s.id, categoryId: s.category_id, name: s.name })),
        uiState: b.ui_state,
      };
      if (parsed.problems.length > 0 || parsed.categories.length > 0) {
        try {
          localStorage.setItem(SHEET_CACHE_KEY, JSON.stringify(parsed));
        } catch {}
      }
      return parsed;
    },
    initialData: readSheetCache,
    initialDataUpdatedAt: 0,
    staleTime: 1000 * 60 * 15,
    retry: 2,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
  const rawProblems = bootstrap?.problems ?? EMPTY_PROBLEMS;
  const problems = rawProblems;
  const trashedProblems = bootstrap?.trashedProblems ?? EMPTY_PROBLEMS;
  const dbCategories = bootstrap?.categories ?? EMPTY_CATEGORIES;
  const dbSubtopics = bootstrap?.subtopics ?? EMPTY_SUBTOPICS;
  const uiState = bootstrap?.uiState ?? null;
  const refresh = useRefresh();

  const [editMode, setEditMode] = useState(false);
  const [cat, setCat] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem(`crate_cat_${mode}`) || "";
    }
    return "";
  });
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    if (typeof window !== "undefined") {
      try {
        return JSON.parse(localStorage.getItem("crate_collapsed_groups") || "{}");
      } catch {
        return {};
      }
    }
    return {};
  });

  // Sync UI state from DB when fetched
  useEffect(() => {
    if (uiState) {
      if (uiState.collapsed_groups) {
        setCollapsedGroups((prev) => ({ ...prev, ...uiState.collapsed_groups }));
      }
      const savedCat = mode === "dsa" ? uiState.selected_category_dsa : uiState.selected_category_algo;
      if (savedCat) {
        setCat(savedCat);
      }
    }
  }, [uiState, mode]);

  const [catOrder, setCatOrder] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = localStorage.getItem(`crate_cat_order_${mode}`);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [dragCat, setDragCat] = useState<string | null>(null);

  const categories = useMemo(() => {
    const catNames = new Set<string>();
    rawProblems.forEach(p => {
      if (!p.deleted) {
        const cName = p.category || (p as any).section;
        if (cName) catNames.add(cName);
      }
    });
    dbCategories.forEach(c => catNames.add(c.name));

    const list = Array.from(catNames);
    const filtered = editMode
      ? list
      : list.filter(c => {
          const activeCount = rawProblems.filter(p => (p.category === c || (p as any).section === c) && !p.deleted).length;
          return activeCount > 0 || cat === c;
        });

    if (catOrder.length === 0) return filtered;
    const rank = new Map(catOrder.map((name, idx) => [name, idx]));
    return [...filtered].sort((a, b) => {
      const ra = rank.has(a) ? rank.get(a)! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b) ? rank.get(b)! : Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }, [dbCategories, rawProblems, editMode, cat, catOrder]);

  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | Status | "starred">("all");
  const [noteOf, setNoteOf] = useState<Problem | null>(null);
  const [editing, setEditing] = useState<Problem | null>(null);
  const [deleting, setDeleting] = useState<Problem | null>(null);
  const [addingSection, setAddingSection] = useState(false);
  const [addingSubtopic, setAddingSubtopic] = useState(false);
  const [renamingSection, setRenamingSection] = useState(false);
  const [deletingSection, setDeletingSection] = useState(false);
  const [renamingSubtopic, setRenamingSubtopic] = useState<string | null>(null);
  const [deletingSubtopic, setDeletingSubtopic] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openTreeCats, setOpenTreeCats] = useState<Record<string, boolean>>({});
  const [activeGroupFocus, setActiveGroupFocus] = useState<string>("");
  const [dragProbId, setDragProbId] = useState<string | number | null>(null);

  useEffect(() => {
    if (categories.length > 0 && (!cat || !categories.includes(cat))) {
      const defaultCat = categories[0];
      setCat(defaultCat);
      if (typeof window !== "undefined") {
        localStorage.setItem(`crate_cat_${mode}`, defaultCat);
      }
    }
  }, [categories, cat, mode]);

  const handleSelectCategory = (cName: string) => {
    setCat(cName);
    if (typeof window !== "undefined") {
      localStorage.setItem(`crate_cat_${mode}`, cName);
    }
    api.settings.patchUIState({
      active_mode: mode,
      [mode === "dsa" ? "selected_category_dsa" : "selected_category_algo"]: cName,
    }).catch(() => {});
  };

  const handleToggleCollapse = (groupName: string) => {
    setCollapsedGroups((prev) => {
      const updated = { ...prev, [groupName]: !prev[groupName] };
      if (typeof window !== "undefined") {
        localStorage.setItem("crate_collapsed_groups", JSON.stringify(updated));
      }
      api.settings.patchUIState({ collapsed_groups: updated }).catch(() => {});
      return updated;
    });
  };

  const update = async (id: string | number, patch: Partial<Problem>) => {
    const payload: any = {};
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.starred !== undefined) payload.starred = Boolean(patch.starred);
    if (patch.revision !== undefined) payload.revision = patch.revision;
    if (patch.note !== undefined) payload.note = patch.note;
    if (patch.title !== undefined) payload.title = patch.title;
    if (patch.category !== undefined) payload.category = patch.category;
    if (patch.subtopic !== undefined) payload.subtopic = patch.subtopic;
    if (patch.difficulty !== undefined) payload.difficulty = patch.difficulty;
    if (patch.order !== undefined) payload.order = patch.order;
    if (patch.articleUrl !== undefined) payload.article_url = patch.articleUrl;
    if (patch.youtubeUrl !== undefined) payload.youtube_url = patch.youtubeUrl;
    if (patch.practiceLinks !== undefined) payload.practice_links = patch.practiceLinks;

    const prev = qc.getQueryData<any>(BOOTSTRAP_KEY);
    qc.setQueryData<any>(BOOTSTRAP_KEY, (old: any) =>
      old
        ? {
            ...old,
            problems: old.problems.map((item: Problem) =>
              String(item.id) === String(id) ? { ...item, ...patch } : item,
            ),
          }
        : old,
    );

    try {
      await api.problems.patch(id, payload);
    } catch (err: any) {
      if (prev) qc.setQueryData(BOOTSTRAP_KEY, prev);
      toast.error(err?.message || "Failed to save update");
    }
  };

  const reorderCategories = (fromName: string, toName: string) => {
    if (!fromName || !toName || fromName === toName) return;
    const next = [...categories];
    const fromIdx = next.indexOf(fromName);
    const toIdx = next.indexOf(toName);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setCatOrder(next);
    if (typeof window !== "undefined") {
      localStorage.setItem(`crate_cat_order_${mode}`, JSON.stringify(next));
    }
    toast.success(`Moved "${fromName}"`);
  };

  const reorderProblemsInGroup = async (groupRows: Problem[], fromId: string | number, toId: string | number) => {
    const fromIdx = groupRows.findIndex((r) => String(r.id) === String(fromId));
    const toIdx = groupRows.findIndex((r) => String(r.id) === String(toId));
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

    const reordered = [...groupRows];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);

    const slots = groupRows.map((r, i) => r.order ?? i + 1).sort((a, b) => a - b);
    for (let i = 1; i < slots.length; i++) {
      if (slots[i] <= slots[i - 1]) slots[i] = slots[i - 1] + 1;
    }

    const patches = reordered
      .map((item, idx) => ({ item, nextOrder: slots[idx] }))
      .filter(({ item, nextOrder }) => item.id && item.order !== nextOrder);

    if (patches.length === 0) return;
    await Promise.all(patches.map(({ item, nextOrder }) => api.problems.patch(item.id!, { order: nextOrder })));
    await refresh(BOOTSTRAP_KEY);
  };

  const inCat = useMemo(
    () => rawProblems.filter((p) => (p.category === cat || (p as any).section === cat)).sort((a, b) => a.order - b.order),
    [rawProblems, cat],
  );
  const visible = useMemo(
    () =>
      inCat.filter((p) => {
        if (
          q &&
          !`${p.title} ${p.subtopic} ${p.platform} ${(p.algos ?? []).join(" ")}`
            .toLowerCase()
            .includes(q.toLowerCase())
        )
          return false;
        if (statusFilter === "starred") return p.starred === 1;
        if (statusFilter !== "all" && p.status !== statusFilter) return false;
        return true;
      }),
    [inCat, q, statusFilter],
  );

  const grouped = useMemo(() => {
    const map = new Map<string, Problem[]>();
    for (const p of visible) {
      const keys = mode === "dsa" ? [p.subtopic] : (p.algos?.length ? p.algos : []);
      for (const k of keys) {
        if (mode === "algo" && (k === "Untagged" || !k)) continue;
        if (!map.has(k)) map.set(k, []);
        map.get(k)!.push(p);
      }
    }
    return [...map.entries()];
  }, [visible, mode]);

  const subtopics = useMemo(() => {
    const catObj = dbCategories.find(c => c.name === cat);
    if (!catObj || !catObj.id) return [];
    return dbSubtopics.filter(s => s.categoryId === catObj.id).map(s => s.name);
  }, [dbCategories, dbSubtopics, cat]);

  const allAlgos = useMemo(() => {
    const set = new Set<string>();
    rawProblems.forEach((p) => (p.algos ?? []).forEach((a) => set.add(a)));
    return [...set];
  }, [rawProblems]);

  const done = inCat.filter((p) => p.status === "done").length;
  const pct = inCat.length ? Math.round((done / inCat.length) * 100) : 0;

  const totalDone = useMemo(() => problems.filter((p) => p.status === "done").length, [problems]);
  const totalPct = problems.length ? Math.round((totalDone / problems.length) * 100) : 0;

  const categoryStats = useMemo(() => {
    const map = new Map<string, { total: number; done: number; groups: Array<{ name: string; total: number; done: number }> }>();
    for (const cName of categories) {
      const catProbs = problems.filter((p) => p.category === cName);
      const groupMap = new Map<string, { total: number; done: number }>();
      for (const p of catProbs) {
        const keys = mode === "dsa" ? [p.subtopic || "General"] : (p.algos?.length ? p.algos : []);
        for (const k of keys) {
          if (mode === "algo" && (!k || k === "Untagged")) continue;
          const prev = groupMap.get(k) || { total: 0, done: 0 };
          prev.total += 1;
          if (p.status === "done") prev.done += 1;
          groupMap.set(k, prev);
        }
      }
      map.set(cName, {
        total: catProbs.length,
        done: catProbs.filter((p) => p.status === "done").length,
        groups: Array.from(groupMap.entries()).map(([name, counts]) => ({ name, ...counts })),
      });
    }
    return map;
  }, [categories, problems, mode]);

  const jumpToGroup = (cName: string, groupName: string) => {
    if (cat !== cName) handleSelectCategory(cName);
    setActiveGroupFocus(groupName);
    setCollapsedGroups((prev) => ({ ...prev, [groupName]: false }));
    setDrawerOpen(false);
    setTimeout(() => {
      const el = document.getElementById(`sheet-group-${encodeURIComponent(groupName)}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Sidebar header matching Syntax Book */}
      <div className="flex items-center justify-between border-b border-[var(--line)] px-3.5 py-3">
        <div className="flex items-center gap-2">
          <Folder className="size-4 text-[var(--ink)]" />
          <span className="text-[12.5px] font-extrabold uppercase tracking-wider text-[var(--ink)]">
            {mode === "dsa" ? "DSA Topics" : "Algo Topics"}
          </span>
        </div>
        <span className="text-[11px] font-semibold text-[var(--muted-ink)] tabular-nums">
          {categories.length} topics · {problems.length}
        </span>
      </div>

      {/* Collapsible color-coded folder tree with drag-and-drop reorder */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-1">
        {categories.map((c, idx) => {
          const stats = categoryStats.get(c) || { total: 0, done: 0, groups: [] };
          const isCurr = cat === c;
          const isOpen = openTreeCats[c] ?? isCurr;
          const tint = FOLDER_TINTS[idx % FOLDER_TINTS.length];
          const num = String(idx + 1).padStart(2, "0");

          return (
            <div
              key={c}
              className={cn(
                "select-none rounded-[8px] transition-opacity",
                dragCat === c && "opacity-50",
              )}
              draggable
              onDragStart={() => setDragCat(c)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragCat && dragCat !== c) reorderCategories(dragCat, c);
                setDragCat(null);
              }}
              onDragEnd={() => setDragCat(null)}
            >
              <button
                onClick={() => {
                  const nextOpen = !isOpen;
                  setOpenTreeCats((prev) => ({ ...prev, [c]: nextOpen }));
                  if (!isCurr) {
                    handleSelectCategory(c);
                    setActiveGroupFocus("");
                    setOpenTreeCats((prev) => ({ ...prev, [c]: true }));
                  }
                }}
                className={cn(
                  "group flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px] font-bold transition-colors",
                  isCurr ? "bg-[var(--paper-2)] text-[var(--ink)]" : "text-[var(--ink-2)] hover:bg-[var(--paper-2)]/70",
                )}
                title="Click to select/expand · Drag to reorder"
              >
                {isOpen ? (
                  <ChevronDown className="size-3.5 shrink-0 text-[var(--muted-ink)]" />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0 text-[var(--muted-ink)]" />
                )}
                <span className={cn("grid size-5 shrink-0 place-items-center rounded-[5px] border border-[var(--ink)]/50", tint)}>
                  {isOpen ? <FolderOpen className="size-3" /> : <Folder className="size-3" />}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {num}. {c}
                </span>
                <span className="text-[11px] font-semibold text-[var(--muted-ink)] tabular-nums">
                  {stats.done}/{stats.total}
                </span>
              </button>

              {stats.groups.length > 0 && (
                <div
                  className={cn(
                    "grid transition-[grid-template-rows] duration-200 ease-out",
                    isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
                  )}
                >
                  <div className="overflow-hidden">
                    <div className="tree-branch my-1 space-y-0.5 py-0.5">
                      {stats.groups.map((g) => {
                        const isFocused = isCurr && activeGroupFocus === g.name;
                        return (
                          <button
                            key={g.name}
                            onClick={() => jumpToGroup(c, g.name)}
                            className={cn(
                              "tree-leaf flex w-full items-center justify-between gap-2 rounded-[7px] px-2 py-1 text-left text-[11.5px] transition-all",
                              isFocused
                                ? "btn-pop bg-[var(--green)] font-bold text-[var(--ink)]"
                                : "font-medium text-[var(--muted-ink)] hover:bg-[var(--paper-2)] hover:text-[var(--ink)]",
                            )}
                          >
                            <span className="min-w-0 flex-1 truncate">{g.name}</span>
                            <span className="shrink-0 text-[10.5px] tabular-nums opacity-75">
                              {g.done}/{g.total}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        <button
          onClick={() => setAddingSection(true)}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-[var(--line-strong)] py-1.5 text-xs font-semibold text-[var(--muted-ink)] hover:border-[var(--ink)] hover:text-[var(--ink)]"
        >
          <Plus className="size-3.5" /> Add Section
        </button>
      </div>

      {/* Bottom overall progress dock */}
      <div className="border-t border-[var(--line)] bg-[var(--paper-2)] p-3">
        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[var(--muted-ink)]">
          <span>Overall Progress</span>
          <span className="text-[var(--ink)] tabular-nums">
            {totalDone}/{problems.length} · {totalPct}%
          </span>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full border border-[var(--ink)]/30 bg-[var(--sheet)]">
          <div
            className="h-full bg-[var(--accent-ink)] transition-all"
            style={{ width: `${totalPct}%` }}
          />
        </div>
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
          storageKey={`rosetta_sheet_sidebar_${mode}`}
          defaultWidth={276}
          minWidth={210}
          maxWidth={460}
          drawerOpen={drawerOpen}
          onCloseDrawer={() => setDrawerOpen(false)}
        >
          {sidebarContent}
        </ResizableSidebar>

        <main className="flex-1 min-w-0 p-2.5 sm:p-5 lg:p-6">
          <div className="paper-card paper-grid p-3 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-1 min-w-[140px] sm:flex-initial">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-ink)]" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Filter problems..."
                    className="h-9 w-full sm:w-52 rounded-[8px] border border-[var(--line-strong)] bg-[var(--sheet)] pl-8 pr-3 text-sm text-[var(--ink)] placeholder:text-[var(--muted-ink)] outline-none focus:border-[var(--ink)]"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                  className="h-9 rounded-[8px] border border-[var(--line-strong)] bg-[var(--sheet)] px-2.5 text-sm font-medium text-[var(--ink)] outline-none focus:border-[var(--ink)]"
                >
                  <option value="all">All</option>
                  <option value="done">Solved</option>
                  <option value="progress">In progress</option>
                  <option value="unsolved">Unsolved</option>
                  <option value="starred">Starred</option>
                </select>
                <button
                  onClick={() => setEditing(emptyProblem(cat, activeGroupFocus || subtopics[0] || "General"))}
                  className="btn-pop inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--green)] px-3 text-sm font-bold text-[var(--ink)]"
                >
                  <Plus className="size-4" /> Problem
                </button>
                <button
                  onClick={() => setEditMode((prev) => !prev)}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-[8px] border px-3 text-sm font-semibold transition-colors",
                    editMode
                      ? "btn-pop border-[var(--ink)] bg-[var(--sand)] text-[var(--ink)]"
                      : "border-[var(--line-strong)] bg-[var(--sheet)] text-[var(--muted-ink)] hover:text-[var(--ink)]",
                  )}
                >
                  <Pencil className="size-4" /> <span className="hidden sm:inline">Edit Mode</span><span className="sm:hidden">Edit</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-9 items-center rounded-[8px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-2.5 text-xs font-bold text-[var(--muted-ink)]">
                  {problems.length} problems
                </span>
                <button
                  onClick={() => setChatOpen((o) => !o)}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-[8px] border px-3 text-sm font-semibold transition-colors",
                    chatOpen
                      ? "btn-pop border-[var(--ink)] bg-[var(--violet)] text-[var(--ink)]"
                      : "border-[var(--line-strong)] bg-[var(--sheet)] text-[var(--muted-ink)] hover:text-[var(--ink)]",
                  )}
                >
                  <Bot className="size-4" /> Assistant
                </button>
                {mode !== "algo" && trashedProblems.length > 0 && (
                  <button
                    onClick={() => setTrashOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 text-sm font-semibold text-destructive hover:bg-destructive/20"
                  >
                    <Trash2 className="size-4" /> Trash ({trashedProblems.length})
                  </button>
                )}
              </div>
            </div>

            {(isPending || isFetching) && rawProblems.length === 0 ? (
              <div className="mt-8 text-center p-12 border border-dashed border-[var(--line-strong)] rounded-lg bg-[var(--sheet)]">
                <p className="text-sm font-semibold text-[var(--muted-ink)]">Loading your sheet…</p>
              </div>
            ) : categories.length === 0 ? (
              <div className="mt-8 text-center p-12 border border-dashed border-[var(--line-strong)] rounded-lg bg-[var(--sheet)]">
                <p className="text-[var(--ink)] mb-2 font-semibold">Your problem set is currently empty.</p>
                <p className="text-xs text-[var(--muted-ink)] mb-6">Create your own custom sections to get started.</p>
                <div className="flex items-center justify-center gap-3">
                  <button
                    onClick={() => setAddingSection(true)}
                    className="btn-pop inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--green)] px-4 text-sm font-bold text-[var(--ink)]"
                  >
                    <Plus className="size-4" /> Add Section
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="mt-3 overflow-hidden rounded-[10px] border border-[var(--line-strong)] bg-[var(--sheet)]">
                  <div className="h-[3px] w-full bg-[var(--paper-2)]">
                    <div
                      className="h-full bg-red-500 transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="flex flex-1 items-center gap-2.5 min-w-0">
                      <span className="font-extrabold text-sm text-[var(--accent-ink)] truncate">{cat} progress</span>
                      {editMode && (
                        <div className="ml-auto flex items-center gap-1.5 pr-1">
                          <button
                            onClick={() => setAddingSubtopic(true)}
                            className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--green)] transition-colors"
                          >
                            <Plus className="inline size-3 mr-0.5" /> Sub section
                          </button>
                          <button
                            onClick={() => setRenamingSection(true)}
                            className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--sand)] transition-colors"
                          >
                            Rename
                          </button>
                          <button
                            onClick={() => setDeletingSection(true)}
                            className="rounded-[6px] border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive hover:bg-destructive hover:text-destructive-foreground transition-colors"
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-xs font-bold text-[var(--ink)]">
                      {done}/{inCat.length} solved · {pct}%
                    </span>
                  </div>
                </div>

                {isPending && <p className="mt-6 text-sm text-[var(--muted-ink)]">Loading your sheet…</p>}

                <div className="mt-6 space-y-6">
                  {grouped.map(([group, rows]) => {
                    const sd = rows.filter((r) => r.status === "done").length;
                    const subPct = rows.length ? Math.round((sd / rows.length) * 100) : 0;
                    return (
                      <section
                        key={group}
                        id={`sheet-group-${encodeURIComponent(group)}`}
                        className="overflow-hidden rounded-[12px] border border-[var(--line-strong)] bg-[var(--sheet)] shadow-sm"
                      >
                        <div className="h-1 w-full bg-[var(--paper-2)]">
                          <div
                            className="h-full bg-red-500 transition-all duration-300"
                            style={{ width: `${subPct}%` }}
                          />
                        </div>
                        <div className="p-3 sm:p-4">
                        <div
                          onClick={() => handleToggleCollapse(group)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleToggleCollapse(group);
                            }
                          }}
                          className="mb-2 flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-[8px] px-1 py-0.5 transition-colors hover:bg-[var(--paper-2)]/60"
                        >
                          <div className="flex w-full items-center gap-3">
                            <span className="flex items-center gap-2 text-base sm:text-lg font-extrabold uppercase tracking-wide text-[var(--ink)]">
                              {collapsedGroups[group] ? <ChevronRight className="size-5" /> : <ChevronDown className="size-5" />}
                              {group}
                            </span>
                            {editMode && (
                              <div className="ml-auto flex items-center gap-2 pr-4" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => setRenamingSubtopic(group)}
                                  className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--sand)]"
                                >
                                  Rename
                                </button>
                                <button
                                  onClick={() => setDeletingSubtopic(group)}
                                  className="rounded-[6px] border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive hover:bg-destructive hover:text-destructive-foreground transition-colors"
                                >
                                  Delete
                                </button>
                              </div>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-sm font-bold text-[var(--muted-ink)]">
                            {sd}/{rows.length}
                          </span>
                        </div>

                        {!collapsedGroups[group] && (
                          <div className="mt-3 overflow-x-auto rounded-[10px] border border-[var(--line-strong)] bg-[var(--sheet)]">
                            <table className="w-full text-[13px]">
                              <thead className="bg-[var(--paper-2)] text-[11px] uppercase text-[var(--ink)]">
                                <tr>
                                  <th className="w-7 border-r border-[var(--line)] px-1 py-2.5 text-center" aria-label="Drag to reorder" />
                                  <th className="w-11 border-r border-[var(--line)] px-1.5 py-2.5 text-center font-extrabold">Done</th>
                                  <th className="w-9 border-r border-[var(--line)] px-1.5 py-2.5 text-center text-sm font-extrabold" aria-label="Starred">★</th>
                                  <th className="border-r border-[var(--line)] px-2.5 py-2.5 text-left font-extrabold">Problem</th>
                                  <th className="w-14 border-r border-[var(--line)] px-1.5 py-2.5 text-center font-extrabold">Art</th>
                                  <th className="w-14 border-r border-[var(--line)] px-1.5 py-2.5 text-center font-extrabold">Vid</th>
                                  <th className="w-16 border-r border-[var(--line)] px-1.5 py-2.5 text-center font-extrabold">Link</th>
                                  <th className="w-12 border-r border-[var(--line)] px-1.5 py-2.5 text-center font-extrabold">Note</th>
                                  <th className="w-20 border-r border-[var(--line)] px-2 py-2.5 text-left font-extrabold">Diff</th>
                                  <th className="w-28 border-r border-[var(--line)] px-2 py-2.5 text-left font-extrabold">Revision</th>
                                  <th className="w-16 px-1.5 py-2.5 text-center font-extrabold">Edit</th>
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((p) => (
                                  <tr
                                    key={`${group}-${p.id}`}
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      if (dragProbId && p.id && dragProbId !== p.id) {
                                        reorderProblemsInGroup(rows, dragProbId, p.id);
                                      }
                                      setDragProbId(null);
                                    }}
                                    className={cn(
                                      "border-t border-[var(--line)] odd:bg-[var(--sheet)] even:bg-[var(--paper-2)]/55 hover:bg-[var(--violet)]/35 transition-colors",
                                      dragProbId === p.id && "opacity-45",
                                    )}
                                  >
                                    <td className="border-r border-[var(--line)] px-1 py-2 text-center">
                                      <div
                                        draggable={Boolean(p.id)}
                                        onDragStart={(e) => {
                                          setDragProbId(p.id ?? null);
                                          e.dataTransfer.effectAllowed = "move";
                                        }}
                                        onDragEnd={() => setDragProbId(null)}
                                        className="mx-auto inline-flex cursor-grab active:cursor-grabbing items-center justify-center rounded p-1 text-[var(--muted-ink)] hover:text-[var(--ink)]"
                                        title="Drag row to reorder"
                                      >
                                        <GripVertical className="size-3.5" />
                                      </div>
                                    </td>
                                    <td className="border-r border-[var(--line)] px-1.5 py-2 text-center">
                                      <button
                                        type="button"
                                        aria-label={p.status === "done" ? `Mark ${p.title} unsolved` : `Mark ${p.title} done`}
                                        onClick={() =>
                                          update(p.id!, { status: p.status === "done" ? "unsolved" : "done" })
                                        }
                                        className={cn(
                                          "mx-auto grid size-5.5 place-items-center rounded border-2 transition-colors",
                                          p.status === "done"
                                            ? "border-[var(--success-ink)] bg-[var(--mint)] text-[var(--ink)]"
                                            : "border-[var(--line-strong)] text-transparent hover:border-[var(--ink)]",
                                        )}
                                      >
                                        <Check className="size-3.5" />
                                      </button>
                                    </td>
                                    <td className="border-r border-[var(--line)] px-1.5 py-2 text-center">
                                      <button type="button" aria-label={p.starred ? "Remove star" : "Star problem"} onClick={() => update(p.id!, { starred: p.starred ? 0 : 1 })}>
                                        <Star
                                          className={cn(
                                            "size-4.5 transition-colors",
                                            p.starred ? "fill-amber-500 text-amber-500" : "text-[var(--muted-ink)] hover:text-[var(--ink)]",
                                          )}
                                        />
                                      </button>
                                    </td>
                                    <td className="border-r border-[var(--line)] px-2.5 py-2">
                                      <span className={cn("font-bold text-[var(--ink)] leading-snug", p.status === "done" && "text-[var(--muted-ink)] line-through")}>
                                        {p.title}
                                      </span>
                                    </td>
                                    <IconLink href={p.articleUrl} icon={BookOpen} />
                                    <IconLink href={p.youtubeUrl} icon={Youtube} />
                                    <PracticeLinksCell problem={p} />
                                    <td className="border-r border-[var(--line)] px-1.5 py-2 text-center">
                                      <button
                                        onClick={() => setNoteOf(p)}
                                        className={cn(
                                          "inline-flex rounded-[6px] border p-1 transition-colors",
                                          p.note
                                            ? "border-[var(--ink)] bg-[var(--green)] text-[var(--ink)]"
                                            : "border-[var(--line-strong)] bg-[var(--sheet)] text-[var(--muted-ink)] hover:text-[var(--ink)]",
                                        )}
                                      >
                                        <FileText className="size-3.5" />
                                      </button>
                                    </td>
                                    <td className="border-r border-[var(--line)] px-2 py-2">
                                      <span className={cn("inline-flex rounded-[6px] border border-[var(--ink)]/50 px-1.5 py-0.5 text-[11px] font-extrabold", DIFF_CLASS[p.difficulty])}>
                                        {p.difficulty}
                                      </span>
                                    </td>
                                    <td className="border-r border-[var(--line)] px-2 py-2">
                                      <select
                                        value={p.revision}
                                        onChange={(e) => update(p.id!, { revision: e.target.value as Revision })}
                                        className="w-full rounded-[6px] border border-[var(--line-strong)] bg-[var(--sheet)] px-1.5 py-1 text-[11px] font-bold text-[var(--ink)] outline-none focus:border-[var(--ink)]"
                                      >
                                        {REVISIONS.map((r) => (
                                          <option key={r} value={r}>
                                            {r}
                                          </option>
                                        ))}
                                      </select>
                                    </td>
                                    <td className="px-1.5 py-2">
                                      <div className="flex justify-center gap-1.5 text-[var(--ink)]">
                                        <button
                                          aria-label={`Edit ${p.title}`}
                                          onClick={() => setEditing(p)}
                                          className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--sheet)] p-1 hover:bg-[var(--sand)]"
                                        >
                                          <Pencil className="size-3.5" />
                                        </button>
                                        <button
                                          aria-label={`Delete ${p.title}`}
                                          onClick={() => setDeleting(p)}
                                          className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--sheet)] p-1 hover:bg-[var(--red)] hover:text-destructive"
                                        >
                                          <Trash2 className="size-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        </div>
                      </section>
                    );
                  })}
                  {!isPending && grouped.length === 0 && (
                    <p className="text-sm text-[var(--muted-ink)]">No problems match those filters.</p>
                  )}
                </div>
              </>
            )}
          </div>
        </main>
      </div>

      <AnimatePresence>
        {chatOpen && (
          <ChatBot
            context={mode}
            onRefresh={async () => {
              await refresh(BOOTSTRAP_KEY);
            }}
            onClose={() => setChatOpen(false)}
            onAddProblem={async (payload) => {
              if (!payload.title) return;
              const categoryName = payload.category ?? cat;
              const subtopicName = payload.subtopic ?? (subtopics[0] ?? "General");

              await api.problems.create({
                title: payload.title,
                category: categoryName,
                subtopic: subtopicName,
                difficulty: payload.difficulty ?? "Medium",
                status: (payload as any).status ?? "unsolved",
                starred: Boolean((payload as any).starred),
                revision: (payload as any).revision ?? "Unrevised",
                note: (payload as any).note ?? "",
                algos: (payload as any).algos ?? [],
                article_url: payload.article_url ?? "",
                youtube_url: payload.youtube_url ?? "",
                practice_links: payload.practice_links ?? (payload.practice_url ? [{ platform: payload.platform ?? "LeetCode", url: payload.practice_url }] : []),
              });
              await refresh(BOOTSTRAP_KEY);
              toast.success(`Added: ${payload.title}`);
            }}
            onAddMultipleProblems={async (payloads) => {
              const syncPayloads = payloads.map(p => ({
                title: p.title,
                category: p.category ?? cat,
                subtopic: p.subtopic ?? (subtopics[0] ?? "General"),
                difficulty: p.difficulty ?? "Medium",
                article_url: p.article_url ?? "",
                youtube_url: p.youtube_url ?? "",
                practice_links: p.practice_links ?? (p.practice_url ? [{ platform: p.platform ?? "LeetCode", url: p.practice_url }] : []),
              }));
              await api.problems.sync(syncPayloads);
              await refresh(BOOTSTRAP_KEY);
              toast.success(`Added / synced ${payloads.length} problems with backend database.`);
            }}
          />
        )}
      </AnimatePresence>

      <NoteModal
        problem={noteOf}
        onClose={() => setNoteOf(null)}
        onSave={async (text) => {
          if (noteOf?.id) await update(noteOf.id, { note: text });
          setNoteOf(null);
          toast.success("Note saved");
        }}
      />

      <ProblemModal
        problem={editing}
        categories={categories}
        dbCategories={dbCategories}
        dbSubtopics={dbSubtopics}
        problems={rawProblems}
        onClose={() => setEditing(null)}
        onSave={async (value) => {
          if (value.id) {
            const updated = await api.problems.patch(String(value.id), {
              title: value.title,
              category: value.category,
              subtopic: value.subtopic,
              difficulty: value.difficulty,
              status: value.status,
              starred: Boolean(value.starred),
              note: value.note,
              revision: value.revision,
              algos: value.algos,
              article_url: value.articleUrl,
              youtube_url: value.youtubeUrl,
              practice_links: value.practiceLinks,
            });
            const norm = normalizeProblem(updated);
            qc.setQueryData<any>(BOOTSTRAP_KEY, (old: any) =>
              old
                ? {
                    ...old,
                    problems: old.problems.map((p: Problem) =>
                      String(p.id) === String(norm.id) ? norm : p,
                    ),
                  }
                : old,
            );
          } else {
            const created = await api.problems.create({
              title: value.title,
              category: value.category,
              subtopic: value.subtopic,
              difficulty: value.difficulty,
              status: value.status,
              starred: Boolean(value.starred),
              note: value.note,
              revision: value.revision,
              algos: value.algos,
              article_url: value.articleUrl,
              youtube_url: value.youtubeUrl,
              practice_links: value.practiceLinks,
            });
            const norm = normalizeProblem(created);
            qc.setQueryData<any>(BOOTSTRAP_KEY, (old: any) => {
              if (!old) return old;
              const hasCat = old.categories?.some((c: any) => c.name === norm.category);
              return {
                ...old,
                problems: [...old.problems, norm],
                categories: hasCat
                  ? old.categories
                  : [...(old.categories || []), { id: `tmp-${norm.category}`, name: norm.category, created_at: new Date().toISOString() }],
              };
            });
          }
          setEditing(null);
          toast.success("Problem saved");
        }}
      />

      <ConfirmDialog
        open={!!deleting}
        title="Remove this problem?"
        description={deleting?.title}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting?.id) {
            await api.problems.delete(String(deleting.id));
            setDeleting(null);
            await refresh(BOOTSTRAP_KEY);
            toast.success("Problem moved to trash");
          }
        }}
      />

      <AskDialog
        open={addingSection}
        title="New section"
        description="Creates a new section."
        fields={[
          { name: "section", label: "Section name", placeholder: "STRING" },
        ]}
        onCancel={() => setAddingSection(false)}
        onSubmit={async (v) => {
          const section = v.section?.trim().toUpperCase();
          if (!section) return;
          setAddingSection(false);
          await api.sections.createCategory(section);
          await refresh(BOOTSTRAP_KEY);
          setCat(section);
        }}
      />

      <AskDialog
        open={addingSubtopic}
        title={`Add sub section to "${cat}"`}
        description="Enter the name of the new sub section."
        fields={[
          { name: "name", label: "Sub section name", placeholder: "e.g. Graph" },
        ]}
        onCancel={() => setAddingSubtopic(false)}
        onSubmit={async (v) => {
          const name = v.name?.trim();
          if (!name) return;
          setAddingSubtopic(false);
          const catObj = dbCategories.find(c => c.name === cat);
          if (catObj?.id) {
            await api.sections.createSubtopic(catObj.id, name);
            await refresh(BOOTSTRAP_KEY);
          }
        }}
      />

      <AskDialog
        open={renamingSection}
        title={`Rename section "${cat}"`}
        description="This will update the category for all problems in this section."
        fields={[
          { name: "newName", label: "New Section Name", placeholder: "e.g. DYNAMIC PROGRAMMING", value: cat },
        ]}
        onCancel={() => setRenamingSection(false)}
        onSubmit={async (v) => {
          const newName = v.newName?.trim().toUpperCase();
          if (!newName || newName === cat) return;
          setRenamingSection(false);
          
          const catObj = dbCategories.find(c => c.name === cat);
          if (catObj?.id) {
            await api.sections.renameCategory(catObj.id, newName);
          }
          const problemsToUpdate = rawProblems.filter(p => p.category === cat);
          for (const p of problemsToUpdate) {
            if (p.id) await api.problems.patch(String(p.id), { category: newName });
          }
          await refresh(BOOTSTRAP_KEY);
          setCat(newName);
          toast.success("Section renamed");
        }}
      />

      <ConfirmDialog
        open={deletingSection}
        title={`Delete section "${cat}"?`}
        description={`WARNING: This will move ALL problems inside the "${cat}" section to trash. This action can be undone from trash.`}
        onCancel={() => setDeletingSection(false)}
        onConfirm={async () => {
          setDeletingSection(false);
          await api.problems.deleteSection(cat);
          await refresh(BOOTSTRAP_KEY);
          toast.success("Section and all its problems moved to trash");
        }}
      />

      <AskDialog
        open={!!renamingSubtopic}
        title={`Rename subtopic "${renamingSubtopic}"`}
        description={`This will rename the subtopic for all problems currently in "${renamingSubtopic}".`}
        fields={[
          { name: "newName", label: "New Subtopic Name", placeholder: "e.g. Trees", value: renamingSubtopic || "" },
        ]}
        onCancel={() => setRenamingSubtopic(null)}
        onSubmit={async (v) => {
          const newName = v.newName?.trim();
          if (!newName || !renamingSubtopic || newName === renamingSubtopic) return;
          const oldName = renamingSubtopic;
          setRenamingSubtopic(null);
          
          const problemsToUpdate = rawProblems.filter(p => p.subtopic === oldName && p.category === cat);
          for (const p of problemsToUpdate) {
            if (p.id) await api.problems.patch(String(p.id), { subtopic: newName });
          }
          await refresh(BOOTSTRAP_KEY);
          toast.success("Subtopic renamed");
        }}
      />

      <ConfirmDialog
        open={!!deletingSubtopic}
        title={`Delete subtopic "${deletingSubtopic}"?`}
        description={`WARNING: This will move ALL problems inside the "${deletingSubtopic}" subtopic to trash.`}
        onCancel={() => setDeletingSubtopic(null)}
        onConfirm={async () => {
          const subtopicName = deletingSubtopic;
          setDeletingSubtopic(null);
          if (!subtopicName) return;
          const problemsToDelete = rawProblems.filter(p => p.subtopic === subtopicName && p.category === cat);
          for (const p of problemsToDelete) {
            if (p.id) await api.problems.delete(String(p.id));
          }
          await refresh(BOOTSTRAP_KEY);
          toast.success("Subtopic problems moved to trash");
        }}
      />

      <Dialog open={trashOpen} onOpenChange={setTrashOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <span>Trash Bin ({trashedProblems.length})</span>
              {trashedProblems.length > 0 && (
                <button
                  onClick={async () => {
                    await api.problems.restoreAll();
                    await refresh(BOOTSTRAP_KEY);
                    toast.success("Restored all problems from trash!");
                  }}
                  className="mr-6 rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Restore All
                </button>
              )}
            </DialogTitle>
          </DialogHeader>
          <div className="max-h-96 overflow-y-auto space-y-2 py-2">
            {trashedProblems.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">Trash is empty.</p>
            ) : (
              trashedProblems.map(p => (
                <div key={p.id} className="flex items-center justify-between rounded-lg border border-border p-3">
                  <div>
                    <div className="font-medium text-sm">{p.title}</div>
                    <div className="text-xs text-muted-foreground">{p.category} &bull; {p.subtopic}</div>
                  </div>
                  <button
                    onClick={async () => {
                      if (p.id) await api.problems.restore(String(p.id));
                      await refresh(BOOTSTRAP_KEY);
                      toast.success(`Restored: ${p.title}`);
                    }}
                    className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-accent"
                  >
                    Restore
                  </button>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Floating Add Problem button — accessible anywhere without scrolling to top */}
      <button
        onClick={() => setEditing(emptyProblem(cat, activeGroupFocus || subtopics[0] || "General"))}
        title="Add Problem"
        className="btn-pop fixed bottom-5 right-5 z-30 inline-flex h-11 items-center gap-1.5 rounded-full bg-[var(--green)] px-4 text-sm font-extrabold text-[var(--ink)] shadow-lg"
      >
        <Plus className="size-4" /> Problem
      </button>
    </AppShell>
  );
}

function IconLink({ href, icon: Icon }: { href: string; icon: typeof BookOpen }) {
  return (
    <td className="border-r border-[var(--line)] px-1.5 py-2 text-center">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex rounded bg-background p-1 text-foreground ring-1 ring-border transition-colors hover:text-[var(--accent-ink)]"
        >
          <Icon className="size-3.5" />
        </a>
      ) : (
        <Icon className="inline-flex size-3.5 text-foreground/35" />
      )}
    </td>
  );
}

function detectPlatform(url: string): string {
  const u = (url || "").toLowerCase();
  if (u.includes("leetcode.com")) return "LeetCode";
  if (u.includes("geeksforgeeks.org") || u.includes("gfg")) return "GFG";
  if (u.includes("naukri.com") || u.includes("codingninjas.com")) return "CodingNinjas";
  if (u.includes("takeuforward.org")) return "TakeUForward";
  if (u.includes("lightoj.com")) return "LightOJ";
  if (u.includes("spoj.com")) return "SPOJ";
  if (u.includes("codeforces.com")) return "Codeforces";
  if (u.includes("atcoder.jp")) return "AtCoder";
  if (u.includes("codechef.com")) return "CodeChef";
  if (u.includes("cses.fi")) return "CSES";
  if (u.includes("hackerrank.com")) return "HackerRank";
  if (u.includes("interviewbit.com")) return "InterviewBit";
  try {
    const host = new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "");
    const name = host.split(".")[0];
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : "Link";
  } catch {
    return "Link";
  }
}

function PracticeLinksCell({ problem }: { problem: Problem }) {
  const links = problem.practiceLinks && problem.practiceLinks.length > 0 
    ? problem.practiceLinks 
    : (problem.practiceUrl ? [{ platform: problem.platform || "Practice", url: problem.practiceUrl }] : []);
    
  if (links.length === 0) {
    return (
      <td className="border-r border-[var(--line)] px-1.5 py-2 text-center">
        <ExternalLink className="inline-flex size-3.5 text-foreground/35" />
      </td>
    );
  }

  return (
    <td className="border-r border-[var(--line)] px-1.5 py-2 text-center">
      <div className="flex justify-center gap-1 flex-wrap">
        {links.map((l, i) => {
          const plat = l.platform?.trim() || detectPlatform(l.url);
          const p = plat.toLowerCase();
          let badge = plat.slice(0, 3).toUpperCase();
          let color = "text-muted-foreground hover:text-[var(--accent-ink)]";
          if (p.includes("leetcode")) { badge = "LC"; color = "text-yellow-600 dark:text-yellow-500 hover:text-yellow-500"; }
          else if (p.includes("gfg") || p.includes("geeks")) { badge = "GFG"; color = "text-green-600 dark:text-green-500 hover:text-green-500"; }
          else if (p.includes("naukri") || p.includes("coding ninjas") || p.includes("codingninjas")) { badge = "CN"; color = "text-orange-600 dark:text-orange-500 hover:text-orange-500"; }
          else if (p.includes("striver") || p.includes("takeuforward")) { badge = "TUF"; color = "text-red-600 dark:text-red-500 hover:text-red-500"; }
          else if (p.includes("lightoj")) { badge = "LOJ"; color = "text-amber-600 dark:text-amber-400 hover:text-amber-500"; }
          else if (p.includes("spoj")) { badge = "SPOJ"; color = "text-sky-600 dark:text-sky-400 hover:text-sky-500"; }
          else if (p.includes("codeforces")) { badge = "CF"; color = "text-blue-600 dark:text-blue-400 hover:text-blue-500"; }
          else if (p.includes("atcoder")) { badge = "AC"; color = "text-slate-600 dark:text-slate-300"; }
          else if (p.includes("codechef")) { badge = "CC"; color = "text-amber-700 dark:text-amber-400"; }
          else if (p.includes("cses")) { badge = "CSES"; color = "text-emerald-600 dark:text-emerald-400"; }

          return (
            <a key={i} href={l.url} target="_blank" rel="noreferrer" title={`${plat}: ${l.url}`}
              className={cn("text-[9px] font-bold px-1 py-0.5 rounded border border-border bg-background transition-colors", color)}>
              {badge}
            </a>
          );
        })}
      </div>
    </td>
  );
}

function NoteModal({
  problem, onClose, onSave,
}: {
  problem: Problem | null;
  onClose: () => void;
  onSave: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setText(problem?.note ?? "");
    setExpanded(false);
  }, [problem]);

  return (
    <Dialog open={!!problem} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className={cn(
          "flex flex-col overflow-hidden",
          expanded
            ? "w-[90vw] max-w-[90vw] h-[90vh] max-h-[90vh]"
            : "max-w-3xl max-h-[85vh]",
        )}
      >
        <DialogHeader className="shrink-0 pr-8">
          <div className="flex items-center justify-between gap-2">
            <DialogTitle className="text-base font-semibold truncate">{problem?.title}</DialogTitle>
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              title={expanded ? "Default size" : "Expand (90% screen)"}
              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-colors shrink-0"
            >
              {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
              <span className="hidden sm:inline">{expanded ? "Restore" : "Expand"}</span>
            </button>
          </div>
        </DialogHeader>
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          <CodeEditor
            mode="prose"
            value={text}
            onChange={setText}
            minHeight={expanded ? "100%" : "320px"}
            className="w-full rounded-md border border-border"
          />
        </div>
        <div className="shrink-0 flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(text)}
            className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Save note
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProblemModal({
  problem, categories, dbCategories, dbSubtopics, problems, onClose, onSave,
}: {
  problem: Problem | null;
  categories: string[];
  dbCategories: CategoryOut[];
  dbSubtopics: { id: string; categoryId: string; name: string }[];
  problems: Problem[];
  onClose: () => void;
  onSave: (value: Problem) => Promise<void> | void;
}) {
  const [draft, setDraft] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(problem);
    setSaving(false);
  }, [problem]);

  const value = draft ?? problem;
  const set = (patch: Partial<Problem>) => value && setDraft({ ...value, ...patch });

  const getSubtopicsForCat = (catName: string) => {
    const st = new Set<string>();
    const catObj = dbCategories.find((c) => c.name === catName);
    if (catObj) {
      dbSubtopics.filter((s) => s.categoryId === catObj.id).forEach((s) => st.add(s.name));
    }
    SEED.forEach((c) => {
      if (c.key === catName) c.subtopics.forEach((s) => st.add(s.name));
    });
    problems.filter((p) => p.category === catName && !p.deleted).forEach((p) => {
      if (p.subtopic) st.add(p.subtopic);
    });
    if (st.size === 0) st.add("General");
    return Array.from(st);
  };

  const effectiveCat = value?.category && categories.includes(value.category)
    ? value.category
    : (value?.category || categories[0] || "Uncategorized");

  const availableSubtopics = useMemo(() => {
    if (!value) return ["General"];
    return getSubtopicsForCat(effectiveCat);
  }, [problems, dbCategories, dbSubtopics, effectiveCat, value]);

  const effectiveSubtopic = value?.subtopic && availableSubtopics.includes(value.subtopic)
    ? value.subtopic
    : availableSubtopics[0];

  const handleSave = async () => {
    if (!value || saving) return;
    if (!value.title.trim()) return toast.error("Give the problem a title");
    setSaving(true);
    try {
      const cleanedLinks = (value.practiceLinks || [])
        .filter((l) => l.url && l.url.trim())
        .map((l) => ({
          platform: l.platform?.trim() || detectPlatform(l.url),
          url: l.url.trim(),
        }));
      await onSave({
        ...value,
        category: effectiveCat,
        subtopic: effectiveSubtopic,
        practiceLinks: cleanedLinks,
      });
      setDraft(null);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save problem");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!problem} onOpenChange={(o) => { if (!o && !saving) { setDraft(null); onClose(); } }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">{problem?.id ? "Edit problem" : "Add problem"}</DialogTitle>
        </DialogHeader>
        {value && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title" className="sm:col-span-2">
              <input value={value.title} onChange={(e) => set({ title: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Section">
              <select 
                value={effectiveCat} 
                onChange={(e) => {
                  const newCat = e.target.value;
                  const subs = getSubtopicsForCat(newCat);
                  set({ category: newCat, subtopic: subs.includes(value.subtopic) ? value.subtopic : subs[0] });
                }} 
                className={inputCls}
              >
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Subsection">
              <select 
                value={effectiveSubtopic} 
                onChange={(e) => set({ subtopic: e.target.value })} 
                className={inputCls}
              >
                {availableSubtopics.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="Difficulty">
              <select
                value={value.difficulty}
                onChange={(e) => set({ difficulty: e.target.value as Difficulty })}
                className={inputCls}
              >
                {["Easy", "Medium", "Hard"].map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </Field>
            <div className="sm:col-span-2 space-y-2">
              <label className="text-xs font-medium text-muted-foreground">Practice links (Platform + URL)</label>
              {(() => {
                const baseLinks =
                  value.practiceLinks && value.practiceLinks.length > 0
                    ? value.practiceLinks
                    : value.practiceUrl
                      ? [{ platform: value.platform || "Practice", url: value.practiceUrl }]
                      : [];
                const last = baseLinks[baseLinks.length - 1];
                const displayLinks =
                  !last || last.url.trim() !== "" || last.platform.trim() !== ""
                    ? [...baseLinks, { platform: "", url: "" }]
                    : baseLinks;

                return displayLinks.map((l, i) => {
                  const touched = l.url.trim() !== "" || l.platform.trim() !== "";
                  return (
                    <div key={i} className="flex gap-2 items-center">
                      <input
                        value={l.platform}
                        placeholder="Platform (auto)"
                        onChange={(e) => {
                          const next = [...displayLinks];
                          next[i] = { ...next[i], platform: e.target.value };
                          set({ practiceLinks: next });
                        }}
                        className={cn(inputCls, "w-1/3")}
                      />
                      <input
                        value={l.url}
                        placeholder="https://lightoj.com/problem/..."
                        onChange={(e) => {
                          const url = e.target.value;
                          const next = [...displayLinks];
                          const autoPlat =
                            !next[i].platform?.trim() && url.trim()
                              ? detectPlatform(url)
                              : next[i].platform;
                          next[i] = { ...next[i], url, platform: autoPlat };
                          set({ practiceLinks: next });
                        }}
                        className={cn(inputCls, "flex-1")}
                      />
                      {touched && (
                        <button
                          type="button"
                          title="Remove link"
                          onClick={() => {
                            const next = [...displayLinks];
                            next.splice(i, 1);
                            set({ practiceLinks: next });
                          }}
                          className="text-muted-foreground hover:text-destructive p-1 rounded transition-colors"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
            <Field label="Article link" className="sm:col-span-2">
              <input value={value.articleUrl} onChange={(e) => set({ articleUrl: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Video link" className="sm:col-span-2">
              <input value={value.youtubeUrl} onChange={(e) => set({ youtubeUrl: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Algorithm tags (comma separated)" className="sm:col-span-2">
              <input
                value={(value.algos ?? []).join(", ")}
                onChange={(e) =>
                  set({ algos: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })
                }
                className={inputCls}
              />
            </Field>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => { setDraft(null); onClose(); }}
                className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const inputCls =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Assistant({
  mode, categories, subtopics, algos, problems, onDone,
}: {
  mode: "dsa" | "algo";
  categories: string[];
  subtopics: string[];
  algos: string[];
  problems: Problem[];
  onDone: () => void;
}) {
  const [log, setLog] = useState<{ role: "you" | "ai"; text: string }[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = async (actions: SheetAction[]) => {
    for (const a of actions) {
      const match = problems.find((p) => p.title.toLowerCase() === a.title.toLowerCase());
      if (a.op === "delete" && match?.id) {
        await api.problems.delete(match.id);
        continue;
      }
      if (a.op === "update" && match?.id) {
        await api.problems.patch(match.id, {
          ...(a.newTitle ? { title: a.newTitle } : {}),
          ...(a.category ? { category: a.category } : {}),
          ...(a.subtopic ? { subtopic: a.subtopic } : {}),
          ...(a.difficulty ? { difficulty: a.difficulty } : {}),
          ...(a.platform ? { platform: a.platform } : {}),
          ...(a.practiceUrl ? { practice_url: a.practiceUrl } : {}),
          ...(a.articleUrl ? { article_url: a.articleUrl } : {}),
          ...(a.youtubeUrl ? { youtube_url: a.youtubeUrl } : {}),
          ...(a.algos ? { algos: a.algos } : {}),
        });
        continue;
      }
      if (a.op === "add" && !match) {
        await api.problems.create({
          category: a.category ?? categories[0] ?? "ARRAY",
          subtopic: a.subtopic ?? subtopics[0] ?? "General",
          title: a.title,
          difficulty: a.difficulty ?? "Medium",
          platform: a.platform ?? "LeetCode",
          practice_url: a.practiceUrl ?? "",
          article_url: a.articleUrl ?? "",
          youtube_url: a.youtubeUrl ?? "",
          algos: a.algos ?? [],
        });
      }
    }
    onDone();
  };

  const send = async () => {
    const message = input.trim();
    if (!message || busy) return;
    setInput("");
    setLog((l) => [...l, { role: "you", text: message }]);
    setBusy(true);
    try {
      const res = await api.chat.sheetAssist({
        message,
        mode,
        categories,
        subtopics,
        algos,
        titles: problems.map((p) => p.title),
      });
      await apply(res.actions);
      setLog((l) => [...l, { role: "ai", text: res.reply }]);
    } catch (err) {
      setLog((l) => [...l, { role: "ai", text: err instanceof Error ? err.message : "Something went wrong." }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 rounded-lg border border-accent/40 bg-card p-4">
      <p className="text-sm font-medium">
        {mode === "dsa" ? "DSA sheet assistant" : "Algo sheet assistant"}
      </p>
      <p className="text-xs text-muted-foreground">
        Try: “add Trapping Rain Water to ARRAY / Two Pointers, tag it Two Pointers”.
      </p>
      <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
        {log.map((m, i) => (
          <p key={i} className={cn("text-sm", m.role === "you" ? "text-foreground" : "text-[var(--accent-ink)]")}>
            <span className="mr-2 font-mono text-[10px] uppercase text-muted-foreground">{m.role}</span>
            {m.text}
          </p>
        ))}
        {busy && <p className="text-sm text-muted-foreground">Thinking…</p>}
      </div>
      <div className="mt-3 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
        />
        <button
          onClick={send}
          disabled={busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          <Send className="size-4" /> Send
        </button>
      </div>
    </div>
  );
}
