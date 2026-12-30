import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Cake, Check, ChevronLeft, ChevronRight, Flame, Landmark, Loader2, Mic, Sparkles, Square } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { CodeEditor } from "@/components/CodeEditor";
import { api, getToken, type AnnualEventOut } from "@/lib/api";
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

  const { data: annualEvents = [] } = useQuery<AnnualEventOut[]>({
    queryKey: ["annual-events"],
    queryFn: () => api.events.list(),
    staleTime: 1000 * 60 * 10,
  });

  const eventsByMonthDay = useMemo(() => {
    const map = new Map<string, AnnualEventOut[]>();
    for (const ev of annualEvents) {
      const k = `${ev.month}-${ev.day}`;
      const list = map.get(k) ?? [];
      list.push(ev);
      map.set(k, list);
    }
    return map;
  }, [annualEvents]);

  const upcomingEvents = useMemo(() => {
    const out: { event: AnnualEventOut; offset: number; label: string }[] = [];
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    for (let offset = 0; offset <= 7; offset++) {
      const dt = new Date(base);
      dt.setDate(base.getDate() + offset);
      const m = dt.getMonth() + 1;
      const d = dt.getDate();
      const list = eventsByMonthDay.get(`${m}-${d}`) ?? [];
      const shortM = MONTHS[dt.getMonth()].slice(0, 3);
      const label = offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : `${shortM} ${d}`;
      for (const event of list) {
        out.push({ event, offset, label });
      }
    }
    return out;
  }, [eventsByMonthDay]);

  const today = iso(new Date());
  const [selected, setSelected] = useState(today);
  const [cursor, setCursor] = useState(() => new Date());
  const [saveStatus, setSaveStatus] = useState<"idle" | "waiting" | "saving" | "saved">("idle");
  const [speechLang, setSpeechLang] = useState("hi-IN");
  const [listeningLive, setListeningLive] = useState(false);
  const [recordingWhisper, setRecordingWhisper] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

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
        <div className="space-y-4">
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
              const dayEvents = eventsByMonthDay.get(`${month + 1}-${day}`) ?? [];
              return (
                <button
                  key={i}
                  title={dayEvents.length ? dayEvents.map((ev) => ev.title).join(" • ") : undefined}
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
                  {dayEvents.length > 0 && (
                    <span className="absolute right-1 top-1 size-1.5 rounded-full bg-amber-500" />
                  )}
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

        {/* Upcoming Special Days (Next 7 Days) */}
        <section className="paper-card p-4">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted-ink)]">
            Upcoming (Next 7 Days)
          </h3>
          {upcomingEvents.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--muted-ink)] italic">
              No special days in the next 7 days.
            </p>
          ) : (
            <div className="mt-2.5 space-y-2">
              {upcomingEvents.map(({ event, offset, label }) => (
                <div
                  key={event.id}
                  className={cn(
                    "flex items-start justify-between gap-2 rounded-[8px] border px-2.5 py-2 text-xs",
                    offset === 0
                      ? "border-[var(--ink)] bg-[var(--sand)]/50"
                      : "border-[var(--line-strong)] bg-[var(--elevated)]",
                  )}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="mt-0.5 shrink-0">
                      {event.kind === "birthday" ? (
                        <Cake className="size-3.5 text-amber-500" />
                      ) : event.kind === "historic" ? (
                        <Landmark className="size-3.5 text-sky-500" />
                      ) : (
                        <Sparkles className="size-3.5 text-violet-500" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold truncate">
                        {event.title}
                        {event.year ? ` (${event.year})` : ""}
                      </div>
                      {event.note && (
                        <div className="text-[11px] text-[var(--muted-ink)] truncate">
                          {event.note}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 rounded bg-[var(--paper-2)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                    {label}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
        </div>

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

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={speechLang}
                onChange={(e) => setSpeechLang(e.target.value)}
                className="h-8 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2 text-[11px] font-semibold outline-none focus:border-[var(--ink)]"
                title="Live dictation language"
              >
                <option value="hi-IN">Hinglish / Hindi (Live)</option>
                <option value="en-IN">English (IN)</option>
                <option value="en-US">English (US)</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  if (listeningLive) {
                    recognitionRef.current?.stop();
                    setListeningLive(false);
                    return;
                  }
                  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
                  if (!SR) {
                    toast.error("Live dictation not supported in this browser — use Whisper instead");
                    return;
                  }
                  const rec = new SR();
                  rec.lang = speechLang;
                  rec.continuous = true;
                  rec.interimResults = false;
                  rec.onresult = (event: any) => {
                    let added = "";
                    for (let i = event.resultIndex; i < event.results.length; i++) {
                      if (event.results[i].isFinal) {
                        added += `${event.results[i][0].transcript} `;
                      }
                    }
                    if (added.trim()) {
                      const prev = entryRef.current;
                      const sep = prev.content && !prev.content.endsWith(" ") && !prev.content.endsWith("\n") ? " " : "";
                      updateEntry({ ...prev, content: `${prev.content}${sep}${added.trim()}` });
                    }
                  };
                  rec.onerror = (e: any) => {
                    toast.error(`Mic error: ${e?.error || "unavailable"}`);
                    setListeningLive(false);
                  };
                  rec.onend = () => setListeningLive(false);
                  recognitionRef.current = rec;
                  rec.start();
                  setListeningLive(true);
                }}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-2.5 text-[11px] font-bold transition-colors",
                  listeningLive
                    ? "border-red-500 bg-red-500/15 text-red-600 dark:text-red-400"
                    : "border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--ink)] hover:border-[var(--ink)]",
                )}
              >
                {listeningLive ? <><Square className="size-3 fill-current" /> Stop Live</> : <><Mic className="size-3.5" /> Dictate</>}
              </button>
              <button
                type="button"
                disabled={transcribing}
                onClick={async () => {
                  if (recordingWhisper) {
                    mediaRecorderRef.current?.stop();
                    setRecordingWhisper(false);
                    return;
                  }
                  if (!navigator.mediaDevices?.getUserMedia) {
                    toast.error("Microphone access unavailable");
                    return;
                  }
                  try {
                    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                    const mr = new MediaRecorder(stream);
                    audioChunksRef.current = [];
                    mr.ondataavailable = (e) => {
                      if (e.data.size > 0) audioChunksRef.current.push(e.data);
                    };
                    mr.onstop = async () => {
                      stream.getTracks().forEach((t) => t.stop());
                      const blob = new Blob(audioChunksRef.current, { type: mr.mimeType || "audio/webm" });
                      if (blob.size < 200) return;
                      setTranscribing(true);
                      try {
                        const res = await api.transcribe(blob, "journal.webm");
                        if (res.text?.trim()) {
                          const prev = entryRef.current;
                          const sep = prev.content && !prev.content.endsWith(" ") && !prev.content.endsWith("\n") ? " " : "";
                          updateEntry({ ...prev, content: `${prev.content}${sep}${res.text.trim()}` });
                          toast.success(`Transcribed (${res.engine || "whisper"})`);
                        } else {
                          toast.info("No speech detected");
                        }
                      } catch (err: any) {
                        toast.error(err?.message || "Transcription failed");
                      } finally {
                        setTranscribing(false);
                      }
                    };
                    mediaRecorderRef.current = mr;
                    mr.start();
                    setRecordingWhisper(true);
                  } catch (err: any) {
                    toast.error(err?.message || "Microphone permission denied");
                  }
                }}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-2.5 text-[11px] font-bold transition-colors disabled:opacity-50",
                  recordingWhisper
                    ? "border-red-500 bg-red-500/15 text-red-600 dark:text-red-400"
                    : "border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--ink)] hover:border-[var(--ink)]",
                )}
                title="Record and transcribe Hinglish with Whisper (WHISPER_URL or GROQ_API_KEY)"
              >
                {transcribing ? (
                  <><Loader2 className="size-3 animate-spin" /> Transcribing…</>
                ) : recordingWhisper ? (
                  <><Square className="size-3 fill-current" /> Stop &amp; Transcribe</>
                ) : (
                  <><Mic className="size-3.5" /> Whisper Hinglish</>
                )}
              </button>
            </div>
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
