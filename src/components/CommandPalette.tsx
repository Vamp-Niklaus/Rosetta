import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BookOpen, Code2, FileText, FolderTree, Search, ExternalLink } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, getToken, type FileItemOut, type ProblemOut, type RosettaSection } from "@/lib/api";
import { cn } from "@/lib/utils";

const EMPTY_ROSETTA: RosettaSection[] = [];
const EMPTY_PROBLEMS: ProblemOut[] = [];
const EMPTY_ITEMS: FileItemOut[] = [];

interface SearchResult {
  id: string;
  group: "Rosetta Syntax" | "DSA Problems" | "Files & Links";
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
  const [q, setQ] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const hasToken = !!getToken();

  const { data: rosettaSections = EMPTY_ROSETTA } = useQuery({
    queryKey: ["rosetta-sections"],
    queryFn: () => api.rosetta.listSections(),
    staleTime: 1000 * 60 * 10,
  });

  const { data: problems = EMPTY_PROBLEMS } = useQuery({
    queryKey: ["problems"],
    queryFn: () => api.problems.list({ deleted: false }),
    staleTime: 1000 * 60 * 15,
    enabled: open && hasToken,
  });

  const { data: items = EMPTY_ITEMS } = useQuery({
    queryKey: ["items"],
    queryFn: () => api.items.list(),
    staleTime: 1000 * 60 * 15,
    enabled: open && hasToken,
  });

  useEffect(() => {
    if (open) {
      setQ("");
      setActiveIdx(0);
    }
  }, [open]);

  const results = useMemo<SearchResult[]>(() => {
    const query = q.trim().toLowerCase();
    const out: SearchResult[] = [];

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

    if (hasToken && query.length >= 1) {
      let pCount = 0;
      for (const p of problems) {
        if (pCount >= 18) break;
        const hay = `${p.title} ${p.category} ${p.subtopic} ${(p.algos || []).join(" ")}`.toLowerCase();
        if (hay.includes(query)) {
          pCount++;
          out.push({
            id: `prob-${p.id}`,
            group: "DSA Problems",
            title: p.title,
            subtitle: `${p.category} · ${p.subtopic}`,
            badge: p.difficulty,
            onSelect: () => {
              onOpenChange(false);
              localStorage.setItem("crate_cat_dsa", p.category);
              navigate("/dsa");
            },
          });
        }
      }

      let fCount = 0;
      for (const it of items) {
        if (fCount >= 10) break;
        const hay = `${it.title} ${it.url} ${(it.tags || []).join(" ")}`.toLowerCase();
        if (hay.includes(query)) {
          fCount++;
          out.push({
            id: `file-${it.id}`,
            group: "Files & Links",
            title: it.title,
            subtitle: it.url || it.type.toUpperCase(),
            badge: it.type,
            onSelect: () => {
              onOpenChange(false);
              navigate("/files");
            },
          });
        }
      }
    }

    return out.slice(0, 40);
  }, [q, rosettaSections, problems, items, hasToken, navigate, onOpenChange, onPickRosettaEntry]);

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
            placeholder="Search syntax, DSA problems, files & links…"
            className="flex-1 bg-transparent text-sm text-[var(--ink)] placeholder:text-[var(--muted-2)] outline-none"
          />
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
