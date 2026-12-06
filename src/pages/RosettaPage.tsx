import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowUpDown, Check, ChevronDown, ChevronRight, Copy, FileText,
  Folder, FolderOpen, Lightbulb, Pencil, Plus, Settings, Trash2, X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { AskDialog, ConfirmDialog } from "@/components/AskDialog";
import { api, getToken, type LangKey, type RosettaEntry, type RosettaSection } from "@/lib/api";
import { cn } from "@/lib/utils";

const DEFAULT_ORDER: LangKey[] = ["cpp", "java", "js", "python", "go"];
const EMPTY_SECTIONS: RosettaSection[] = [];
const DEFAULT_SETTINGS = { langOrder: DEFAULT_ORDER, hiddenLangs: [] as LangKey[] };
const LANG_LABELS: Record<LangKey, string> = {
  cpp: "C++",
  java: "Java",
  js: "JavaScript",
  python: "Python",
  go: "Go",
};

const FOLDER_TINTS = [
  "bg-[var(--sand)] text-[var(--ink)]",
  "bg-[var(--violet)] text-[var(--ink)]",
  "bg-[var(--green)] text-[var(--ink)]",
  "bg-[var(--orange)] text-[var(--ink)]",
  "bg-[var(--blue)] text-[var(--ink)]",
  "bg-[var(--mint)] text-[var(--ink)]",
  "bg-[var(--red)] text-[var(--ink)]",
];

function splitTitleAndTc(raw: string): { title: string; tc: string | null } {
  const m = raw.match(/^(.*?)\s*[—–-]\s*(O\([^)]+\).*)$/i);
  if (m) return { title: m[1].trim(), tc: m[2].trim() };
  return { title: raw, tc: null };
}

function loadPrefs(server: { langOrder: LangKey[]; hiddenLangs: LangKey[] }) {
  try {
    const raw = JSON.parse(localStorage.getItem("rosetta_prefs") || "null");
    if (raw && Array.isArray(raw.langOrder)) {
      return {
        langOrder: raw.langOrder as LangKey[],
        hiddenLangs: (raw.hiddenLangs || []) as LangKey[],
        codeWrap: Boolean(raw.codeWrap),
      };
    }
  } catch {}
  return { langOrder: server.langOrder, hiddenLangs: server.hiddenLangs, codeWrap: false };
}

export function RosettaPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSignedIn = !!getToken();

  const { data: sections = EMPTY_SECTIONS, isPending } = useQuery({
    queryKey: ["rosetta-sections"],
    queryFn: () => api.rosetta.listSections(),
    staleTime: 1000 * 60 * 10,
  });

  const { data: serverSettings = DEFAULT_SETTINGS } = useQuery({
    queryKey: ["rosetta-settings"],
    queryFn: () => api.rosetta.getSettings(),
    staleTime: 1000 * 60 * 10,
  });

  const prefs = useMemo(() => loadPrefs(serverSettings), [serverSettings]);
  const visibleLangs = useMemo(
    () => prefs.langOrder.filter((k) => !prefs.hiddenLangs.includes(k)),
    [prefs],
  );

  const [activeSlug, setActiveSlug] = useState<string>(() => searchParams.get("sec") || "");
  const [activeEntryId, setActiveEntryId] = useState<string>(() => searchParams.get("entry") || "");
  const [openMods, setOpenMods] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [addingSec, setAddingSec] = useState(false);
  const [renamingSec, setRenamingSec] = useState<RosettaSection | null>(null);
  const [deletingSec, setDeletingSec] = useState<RosettaSection | null>(null);
  const [addingEntry, setAddingEntry] = useState(false);

  // Sync URL query params
  useEffect(() => {
    const secParam = searchParams.get("sec");
    const entryParam = searchParams.get("entry");
    if (secParam) setActiveSlug(secParam);
    if (entryParam) setActiveEntryId(entryParam);
  }, [searchParams]);

  // Default to first section
  useEffect(() => {
    if (sections.length > 0 && (!activeSlug || !sections.some((s) => s.slug === activeSlug))) {
      const first = sections[0].slug;
      setActiveSlug(first);
      setOpenMods((m) => ({ ...m, [first]: true }));
    } else if (activeSlug) {
      setOpenMods((m) => (m[activeSlug] ? m : { ...m, [activeSlug]: true }));
    }
  }, [sections, activeSlug]);

  // Scroll to active entry when picked
  useEffect(() => {
    if (!activeEntryId) return;
    const el = document.getElementById(`entry-${activeEntryId}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeEntryId, activeSlug]);

  const activeSection = useMemo(
    () => sections.find((s) => s.slug === activeSlug) || sections[0] || null,
    [sections, activeSlug],
  );
  const activeIndex = sections.findIndex((s) => s.slug === activeSection?.slug);
  const totalEntries = useMemo(
    () => sections.reduce((acc, s) => acc + (s.entries?.length || 0), 0),
    [sections],
  );

  const reload = () => qc.invalidateQueries({ queryKey: ["rosetta-sections"] });

  const pickSection = (slug: string, entryId = "") => {
    setActiveSlug(slug);
    setActiveEntryId(entryId);
    setOpenMods((m) => ({ ...m, [slug]: true }));
    setSearchParams(entryId ? { sec: slug, entry: entryId } : { sec: slug }, { replace: true });
    setDrawerOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Sidebar header */}
      <div className="flex items-center justify-between border-b border-[var(--line)] px-3.5 py-3">
        <div className="flex items-center gap-2">
          <Folder className="size-4 text-[var(--ink)]" />
          <span className="text-[12.5px] font-extrabold uppercase tracking-wider text-[var(--ink)]">
            Syntax Book
          </span>
        </div>
        <span className="text-[11px] font-semibold text-[var(--muted-ink)] tabular-nums">
          {sections.length} topics · {totalEntries}
        </span>
      </div>

      {/* Collapsible color-coded folder tree */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-1">
        {sections.map((sec, idx) => {
          const isOpen = Boolean(openMods[sec.slug]);
          const isCurrSec = activeSection?.slug === sec.slug;
          const tint = FOLDER_TINTS[idx % FOLDER_TINTS.length];
          const num = String(idx + 1).padStart(2, "0");

          return (
            <div key={sec._id} className="select-none">
              <button
                onClick={() => {
                  setOpenMods((m) => ({ ...m, [sec.slug]: !isOpen }));
                  if (!isCurrSec) pickSection(sec.slug);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-bold transition-colors",
                  isCurrSec ? "bg-[var(--paper-2)] text-[var(--ink)]" : "text-[var(--ink-2)] hover:bg-[var(--paper-2)]/70",
                )}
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
                  {num}. {sec.title}
                </span>
                <span className="text-[11px] font-medium text-[var(--muted-ink)] tabular-nums">
                  {sec.entries.length}
                </span>
              </button>

              {/* Animated grid accordion */}
              <div
                className={cn(
                  "grid transition-[grid-template-rows] duration-200 ease-out",
                  isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
                )}
              >
                <div className="overflow-hidden">
                  <div className="tree-branch my-1 space-y-0.5 py-0.5">
                    {sec.entries.map((entry) => {
                      const { title } = splitTitleAndTc(entry.title);
                      const isCurrent = isCurrSec && activeEntryId === entry._id;
                      return (
                        <button
                          key={entry._id}
                          onClick={() => pickSection(sec.slug, entry._id)}
                          className={cn(
                            "tree-leaf flex w-full items-center gap-2 rounded-[7px] px-2 py-1 text-left text-[12px] transition-all",
                            isCurrent
                              ? "btn-pop bg-[var(--green)] font-bold text-[var(--ink)]"
                              : "font-medium text-[var(--muted-ink)] hover:bg-[var(--paper-2)] hover:text-[var(--ink)]",
                          )}
                        >
                          <FileText className="size-3 shrink-0 opacity-70" />
                          <span className="truncate">{title || "Untitled"}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {isSignedIn && (
          <button
            onClick={() => setAddingSec(true)}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-[var(--line-strong)] py-1.5 text-xs font-semibold text-[var(--muted-ink)] hover:border-[var(--ink)] hover:text-[var(--ink)]"
          >
            <Plus className="size-3.5" /> New Topic
          </button>
        )}
      </div>

      {/* Bottom dock (modeled after designed-to-scale Progress dock) */}
      <div className="border-t border-[var(--line)] bg-[var(--paper-2)] p-3">
        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[var(--muted-ink)]">
          <span>Active Languages</span>
          <Link to="/settings" className="inline-flex items-center gap-1 text-[var(--ink)] hover:underline">
            <ArrowUpDown className="size-3" /> Order
          </Link>
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          {visibleLangs.map((k) => (
            <span
              key={k}
              className="rounded-full border border-[var(--line-strong)] bg-[var(--elevated)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--ink-2)]"
            >
              {LANG_LABELS[k]}
            </span>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <AppShell
      fullBleed
      hasSidebar
      onToggleMobileDrawer={() => setDrawerOpen((d) => !d)}
      onPickRosettaEntry={(slug, entryId) => pickSection(slug, entryId)}
    >
      <div className="mx-auto flex w-full max-w-[1600px] flex-1 min-h-0">
        {/* Desktop Left Sidebar */}
        <aside className="hidden lg:block w-[296px] shrink-0 border-r border-[var(--line-strong)] bg-[var(--paper)] h-[calc(100vh-55px)] sticky top-[55px]">
          {sidebarContent}
        </aside>

        {/* Mobile Slide-Out Drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px]" onClick={() => setDrawerOpen(false)} />
            <div className="relative z-10 flex h-full w-[min(320px,88vw)] flex-col border-r-[1.5px] border-[var(--ink)] bg-[var(--paper)] shadow-2xl">
              <div className="flex items-center justify-between border-b border-[var(--line)] px-3.5 py-2.5">
                <span className="text-sm font-extrabold">Navigation</span>
                <button
                  onClick={() => setDrawerOpen(false)}
                  className="grid size-7 place-items-center rounded-[7px] border border-[var(--line-strong)] bg-[var(--elevated)]"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 border-b border-[var(--line)] p-2.5">
                {[
                  { to: "/", label: "Rosetta" },
                  { to: "/dsa", label: "DSA Sheet" },
                  { to: "/algo", label: "Algo Sheet" },
                  { to: "/files", label: "Files & Links" },
                  { to: "/vault", label: "Vault" },
                  { to: "/journal", label: "Journal" },
                ].map((n) => (
                  <Link
                    key={n.to}
                    to={n.to}
                    onClick={() => setDrawerOpen(false)}
                    className="rounded-[7px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2.5 py-1.5 text-center text-xs font-semibold"
                  >
                    {n.label}
                  </Link>
                ))}
              </div>
              <div className="flex-1 min-h-0 overflow-hidden">{sidebarContent}</div>
            </div>
          </div>
        )}

        {/* Center Sheet Workspace */}
        <main className="flex-1 min-w-0 p-3 sm:p-5 lg:p-6">
          {isPending ? (
            <div className="paper-card p-10 text-center text-xs text-[var(--muted-ink)]">
              Loading syntax reference…
            </div>
          ) : !activeSection ? (
            <div className="paper-card p-10 text-center text-xs text-[var(--muted-ink)]">
              No sections found.
            </div>
          ) : (
            <div className="paper-card paper-grid p-4 sm:p-6 lg:p-7">
              {/* Sheet Header (Breadcrumb + H1 + Pill Badges) */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted-ink)]">
                    {String(activeIndex + 1).padStart(2, "0")}. Syntax Reference · Topic {activeIndex + 1} of {sections.length}
                  </div>
                  <h1 className="mt-1 text-2xl sm:text-[28px] font-extrabold tracking-tight text-[var(--ink)] leading-tight">
                    {activeSection.title}
                  </h1>
                  <p className="mt-1 text-xs text-[var(--muted-ink)]">
                    Side-by-side minimal syntax, arguments, and time complexity across {visibleLangs.map((k) => LANG_LABELS[k]).join(", ")}.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-[var(--ink)]/30 bg-[var(--sand)] px-2.5 py-1 text-[11px] font-bold text-[var(--ink)] tabular-nums">
                    {activeSection.entries.length} cards
                  </span>
                  <span className="rounded-full border border-[var(--ink)]/30 bg-[var(--mint)] px-2.5 py-1 text-[11px] font-bold text-[var(--ink)] tabular-nums">
                    {visibleLangs.length} langs
                  </span>
                  <Link
                    to="/settings"
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--elevated)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:border-[var(--ink)]"
                  >
                    <Settings className="size-3" /> Reorder Langs
                  </Link>
                </div>
              </div>

              {/* Admin controls bar */}
              {isSignedIn && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setAddingEntry(true)}
                    className="btn-pop inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--green)] px-3 py-1.5 text-xs font-bold text-[var(--ink)]"
                  >
                    <Plus className="size-3.5" /> Add Entry
                  </button>
                  <button
                    onClick={() => setRenamingSec(activeSection)}
                    className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-1.5 text-xs font-semibold hover:border-[var(--ink)]"
                  >
                    <Pencil className="size-3" /> Rename Topic
                  </button>
                  <button
                    onClick={() => setDeletingSec(activeSection)}
                    className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--rust)] hover:border-[var(--rust)]"
                  >
                    <Trash2 className="size-3" /> Delete Topic
                  </button>
                </div>
              )}

              {/* Inline New Entry Card */}
              {addingEntry && (
                <div className="mt-5">
                  <RosettaEntryCard
                    entry={{
                      _id: "",
                      section: activeSection.slug,
                      title: "",
                      note: "",
                      code: { cpp: "", java: "", js: "", python: "", go: "" },
                      order: 0,
                    }}
                    langOrder={prefs.langOrder}
                    visibleLangs={visibleLangs}
                    codeWrap={prefs.codeWrap}
                    isSignedIn={isSignedIn}
                    initialEditing
                    onCancelNew={() => setAddingEntry(false)}
                    onSaved={() => {
                      setAddingEntry(false);
                      reload();
                    }}
                  />
                </div>
              )}

              {/* Entries List */}
              <div className="mt-5 space-y-4">
                {activeSection.entries.length === 0 ? (
                  <div className="rounded-[12px] border border-dashed border-[var(--line-strong)] bg-[var(--elevated)] p-8 text-center text-xs text-[var(--muted-ink)]">
                    No entries in this topic yet.
                  </div>
                ) : (
                  activeSection.entries.map((entry) => (
                    <RosettaEntryCard
                      key={entry._id}
                      entry={entry}
                      highlighted={activeEntryId === entry._id}
                      langOrder={prefs.langOrder}
                      visibleLangs={visibleLangs}
                      codeWrap={prefs.codeWrap}
                      isSignedIn={isSignedIn}
                      onSaved={reload}
                    />
                  ))
                )}
              </div>

              {/* Bottom Stepper Navigation (Prev / Next Topic) */}
              <div className="mt-8 flex items-center justify-between border-t border-[var(--line)] pt-4">
                <button
                  disabled={activeIndex <= 0}
                  onClick={() => activeIndex > 0 && pickSection(sections[activeIndex - 1].slug)}
                  className="rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40 hover:border-[var(--ink)]"
                >
                  ← Prev: {activeIndex > 0 ? sections[activeIndex - 1].title : "Start"}
                </button>
                <button
                  disabled={activeIndex < 0 || activeIndex >= sections.length - 1}
                  onClick={() => activeIndex < sections.length - 1 && pickSection(sections[activeIndex + 1].slug)}
                  className="btn-pop rounded-[8px] bg-[var(--green)] px-3.5 py-1.5 text-xs font-bold text-[var(--ink)] disabled:opacity-40"
                >
                  Next: {activeIndex < sections.length - 1 ? sections[activeIndex + 1].title : "End"} →
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Section Dialogs */}
      <AskDialog
        open={addingSec}
        title="New Rosetta Topic"
        fields={[{ name: "title", label: "Topic Title", placeholder: "e.g. Trees & Tries" }]}
        onCancel={() => setAddingSec(false)}
        onSubmit={async (v) => {
          if (!v.title?.trim()) return;
          setAddingSec(false);
          try {
            const created = await api.rosetta.createSection(v.title.trim());
            await reload();
            pickSection(created.slug);
            toast.success("Topic created");
          } catch (e: any) {
            toast.error(e.message || "Failed to create topic");
          }
        }}
      />

      <AskDialog
        open={!!renamingSec}
        title="Rename Topic"
        confirmLabel="Save"
        fields={[{ name: "title", label: "Topic Title", value: renamingSec?.title || "" }]}
        onCancel={() => setRenamingSec(null)}
        onSubmit={async (v) => {
          if (!renamingSec || !v.title?.trim()) return;
          const target = renamingSec;
          setRenamingSec(null);
          try {
            await api.rosetta.renameSection(target._id, v.title.trim());
            await reload();
            toast.success("Topic renamed");
          } catch (e: any) {
            toast.error(e.message || "Rename failed");
          }
        }}
      />

      <ConfirmDialog
        open={!!deletingSec}
        title={`Delete "${deletingSec?.title}"?`}
        description="This deletes the topic and all its syntax cards."
        onCancel={() => setDeletingSec(null)}
        onConfirm={async () => {
          if (!deletingSec) return;
          const target = deletingSec;
          setDeletingSec(null);
          try {
            await api.rosetta.deleteSection(target._id);
            await reload();
            toast.success("Topic deleted");
          } catch (e: any) {
            toast.error(e.message || "Delete failed");
          }
        }}
      />
    </AppShell>
  );
}

function AutoTextarea({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.style.height = "auto";
    ref.current.style.height = ref.current.scrollHeight + "px";
  }, [value]);

  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={1}
      spellCheck={false}
      className={cn("w-full resize-none overflow-hidden bg-transparent outline-none", className)}
    />
  );
}

function RosettaEntryCard({
  entry,
  highlighted = false,
  langOrder,
  visibleLangs,
  codeWrap,
  isSignedIn,
  initialEditing = false,
  onCancelNew,
  onSaved,
}: {
  entry: RosettaEntry;
  highlighted?: boolean;
  langOrder: LangKey[];
  visibleLangs: LangKey[];
  codeWrap: boolean;
  isSignedIn: boolean;
  initialEditing?: boolean;
  onCancelNew?: () => void;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(initialEditing);
  const [title, setTitle] = useState(entry.title);
  const [note, setNote] = useState(entry.note);
  const [code, setCode] = useState<Record<LangKey, string>>(entry.code);
  const [activeLangs, setActiveLangs] = useState<LangKey[]>(() =>
    langOrder.filter((k) => Boolean(entry.code?.[k])),
  );
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setTitle(entry.title);
      setNote(entry.note);
      setCode(entry.code);
      setActiveLangs(langOrder.filter((k) => Boolean(entry.code?.[k])));
    }
  }, [entry, editing, langOrder]);

  const parsed = splitTitleAndTc(entry.title || "Untitled");
  const displayLangs = editing ? activeLangs : visibleLangs.filter((k) => Boolean(entry.code?.[k]));
  const missingLangs = langOrder.filter((k) => !activeLangs.includes(k));

  const copySnippet = (k: LangKey, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(k);
    setTimeout(() => setCopiedKey(null), 1400);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const cleanedCode = Object.fromEntries(
        langOrder.map((k) => [k, activeLangs.includes(k) ? code[k] || "" : ""]),
      );
      if (entry._id) {
        await api.rosetta.updateEntry(entry._id, {
          title: title.trim() || "Untitled",
          note,
          code: cleanedCode,
        });
      } else {
        await api.rosetta.createEntry({
          section: entry.section,
          title: title.trim() || "Untitled",
          note,
          code: cleanedCode,
        });
      }
      toast.success("Saved");
      setEditing(false);
      onSaved();
    } catch (e: any) {
      toast.error(e.message || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!entry._id) return onCancelNew?.();
    if (!confirm(`Delete "${entry.title}"?`)) return;
    try {
      await api.rosetta.deleteEntry(entry._id);
      toast.success("Entry deleted");
      onSaved();
    } catch (e: any) {
      toast.error(e.message || "Delete failed");
    }
  };

  return (
    <article
      id={entry._id ? `entry-${entry._id}` : undefined}
      className={cn(
        "rounded-[12px] border bg-[var(--elevated)] p-4 transition-all",
        editing
          ? "border-[1.5px] border-[var(--ink)] shadow-[var(--pop-shadow)]"
          : highlighted
            ? "border-[1.5px] border-[var(--ink)] ring-2 ring-[var(--green-2)]"
            : "border-[var(--line-strong)]",
      )}
    >
      {/* Header row */}
      <div className="flex items-start gap-2.5">
        {editing ? (
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Entry title (e.g. push — O(1))…"
            className="flex-1 rounded-[6px] bg-[var(--code-bg)] px-2.5 py-1 text-[14.5px] font-bold text-[var(--ink)] outline-none border border-[var(--line-strong)] focus:border-[var(--ink)]"
          />
        ) : (
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <h3 className="text-[14.5px] font-extrabold text-[var(--ink)]">{parsed.title}</h3>
            {parsed.tc && (
              <span className="rounded-full border border-[var(--ink)]/25 bg-[var(--violet)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--ink)] tabular-nums">
                {parsed.tc}
              </span>
            )}
          </div>
        )}

        {isSignedIn && !editing && (
          <button
            onClick={() => {
              setActiveLangs(langOrder.filter((k) => Boolean(entry.code?.[k])));
              setEditing(true);
            }}
            className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--line-strong)] bg-[var(--sheet)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:border-[var(--ink)]"
          >
            <Pencil className="size-3" /> Edit
          </button>
        )}
      </div>

      {/* Note Callout (Good to Know style) */}
      {(editing || entry.note) && (
        <div className="mt-2.5 flex items-start gap-2 rounded-[9px] border border-[var(--line)] bg-[var(--green-tile)] px-3 py-2 text-[12px] leading-relaxed text-[var(--ink-2)]">
          <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-[var(--ink)]" />
          {editing ? (
            <AutoTextarea
              value={note}
              onChange={setNote}
              placeholder="Syntax, arguments, time complexity & gotchas…"
              className="text-[12px] leading-relaxed text-[var(--ink)]"
            />
          ) : (
            <span className="whitespace-pre-wrap">{entry.note}</span>
          )}
        </div>
      )}

      {/* Language Panels */}
      {displayLangs.length > 0 ? (
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {displayLangs.map((lang) => (
            <div
              key={lang}
              className="min-w-0 rounded-[9px] border border-[var(--line-strong)] bg-[var(--code-bg)] overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-1.5">
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--muted-ink)]">
                  {LANG_LABELS[lang]}
                </span>
                {editing ? (
                  <button
                    onClick={() => setActiveLangs((prev) => prev.filter((k) => k !== lang))}
                    className="rounded px-1.5 py-0.5 text-[10px] font-bold text-[var(--muted-ink)] hover:bg-[var(--red)] hover:text-[var(--rust)]"
                    title="Remove language snippet"
                  >
                    ✕
                  </button>
                ) : (
                  <button
                    onClick={() => copySnippet(lang, entry.code[lang])}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--muted-ink)] hover:bg-[var(--paper)] hover:text-[var(--ink)]"
                    title="Copy snippet"
                  >
                    {copiedKey === lang ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
                    {copiedKey === lang ? "Copied" : "Copy"}
                  </button>
                )}
              </div>
              <div className="p-3 overflow-x-auto">
                {editing ? (
                  <AutoTextarea
                    value={code[lang] || ""}
                    onChange={(v) => setCode((c) => ({ ...c, [lang]: v }))}
                    placeholder={`${LANG_LABELS[lang]} snippet…`}
                    className={cn(
                      "font-mono text-[12.5px] leading-[1.55] text-[var(--ink)]",
                      codeWrap ? "whitespace-pre-wrap break-words" : "whitespace-pre",
                    )}
                  />
                ) : (
                  <pre
                    className={cn(
                      "m-0 font-mono text-[12.5px] leading-[1.55] text-[var(--ink)]",
                      codeWrap ? "whitespace-pre-wrap break-words" : "whitespace-pre",
                    )}
                  >
                    {entry.code[lang]}
                  </pre>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs text-[var(--muted-ink)]">
          {editing ? "Add a language snippet below." : "No visible snippets for selected languages."}
        </p>
      )}

      {/* Edit Mode Footer */}
      {editing && (
        <div className="mt-3 space-y-2.5 border-t border-[var(--line)] pt-3">
          {missingLangs.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase text-[var(--muted-ink)]">Add lang:</span>
              {missingLangs.map((k) => (
                <button
                  key={k}
                  onClick={() => setActiveLangs((prev) => [...prev, k])}
                  className="rounded-full border border-[var(--line-strong)] bg-[var(--sheet)] px-2.5 py-0.5 text-[11px] font-semibold hover:border-[var(--ink)]"
                >
                  + {LANG_LABELS[k]}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleSave}
              disabled={saving}
              className="btn-pop rounded-[8px] bg-[var(--green)] px-3.5 py-1.5 text-xs font-bold text-[var(--ink)] disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              onClick={() => {
                if (!entry._id) onCancelNew?.();
                else setEditing(false);
              }}
              className="rounded-[8px] border border-[var(--line-strong)] bg-[var(--sheet)] px-3 py-1.5 text-xs font-semibold"
            >
              Cancel
            </button>
            <span className="flex-1" />
            {entry._id && (
              <button
                onClick={handleDelete}
                className="rounded-[8px] px-2.5 py-1.5 text-xs font-semibold text-[var(--rust)] hover:bg-[var(--red)]/40"
              >
                Delete
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
