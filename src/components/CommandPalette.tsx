import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { BookOpen, Calendar, Code2, FileText, KeyRound, Search, ExternalLink } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  api,
  getToken,
  type FileItemOut,
  type JournalEntryOut,
  type ProblemOut,
  type RosettaSection,
  type VaultRowOut,
} from "@/lib/api";
import { cn } from "@/lib/utils";

const EMPTY_ROSETTA: RosettaSection[] = [];
const EMPTY_PROBLEMS: ProblemOut[] = [];
const EMPTY_ITEMS: FileItemOut[] = [];
const EMPTY_VAULT: VaultRowOut[] = [];
const EMPTY_JOURNAL: JournalEntryOut[] = [];

type TabScope = "rosetta" | "dsa" | "algo" | "files" | "vault" | "journal";

function getTabScope(pathname: string): TabScope {
  if (pathname.startsWith("/dsa")) return "dsa";
  if (pathname.startsWith("/algo")) return "algo";
  if (pathname.startsWith("/files")) return "files";
  if (pathname.startsWith("/vault")) return "vault";
  if (pathname.startsWith("/journal")) return "journal";
  return "rosetta";
}

const TAB_LABELS: Record<TabScope, string> = {
  rosetta: "Rosetta",
  dsa: "DSA Sheet",
  algo: "Algo Sheet",
  files: "Files & Links",
  vault: "Vault",
  journal: "Journal",
};

interface SearchResult {
  id: string;
  group: "Rosetta Syntax" | "DSA Problems" | "Files & Links" | "Vault" | "Journal";
  title: string;
  subtitle: string;
  badge?: string;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  onPickRosettaEntry,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onPickRosettaEntry?: (sectionSlug: string, entryId: string) => void;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const currentTab = getTabScope(pathname);
  const [scope, setScope] = useState<"tab" | "all">("tab");
  const [q, setQ] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const hasToken = !!getToken();

  const { data: rosettaSections = EMPTY_ROSETTA } = useQuery({
    queryKey: ["rosetta-sections"],
    queryFn: () => api.rosetta.listSections(),
    staleTime: 1000 * 60 * 10,
    enabled: open && (scope === "all" || currentTab === "rosetta"),
  });

  const cachedBootstrap = qc.getQueryData<{ problems?: ProblemOut[] }>(["sheet-bootstrap"]);
  const { data: fetchedProblems = EMPTY_PROBLEMS } = useQuery({
    queryKey: ["problems"],
    queryFn: () => api.problems.list({ deleted: false }),
    staleTime: 1000 * 60 * 15,
    enabled:
      open &&
      hasToken &&
      !cachedBootstrap?.problems?.length &&
      (scope === "all" || currentTab === "dsa" || currentTab === "algo"),
  });
  const problems = cachedBootstrap?.problems?.length ? cachedBootstrap.problems : fetchedProblems;

  const { data: items = EMPTY_ITEMS } = useQuery({
    queryKey: ["items"],
    queryFn: () => api.items.list(),
    staleTime: 1000 * 60 * 15,
    enabled: open && hasToken && (scope === "all" || currentTab === "files"),
  });

  const { data: vaultRows = EMPTY_VAULT } = useQuery({
    queryKey: ["vault"],
    queryFn: () => api.vault.list(),
    staleTime: 1000 * 60 * 15,
    enabled: open && hasToken && (scope === "all" || currentTab === "vault"),
  });

  const { data: journalEntries = EMPTY_JOURNAL } = useQuery({
    queryKey: ["journal"],
    queryFn: () => api.journal.list(),
    staleTime: 1000 * 60 * 15,
    enabled: open && hasToken && (scope === "all" || currentTab === "journal"),
  });

  useEffect(() => {
    if (open) {
      setQ("");
      setActiveIdx(0);
      setScope("tab");
    }
  }, [open]);

  const results = useMemo<SearchResult[]>(() => {
    const query = q.trim().toLowerCase();
    const out: SearchResult[] = [];
    const want = (t: TabScope) => scope === "all" || currentTab === t;

    if (want("rosetta")) {
      for (const sec of rosettaSections) {
        for (const entry of sec.entries || []) {
          const hay = `${sec.title} ${entry.title} ${entry.note} ${Object.values(entry.code || {}).join(" ")}`.toLowerCase();
          if (!query || hay.includes(query)) {
            out.push({
              id: `ros-${entry._id}`,
              group: "Rosetta Syntax",
              title: entry.title || "Untitled",
              subtitle: sec.title,
              badge: "Syntax",
              onSelect: () => {
                onOpenChange(false);
                if (onPickRosettaEntry) {
                  onPickRosettaEntry(sec.slug, entry._id);
                } else {
                  navigate(`/?sec=${encodeURIComponent(sec.slug)}&entry=${encodeURIComponent(entry._id)}`);
                }
              },
            });
          }
        }
      }
    }

    if (hasToken && (want("dsa") || want("algo"))) {
      let pCount = 0;
      const limit = scope === "tab" ? 35 : 18;
      for (const p of problems) {
        if (pCount >= limit) break;
        const hay = `${p.title} ${p.category} ${p.subtopic} ${(p.algos || []).join(" ")}`.toLowerCase();
        if (!query || hay.includes(query)) {
          pCount++;
          out.push({
            id: `prob-${p.id}`,
            group: "DSA Problems",
            title: p.title,
            subtitle: `${p.category} · ${p.subtopic}`,
            badge: p.difficulty,
            onSelect: () => {
              onOpenChange(false);
              const targetMode = currentTab === "algo" ? "algo" : "dsa";
              localStorage.setItem(`crate_cat_${targetMode}`, p.category);
              navigate(targetMode === "algo" ? "/algo" : "/dsa");
            },
          });
        }
      }
    }

    if (hasToken && want("files")) {
      let fCount = 0;
      const limit = scope === "tab" ? 30 : 12;
      for (const it of items) {
        if (fCount >= limit) break;
        const hay = `${it.title} ${it.url} ${it.content || ""} ${(it.tags || []).join(" ")}`.toLowerCase();
        if (!query || hay.includes(query)) {
          fCount++;
          out.push({
            id: `file-${it.id}`,
            group: "Files & Links",
            title: it.title,
            subtitle: it.url || it.type.toUpperCase(),
            badge: it.type,
            onSelect: () => {
              onOpenChange(false);
              navigate(it.folder_id ? `/files?folder=${encodeURIComponent(it.folder_id)}` : "/files");
            },
          });
        }
      }
    }

    if (hasToken && want("vault")) {
      let vCount = 0;
      for (const r of vaultRows) {
        if (vCount >= 25) break;
        const hay = `${r.title} ${r.remark} ${r.identity}`.toLowerCase();
        if (!query || hay.includes(query)) {
          vCount++;
          out.push({
            id: `vault-${r.id}`,
            group: "Vault",
            title: r.title || "Untitled entry",
            subtitle: r.identity || r.remark || "Encrypted credential",
            badge: "Vault",
            onSelect: () => {
              onOpenChange(false);
              navigate("/vault");
            },
          });
        }
      }
    }

    if (hasToken && want("journal")) {
      let jCount = 0;
      for (const e of journalEntries) {
        if (jCount >= 25) break;
        const hay = `${e.date} ${e.content || ""}`.toLowerCase();
        if (!query || hay.includes(query)) {
          jCount++;
          out.push({
            id: `journal-${e.id || e.date}`,
            group: "Journal",
            title: e.date,
            subtitle: (e.content || "").slice(0, 80) || "Empty entry",
            badge: "Diary",
            onSelect: () => {
              onOpenChange(false);
              navigate("/journal");
            },
          });
        }
      }
    }

    return out.slice(0, 45);
  }, [q, scope, currentTab, rosettaSections, problems, items, vaultRows, journalEntries, hasToken, navigate, onOpenChange, onPickRosettaEntry]);

  useEffect(() => {
    setActiveIdx(0);
  }, [results.length, q]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && results[activeIdx]) {
      e.preventDefault();
      results[activeIdx].onSelect();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl p-0 gap-0 overflow-hidden bg-[var(--sheet)] border-[1.5px] border-[var(--ink)] shadow-[var(--pop-shadow)] rounded-[14px] [&>button:last-child]:hidden">
        <DialogHeader className="sr-only">
          <DialogTitle>Search Rosetta</DialogTitle>
        </DialogHeader>
        <div className="flex items-center gap-2.5 border-b border-[var(--line-strong)] bg-[var(--elevated)] px-4 py-3">
          <Search className="size-4 text-[var(--muted-ink)] shrink-0" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={scope === "tab" ? `Search in ${TAB_LABELS[currentTab]}…` : "Search everywhere…"}
            className="flex-1 bg-transparent text-sm text-[var(--ink)] placeholder:text-[var(--muted-2)] outline-none"
          />
          <div className="inline-flex rounded-[7px] border border-[var(--line-strong)] bg-[var(--paper)] p-0.5 text-[10px] font-bold shrink-0">
            <button
              type="button"
              onClick={() => setScope("tab")}
              className={cn(
                "rounded-[5px] px-2 py-0.5 transition-colors",
                scope === "tab" ? "bg-[var(--green)] text-[var(--ink)]" : "text-[var(--muted-ink)] hover:text-[var(--ink)]",
              )}
            >
              {TAB_LABELS[currentTab]}
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={cn(
                "rounded-[5px] px-2 py-0.5 transition-colors",
                scope === "all" ? "bg-[var(--green)] text-[var(--ink)]" : "text-[var(--muted-ink)] hover:text-[var(--ink)]",
              )}
            >
              All
            </button>
          </div>
          <kbd className="rounded border border-[var(--line-strong)] bg-[var(--paper)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--muted-ink)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--muted-ink)]">
              No matching entries found.
            </div>
          ) : (
            results.map((r, idx) => (
              <button
                key={r.id}
                onClick={r.onSelect}
                onMouseEnter={() => setActiveIdx(idx)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-[9px] px-3 py-2 text-left transition-colors",
                  idx === activeIdx
                    ? "bg-[var(--green)] border border-[var(--ink)] shadow-[1px_1.5px_0_var(--drop)]"
                    : "border border-transparent hover:bg-[var(--paper-2)]",
                )}
              >
                <span className="shrink-0 text-[var(--ink-2)]">
                  {r.group === "Rosetta Syntax" ? (
                    <BookOpen className="size-4" />
                  ) : r.group === "DSA Problems" ? (
                    <Code2 className="size-4" />
                  ) : r.group === "Vault" ? (
                    <KeyRound className="size-4" />
                  ) : r.group === "Journal" ? (
                    <Calendar className="size-4" />
                  ) : r.badge === "link" ? (
                    <ExternalLink className="size-4" />
                  ) : (
                    <FileText className="size-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-[var(--ink)]">{r.title}</div>
                  <div className="truncate text-[11px] text-[var(--muted-ink)]">
                    {r.group} · {r.subtitle}
                  </div>
                </div>
                {r.badge && (
                  <span className="shrink-0 rounded-full border border-[var(--line-strong)] bg-[var(--elevated)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--ink-2)]">
                    {r.badge}
                  </span>
                )}
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--line-strong)] bg-[var(--paper-2)] px-4 py-2 text-[11px] text-[var(--muted-ink)]">
          <span>↑ ↓ navigate · ↵ open · esc close</span>
          <span className="tabular-nums">{results.length} results</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
