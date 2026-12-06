import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Flame, Loader2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { CodeEditor } from "@/components/CodeEditor";
import { api, getToken } from "@/lib/api";
import type { JournalEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

const KEY = ["journal"];
const EMPTY_ENTRIES: JournalEntry[] = [];
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function JournalPage() {
  if (!getToken()) {
    return (
      <AppShell requireAuth>
        <div />
      </AppShell>
    );
  }
  return <JournalContent />;
}

function JournalContent() {
  const qc = useQueryClient();

  const { data: rawEntries = EMPTY_ENTRIES } = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const list = await api.journal.list();
      return list.map((e) => ({
        date: e.date,
        content: e.content,
        problemsSolved: e.problems_solved,
        mood: e.mood,
        hours: e.hours,
        updatedAt: new Date(e.updated_at).getTime(),
      }));
    },
    staleTime: Infinity,
  });

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: KEY }), [qc]);

  const today = iso(new Date());
  const [selected, setSelected] = useState(today);
  const [cursor, setCursor] = useState(() => new Date());
  const [saveStatus, setSaveStatus] = useState<"idle" | "waiting" | "saving" | "saved">("idle");

  const byDate = useMemo(() => new Map(rawEntries.map((e) => [e.date, e])), [rawEntries]);

  const [currentEntry, setCurrentEntry] = useState<JournalEntry>(() => ({
    date: selected,
    content: "",
    problemsSolved: 0,
    mood: 3,
    hours: 0,
    updatedAt: 0,
  }));

  const entryRef = useRef(currentEntry);
  entryRef.current = currentEntry;
  const isDirtyRef = useRef(false);
  const saveTimerRef = useRef<any>(null);

  const serverEntry = byDate.get(selected);
  const serverUpdatedAt = serverEntry?.updatedAt ?? 0;

  useEffect(() => {
    const draftStr = localStorage.getItem(`journal_draft_${selected}`);
    if (draftStr) {
      try {
        setCurrentEntry(JSON.parse(draftStr));
        return;
      } catch {}
    }
    if (isDirtyRef.current && entryRef.current.date === selected) return;
    setCurrentEntry(
      serverEntry ?? {
        date: selected,
        content: "",
        problemsSolved: 0,
        mood: 3,
        hours: 0,
        updatedAt: 0,
      },
    );
    isDirtyRef.current = false;
    setSaveStatus("idle");
  }, [selected, serverUpdatedAt, serverEntry]);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const target = entryRef.current;
    if (!target || !target.date) return;
    setSaveStatus("saving");
    try {
      await api.journal.upsert(target.date, {
        content: target.content,
        problems_solved: target.problemsSolved,
        mood: target.mood,
        hours: target.hours,
      });
      isDirtyRef.current = false;
      localStorage.removeItem(`journal_draft_${target.date}`);
      setSaveStatus("saved");
      refresh();
      setTimeout(() => setSaveStatus("idle"), 2500);
    } catch {
      setSaveStatus("idle");
    }
  }, [refresh]);

  const updateEntry = (updated: JournalEntry) => {
    setCurrentEntry(updated);
    isDirtyRef.current = true;
    setSaveStatus("waiting");
    localStorage.setItem(`journal_draft_${updated.date}`, JSON.stringify(updated));
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => flushSave(), 2500);
  };

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (isDirtyRef.current && entryRef.current?.date && getToken()) {
        const t = entryRef.current;
        api.journal
          .upsert(t.date, {
            content: t.content,
            problems_solved: t.problemsSolved,
            mood: t.mood,
            hours: t.hours,
          })
          .catch(() => {});
      }
    };
  }, []);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array<null>(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  let streak = 0;
  const d = new Date();
  while (byDate.has(iso(d))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }

  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Daily Journal</h1>
          <p className="text-xs text-[var(--muted-ink)] tabular-nums">{rawEntries.length} entries logged.</p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--orange)] px-3.5 py-1.5 text-xs font-bold shadow-[var(--pop-shadow)] tabular-nums">
          <Flame className="size-4" />
          <span>{streak}-day streak</span>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[340px_1fr]">
        <section className="paper-card p-4 h-fit">
          <div className="flex items-center justify-between">
            <button
              onClick={() => setCursor(new Date(year, month - 1, 1))}
              className="rounded-[7px] border border-[var(--line-strong)] bg-[var(--elevated)] p-1.5 hover:border-[var(--ink)]"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-xs font-extrabold uppercase tracking-wider">
              {MONTHS[month]} {year}
            </span>
            <button
              onClick={() => setCursor(new Date(year, month + 1, 1))}
              className="rounded-[7px] border border-[var(--line-strong)] bg-[var(--elevated)] p-1.5 hover:border-[var(--ink)]"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[10.5px] font-bold text-[var(--muted-ink)]">
            {["S", "M", "T", "W", "T", "F", "S"].map((dayLbl, i) => (
              <span key={i}>{dayLbl}</span>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {cells.map((day, i) => {
              if (day === null) return <span key={i} />;
              const date = iso(new Date(year, month, day));
              const has = byDate.has(date);
              return (
                <button
                  key={i}
                  onClick={() => {
                    if (isDirtyRef.current) flushSave();
                    setSelected(date);
                  }}
                  className={cn(
                    "relative aspect-square rounded-[8px] text-xs font-semibold transition-all tabular-nums",
                    selected === date
                      ? "btn-pop bg-[var(--green)] font-extrabold"
                      : "hover:bg-[var(--paper-2)]",
                    date === today && selected !== date && "ring-1 ring-[var(--ink)]",
                  )}
                >
                  {day}
                  {has && (
                    <span
                      className={cn(
                        "absolute bottom-1 left-1/2 size-1.5 -translate-x-1/2 rounded-full",
                        selected === date ? "bg-[var(--ink)]" : "bg-emerald-600 dark:bg-emerald-400",
                      )}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <button
            onClick={() => {
              setCursor(new Date());
              setSelected(today);
            }}
            className="mt-4 w-full rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] py-1.5 text-xs font-semibold hover:border-[var(--ink)]"
          >
            Jump to today
          </button>
        </section>

        <section className="paper-card paper-grid p-4 sm:p-5">
          <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
            <h2 className="text-sm font-extrabold">{selected}</h2>
            {saveStatus === "waiting" && <span className="text-[11px] italic text-[var(--muted-ink)]">Auto-saving…</span>}
            {saveStatus === "saving" && (
              <span className="flex items-center gap-1 text-[11px] font-bold">
                <Loader2 className="size-3 animate-spin" /> Saving…
              </span>
            )}
            {saveStatus === "saved" && (
              <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                <Check className="size-3" /> Saved
              </span>
            )}
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field
              label="Problems solved"
              value={currentEntry.problemsSolved}
              onChange={(v) => updateEntry({ ...currentEntry, problemsSolved: v })}
            />
            <Field
              label="Hours coded"
              value={currentEntry.hours}
              step={0.5}
              onChange={(v) => updateEntry({ ...currentEntry, hours: v })}
            />
            <Field
              label="Focus (1-5)"
              value={currentEntry.mood}
              max={5}
              onChange={(v) => updateEntry({ ...currentEntry, mood: v })}
            />
          </div>

          <div className="mt-3">
            <CodeEditor
              mode="prose"
              value={currentEntry.content}
              onChange={(val) => updateEntry({ ...currentEntry, content: val })}
              minHeight="340px"
              placeholder="Write your daily coding reflection, thoughts, or notes..."
              className="w-full rounded-[10px] border border-[var(--line-strong)]"
            />
          </div>

          <div className="mt-3 flex justify-end">
            <button onClick={() => flushSave()} className="btn-pop rounded-[9px] bg-[var(--green)] px-4 py-2 text-xs font-bold">
              Save entry
            </button>
          </div>
        </section>
      </div>
    </AppShell>
  );
}

function Field({
  label, value, onChange, max, step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  max?: number;
  step?: number;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted-ink)]">{label}</span>
      <input
        type="number"
        min={0}
        max={max}
        step={step ?? 1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-1.5 text-xs outline-none focus:border-[var(--ink)] tabular-nums"
      />
    </label>
  );
}
