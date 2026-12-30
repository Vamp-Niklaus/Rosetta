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
  const [listeningHindi, setListeningHindi] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [recordingHinglish, setRecordingHinglish] = useState(false);
  const [inFlightChunks, setInFlightChunks] = useState(0);
  const recognitionRef = useRef<any>(null);
  const hindiActiveRef = useRef(false);
  const hinglishActiveRef = useRef(false);
  const hinglishStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const segmentTimerRef = useRef<number | null>(null);
  const transcribeQueueRef = useRef<Promise<void>>(Promise.resolve());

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

  useEffect(() => {
    return () => {
      hindiActiveRef.current = false;
      hinglishActiveRef.current = false;
      if (segmentTimerRef.current) window.clearTimeout(segmentTimerRef.current);
      try { recognitionRef.current?.stop(); } catch {}
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
          mediaRecorderRef.current.stop();
        }
      } catch {}
      hinglishStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const appendTranscript = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const prev = entryRef.current;
    const sep = prev.content && !prev.content.endsWith(" ") && !prev.content.endsWith("\n") ? " " : "";
    updateEntry({ ...prev, content: `${prev.content}${sep}${clean}` });
  };

  const toggleHindiLive = () => {
    if (listeningHindi) {
      hindiActiveRef.current = false;
      try { recognitionRef.current?.stop(); } catch {}
      setListeningHindi(false);
      setInterimText("");
      return;
    }
    if (recordingHinglish) {
      stopHinglish();
    }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      toast.error("Live Hindi dictation is not supported in this browser — try Hinglish");
      return;
    }
    const rec = new SR();
    rec.lang = "hi-IN";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (event: any) => {
      let interim = "";
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) finalText += `${txt} `;
        else interim += txt;
      }
      if (finalText.trim()) {
        appendTranscript(finalText);
      }
      setInterimText(interim.trim());
    };
    rec.onerror = (e: any) => {
      if (e?.error === "no-speech" && hindiActiveRef.current) return;
      toast.error(`Mic error: ${e?.error || "unavailable"}`);
      hindiActiveRef.current = false;
      setListeningHindi(false);
      setInterimText("");
    };
    rec.onend = () => {
      if (hindiActiveRef.current) {
        // Keep continuous dictation alive across browser auto-pauses
        try { rec.start(); return; } catch {}
      }
      setListeningHindi(false);
      setInterimText("");
    };
    recognitionRef.current = rec;
    hindiActiveRef.current = true;
    setInterimText("");
    try {
      rec.start();
      setListeningHindi(true);
    } catch {
      hindiActiveRef.current = false;
      toast.error("Could not start microphone");
    }
  };

  const enqueueHinglishBlob = (blob: Blob) => {
    if (blob.size < 1200) return;
    setInFlightChunks((c) => c + 1);
    transcribeQueueRef.current = transcribeQueueRef.current
      .then(async () => {
        try {
          const res = await api.transcribe(blob, "chunk.webm");
          if (res.text?.trim()) appendTranscript(res.text);
        } catch (err: any) {
          toast.error(err?.message || "Transcription failed");
        } finally {
          setInFlightChunks((c) => Math.max(0, c - 1));
        }
      });
  };

  const startHinglishSegment = () => {
    const stream = hinglishStreamRef.current;
    if (!stream || !hinglishActiveRef.current) return;
    const chunks: Blob[] = [];
    const mr = new MediaRecorder(stream);
    mediaRecorderRef.current = mr;
    mr.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    mr.onstop = () => {
      const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
      enqueueHinglishBlob(blob);
      if (hinglishActiveRef.current) {
        // Start next standalone segment immediately (valid WebM header every time!)
        startHinglishSegment();
      } else {
        hinglishStreamRef.current?.getTracks().forEach((t) => t.stop());
        hinglishStreamRef.current = null;
      }
    };
    mr.start();
    // Flush every 4s so text streams into the journal while you keep talking
    segmentTimerRef.current = window.setTimeout(() => {
      if (mr.state !== "inactive") mr.stop();
    }, 4000);
  };

  const stopHinglish = () => {
    hinglishActiveRef.current = false;
    setRecordingHinglish(false);
    if (segmentTimerRef.current) {
      window.clearTimeout(segmentTimerRef.current);
      segmentTimerRef.current = null;
    }
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      mr.stop();
    } else {
      hinglishStreamRef.current?.getTracks().forEach((t) => t.stop());
      hinglishStreamRef.current = null;
    }
  };

  const toggleHinglish = async () => {
    if (recordingHinglish) {
      stopHinglish();
      return;
    }
    if (listeningHindi) {
      hindiActiveRef.current = false;
      try { recognitionRef.current?.stop(); } catch {}
      setListeningHindi(false);
      setInterimText("");
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error("Microphone access unavailable");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      hinglishStreamRef.current = stream;
      hinglishActiveRef.current = true;
      setRecordingHinglish(true);
      startHinglishSegment();
    } catch (err: any) {
      toast.error(err?.message || "Microphone permission denied");
    }
  };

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

      <div className="mt-5 grid gap-4 md:grid-cols-[296px_1fr] lg:grid-cols-[330px_1fr]">
        <div className="space-y-4">
        <section className="paper-card p-3.5 sm:p-4 h-fit">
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
                    "relative h-9 sm:h-10 rounded-[8px] text-xs font-semibold transition-all tabular-nums flex items-center justify-center",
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

          {(listeningHindi || recordingHinglish || inFlightChunks > 0) && (
            <div className="mt-2.5 flex items-center gap-2 rounded-[9px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-3 py-2 text-xs">
              {inFlightChunks > 0 ? (
                <>
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--accent-ink)]" />
                  <span className="text-shimmer font-semibold">
                    {recordingHinglish ? "Listening & transcribing…" : "Finishing transcription…"}
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-end gap-[2px] text-red-500 shrink-0" aria-hidden="true">
                    <span className="eq-bar" />
                    <span className="eq-bar" />
                    <span className="eq-bar" />
                  </span>
                  {listeningHindi && interimText ? (
                    <span className="text-[var(--ink)] font-medium truncate">
                      {interimText}
                      <span className="ml-0.5 inline-block h-3.5 w-[2px] align-middle bg-[var(--ink)] animate-pulse" />
                    </span>
                  ) : (
                    <span className="text-shimmer font-semibold">
                      {listeningHindi ? "सुन रहे हैं… speak in Hindi" : "Listening… text appears as you speak"}
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleHindiLive}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-3 text-[11px] font-bold transition-colors",
                  listeningHindi
                    ? "border-red-500 bg-red-500/15 text-red-600 dark:text-red-400"
                    : "border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--ink)] hover:border-[var(--ink)]",
                )}
                title="Live Hindi dictation (Devanagari script)"
              >
                {listeningHindi ? <><Square className="size-3 fill-current" /> Stop</> : <><Mic className="size-3.5" /> हिन्दी</>}
              </button>
              <button
                type="button"
                onClick={toggleHinglish}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-3 text-[11px] font-bold transition-colors",
                  recordingHinglish
                    ? "border-red-500 bg-red-500/15 text-red-600 dark:text-red-400"
                    : "border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--ink)] hover:border-[var(--ink)]",
                )}
                title="Real-time Hinglish speech-to-text (Roman script)"
              >
                {recordingHinglish ? <><Square className="size-3 fill-current" /> Stop</> : <><Mic className="size-3.5" /> Hinglish</>}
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
