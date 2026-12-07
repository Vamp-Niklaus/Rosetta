import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowDown, ArrowUp, Cake, CalendarDays, ChevronRight, Download, Eye, EyeOff,
  KeyRound, Landmark, Languages, Loader2, Lock, Monitor, Plus, Save, Shield, Sparkles, Trash2, User,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AppShell, useTheme } from "@/components/AppShell";
import { api, clearToken, getToken, type AnnualEventOut, type LangKey } from "@/lib/api";
import { rekeyVault, unlockVault } from "@/lib/crypto";
import { cn } from "@/lib/utils";

const DEFAULT_ORDER: LangKey[] = ["cpp", "java", "js", "python", "go"];
const LANG_LABELS: Record<LangKey, string> = {
  cpp: "C++",
  java: "Java",
  js: "JavaScript",
  python: "Python",
  go: "Go",
};

export function SettingsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const token = getToken();
  const { dark, setDark } = useTheme();

  const { data: serverSettings } = useQuery({
    queryKey: ["rosetta-settings"],
    queryFn: () => api.rosetta.getSettings(),
    staleTime: 1000 * 60 * 10,
  });

  const [langOrder, setLangOrder] = useState<LangKey[]>(DEFAULT_ORDER);
  const [hiddenLangs, setHiddenLangs] = useState<LangKey[]>([]);
  const [codeWrap, setCodeWrap] = useState(false);

  // Sync local/server Rosetta prefs
  useEffect(() => {
    try {
      const local = JSON.parse(localStorage.getItem("rosetta_prefs") || "null");
      if (local && Array.isArray(local.langOrder)) {
        setLangOrder(local.langOrder);
        setHiddenLangs(local.hiddenLangs || []);
        setCodeWrap(Boolean(local.codeWrap));
        return;
      }
    } catch {}
    if (serverSettings) {
      setLangOrder(serverSettings.langOrder);
      setHiddenLangs(serverSettings.hiddenLangs);
    }
  }, [serverSettings]);

  const persistRosettaPrefs = async (nextOrder: LangKey[], nextHidden: LangKey[], nextWrap: boolean) => {
    setLangOrder(nextOrder);
    setHiddenLangs(nextHidden);
    setCodeWrap(nextWrap);
    localStorage.setItem(
      "rosetta_prefs",
      JSON.stringify({ langOrder: nextOrder, hiddenLangs: nextHidden, codeWrap: nextWrap }),
    );
    if (token) {
      try {
        await api.rosetta.saveSettings({ langOrder: nextOrder, hiddenLangs: nextHidden });
        qc.invalidateQueries({ queryKey: ["rosetta-settings"] });
      } catch {
        // Non-admin user saves locally without failing
      }
    }
  };

  const moveLang = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= langOrder.length) return;
    const next = [...langOrder];
    [next[idx], next[target]] = [next[target], next[idx]];
    persistRosettaPrefs(next, hiddenLangs, codeWrap);
  };

  const toggleLang = (k: LangKey) => {
    const set = new Set(hiddenLangs);
    if (set.has(k)) set.delete(k);
    else if (langOrder.length - set.size > 1) set.add(k);
    persistRosettaPrefs(langOrder, [...set], codeWrap);
  };

  // Account settings (when signed in)
  const [email, setEmail] = useState("");
  const [currentEmail, setCurrentEmail] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [currPass, setCurrPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [savingPass, setSavingPass] = useState(false);
  const [oldPhrase, setOldPhrase] = useState("");
  const [newPhrase, setNewPhrase] = useState("");
  const [rekeying, setRekeying] = useState(false);

  useEffect(() => {
    if (!token) return;
    api.settings
      .profile()
      .then((u) => {
        setEmail(u.email);
        setCurrentEmail(u.email);
      })
      .catch(() => {});
  }, [token]);

  const saveProfile = async () => {
    setSavingProfile(true);
    try {
      await api.settings.patchProfile(email);
      setCurrentEmail(email);
      toast.success("Profile updated");
    } catch (e: any) {
      toast.error(e.message || "Failed");
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPass(true);
    try {
      await api.settings.changePassword(currPass, newPass);
      setCurrPass("");
      setNewPass("");
      toast.success("Password changed");
    } catch (e: any) {
      toast.error(e.message || "Failed");
    } finally {
      setSavingPass(false);
    }
  };

  const changePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setRekeying(true);
    try {
      const rows = await api.vault.list();
      await rekeyVault(oldPhrase, newPhrase, rows);
      const res = await unlockVault(newPhrase, null);
      localStorage.setItem("rosetta_vault_phrase", newPhrase);
      if (res.verifier) localStorage.setItem("rosetta_vault_verifier", res.verifier);
      else localStorage.removeItem("rosetta_vault_verifier");
      setOldPhrase("");
      setNewPhrase("");
      toast.success("Vault passphrase updated");
    } catch (e: any) {
      toast.error(e.message || "Rekey failed");
    } finally {
      setRekeying(false);
    }
  };

  const onExport = async () => {
    try {
      const [rosetta, problems, folders, items, vault, journal] = await Promise.all([
        api.rosetta.listSections(),
        api.problems.list(),
        api.folders.list(),
        api.items.list(),
        api.vault.list(),
        api.journal.list(),
      ]);
      const data = { version: 3, exportedAt: new Date().toISOString(), rosetta, problems, folders, items, vault, journal };
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `rosetta-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Backup exported");
    } catch (e: any) {
      toast.error(e.message || "Export failed");
    }
  };

  const visibleCount = langOrder.filter((k) => !hiddenLangs.includes(k)).length;

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Settings</h1>
            <p className="text-xs text-[var(--muted-ink)]">
              Language order, theme, code wrapping, and workspace account.
            </p>
          </div>
          <button
            onClick={() => navigate("/")}
            className="rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-1.5 text-xs font-semibold hover:border-[var(--ink)]"
          >
            ← Back to Rosetta
          </button>
        </div>

        {/* Language Order & Visibility */}
        <Section icon={<Languages className="size-4" />} title="Rosetta Language Order & Visibility">
          <p className="mb-3 text-xs text-[var(--muted-ink)]">
            Reorder how languages appear across all Rosetta cards, or hide languages you are not comparing right now.
          </p>
          <div className="space-y-2">
            {langOrder.map((key, idx) => {
              const hidden = hiddenLangs.includes(key);
              return (
                <div
                  key={key}
                  className={cn(
                    "flex items-center gap-2 rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2",
                    hidden && "opacity-55",
                  )}
                >
                  <span className="w-5 text-[11px] font-bold text-[var(--muted-ink)] tabular-nums">{idx + 1}.</span>
                  <span className="flex-1 text-xs font-bold">{LANG_LABELS[key]}</span>
                  <button
                    disabled={idx === 0}
                    onClick={() => moveLang(idx, -1)}
                    className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--sheet)] p-1 disabled:opacity-30 hover:border-[var(--ink)]"
                    title="Move up"
                  >
                    <ArrowUp className="size-3.5" />
                  </button>
                  <button
                    disabled={idx === langOrder.length - 1}
                    onClick={() => moveLang(idx, 1)}
                    className="rounded-[6px] border border-[var(--line-strong)] bg-[var(--sheet)] p-1 disabled:opacity-30 hover:border-[var(--ink)]"
                    title="Move down"
                  >
                    <ArrowDown className="size-3.5" />
                  </button>
                  <button
                    disabled={!hidden && visibleCount <= 1}
                    onClick={() => toggleLang(key)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-[7px] px-2.5 py-1 text-[11px] font-bold disabled:opacity-35",
                      hidden
                        ? "border border-[var(--line-strong)] bg-[var(--paper-2)] text-[var(--muted-ink)]"
                        : "btn-pop bg-[var(--green)] text-[var(--ink)]",
                    )}
                  >
                    {hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                    {hidden ? "Hidden" : "Visible"}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--muted-ink)]">
            <button
              onClick={() => {
                localStorage.removeItem("rosetta_prefs");
                persistRosettaPrefs(DEFAULT_ORDER, [], false);
                toast.success("Language order reset");
              }}
              className="font-semibold text-[var(--ink)] hover:underline"
            >
              Reset to default order
            </button>
            <span>{token ? "Saved to device & synced" : "Saved on this device"}</span>
          </div>
        </Section>

        {/* Display */}
        <Section icon={<Monitor className="size-4" />} title="Display & Theme">
          <div className="flex items-center justify-between py-2">
            <div>
              <div className="text-xs font-bold">Color Mode</div>
              <div className="text-[11px] text-[var(--muted-ink)]">Warm Paper (Light) or Charcoal (Dark)</div>
            </div>
            <div className="inline-flex rounded-[9px] border border-[var(--line-strong)] bg-[var(--code-bg)] p-0.5">
              {[
                { val: false, label: "Light" },
                { val: true, label: "Dark" },
              ].map((opt) => (
                <button
                  key={opt.label}
                  onClick={() => setDark(opt.val)}
                  className={cn(
                    "rounded-[7px] px-3 py-1 text-xs font-bold transition-all",
                    dark === opt.val ? "btn-pop bg-[var(--green)]" : "text-[var(--muted-ink)]",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-[var(--line)] pt-3 mt-2">
            <div>
              <div className="text-xs font-bold">Wrap long code lines</div>
              <div className="text-[11px] text-[var(--muted-ink)]">Helpful on narrow phone screens</div>
            </div>
            <button
              onClick={() => persistRosettaPrefs(langOrder, hiddenLangs, !codeWrap)}
              className={cn(
                "rounded-[8px] px-3 py-1 text-xs font-bold",
                codeWrap
                  ? "btn-pop bg-[var(--green)]"
                  : "border border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--muted-ink)]",
              )}
            >
              {codeWrap ? "On" : "Off"}
            </button>
          </div>
        </Section>

        {token && (
          <>
            <Section icon={<User className="size-4" />} title="Profile">
              <div className="flex gap-2">
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="flex-1 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
                  placeholder="Email address"
                />
                <button
                  onClick={saveProfile}
                  disabled={savingProfile || email === currentEmail}
                  className="btn-pop flex items-center gap-1.5 rounded-[8px] bg-[var(--green)] px-4 py-2 text-xs font-bold disabled:opacity-50"
                >
                  {savingProfile ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save
                </button>
              </div>
            </Section>

            <Section icon={<Lock className="size-4" />} title="Login Password">
              <form onSubmit={changePassword} className="space-y-2.5">
                <input
                  type="password"
                  value={currPass}
                  onChange={(e) => setCurrPass(e.target.value)}
                  placeholder="Current password"
                  required
                  className="w-full rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
                />
                <input
                  type="password"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="New password (min 8 chars)"
                  required
                  minLength={8}
                  className="w-full rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
                />
                <button
                  type="submit"
                  disabled={savingPass}
                  className="btn-pop flex items-center gap-1.5 rounded-[8px] bg-[var(--green)] px-4 py-2 text-xs font-bold disabled:opacity-50"
                >
                  {savingPass ? <Loader2 className="size-3.5 animate-spin" /> : <ChevronRight className="size-3.5" />}
                  Change Password
                </button>
              </form>
            </Section>

            <Section icon={<KeyRound className="size-4" />} title="Vault Passphrase">
              <form onSubmit={changePassphrase} className="space-y-2.5">
                <input
                  type="password"
                  value={oldPhrase}
                  onChange={(e) => setOldPhrase(e.target.value)}
                  placeholder="Current passphrase"
                  required
                  className="w-full rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
                />
                <input
                  type="password"
                  value={newPhrase}
                  onChange={(e) => setNewPhrase(e.target.value)}
                  placeholder="New passphrase"
                  required
                  className="w-full rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
                />
                <button
                  type="submit"
                  disabled={rekeying}
                  className="btn-pop flex items-center gap-1.5 rounded-[8px] bg-[var(--orange)] px-4 py-2 text-xs font-bold disabled:opacity-50"
                >
                  {rekeying ? <Loader2 className="size-3.5 animate-spin" /> : <Shield className="size-3.5" />}
                  Rotate Passphrase
                </button>
              </form>
            </Section>

            <Section icon={<CalendarDays className="size-4" />} title="Year-Long Special Days">
              <AnnualCalendarSettings />
            </Section>

            <Section icon={<Download className="size-4" />} title="Backup & Account">
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={onExport}
                  className="flex items-center gap-1.5 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs font-semibold hover:border-[var(--ink)]"
                >
                  <Download className="size-3.5" /> Export Full JSON Backup
                </button>
                <button
                  onClick={async () => {
                    await api.auth.logout().catch(() => {});
                    clearToken();
                    navigate("/login");
                  }}
                  className="flex items-center gap-1.5 rounded-[8px] border border-[var(--rust)]/50 bg-[var(--red)]/30 px-3 py-2 text-xs font-bold text-[var(--rust)]"
                >
                  <Trash2 className="size-3.5" /> Sign Out
                </button>
              </div>
            </Section>
          </>
        )}
      </div>
    </AppShell>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="paper-card p-5">
      <div className="mb-3 flex items-center gap-2 text-sm font-extrabold">
        <span>{icon}</span>
        <span>{title}</span>
      </div>
      {children}
    </div>
  );
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function AnnualCalendarSettings() {
  const qc = useQueryClient();
  const now = new Date();
  const [viewMonth, setViewMonth] = useState<number>(now.getMonth() + 1); // 1..12 or 0 for All
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [day, setDay] = useState<number>(now.getDate());
  const [year, setYear] = useState<string>("");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"birthday" | "historic" | "special">("birthday");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const { data: events = [] } = useQuery<AnnualEventOut[]>({
    queryKey: ["annual-events"],
    queryFn: () => api.events.list(),
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const parsedYear = year.trim() ? Number(year.trim()) : null;
      await api.events.create({
        month,
        day,
        year: parsedYear && !Number.isNaN(parsedYear) ? parsedYear : null,
        title: title.trim(),
        kind,
        note: note.trim(),
      });
      setTitle("");
      setYear("");
      setNote("");
      await qc.invalidateQueries({ queryKey: ["annual-events"] });
      toast.success("Special day saved");
    } catch (err: any) {
      toast.error(err?.message || "Failed to save event");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.events.delete(id);
      await qc.invalidateQueries({ queryKey: ["annual-events"] });
      toast.success("Removed");
    } catch (err: any) {
      toast.error(err?.message || "Failed to remove");
    }
  };

  const visibleEvents = viewMonth === 0 ? events : events.filter((ev) => ev.month === viewMonth);
  const activeMonth = viewMonth === 0 ? month : viewMonth;
  const dayHasEvent = new Set(events.filter((ev) => ev.month === activeMonth).map((ev) => ev.day));

  return (
    <div className="space-y-4">
      <p className="text-xs text-[var(--muted-ink)]">
        Add recurring yearly dates (birthdays, anniversaries, historic events). Year is optional—leave blank if you only know the day and month.
      </p>

      {/* Month selector */}
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => setViewMonth(0)}
          className={cn(
            "rounded-[7px] border px-2 py-1 text-[11px] font-bold transition-colors",
            viewMonth === 0
              ? "border-[var(--ink)] bg-[var(--sand)] text-[var(--ink)]"
              : "border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--muted-ink)] hover:text-[var(--ink)]",
          )}
        >
          All ({events.length})
        </button>
        {SHORT_MONTHS.map((m, idx) => {
          const mNum = idx + 1;
          const cnt = events.filter((ev) => ev.month === mNum).length;
          return (
            <button
              key={m}
              type="button"
              onClick={() => {
                setViewMonth(mNum);
                setMonth(mNum);
                if (day > DAYS_IN_MONTH[idx]) setDay(DAYS_IN_MONTH[idx]);
              }}
              className={cn(
                "rounded-[7px] border px-2 py-1 text-[11px] font-bold transition-colors",
                viewMonth === mNum
                  ? "border-[var(--ink)] bg-[var(--green)] text-[var(--ink)]"
                  : "border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--muted-ink)] hover:text-[var(--ink)]",
              )}
            >
              {m}{cnt > 0 ? ` · ${cnt}` : ""}
            </button>
          );
        })}
      </div>

      {/* Interactive day picker for the active month */}
      {viewMonth !== 0 && (
        <div className="grid grid-cols-7 gap-1 rounded-[10px] border border-[var(--line-strong)] bg-[var(--paper-2)] p-2.5">
          {Array.from({ length: DAYS_IN_MONTH[viewMonth - 1] }, (_, i) => i + 1).map((d) => {
            const selectedDay = month === viewMonth && day === d;
            const hasEv = dayHasEvent.has(d);
            return (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setMonth(viewMonth);
                  setDay(d);
                }}
                className={cn(
                  "relative h-8 rounded-[6px] text-xs font-semibold tabular-nums transition-colors",
                  selectedDay
                    ? "btn-pop bg-[var(--green)] font-extrabold"
                    : "bg-[var(--elevated)] hover:bg-[var(--sand)]/40",
                )}
              >
                {d}
                {hasEv && (
                  <span className="absolute right-1 top-1 size-1.5 rounded-full bg-amber-500" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Add event form */}
      <form onSubmit={handleAdd} className="grid gap-2 sm:grid-cols-12">
        <select
          value={month}
          onChange={(e) => setMonth(Number(e.target.value))}
          className="sm:col-span-3 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2.5 py-2 text-xs font-semibold outline-none focus:border-[var(--ink)]"
        >
          {SHORT_MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>{m}</option>
          ))}
        </select>
        <input
          type="number"
          min={1}
          max={DAYS_IN_MONTH[month - 1]}
          value={day}
          onChange={(e) => setDay(Math.max(1, Math.min(DAYS_IN_MONTH[month - 1], Number(e.target.value) || 1)))}
          placeholder="Day"
          className="sm:col-span-2 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2.5 py-2 text-xs outline-none focus:border-[var(--ink)]"
        />
        <input
          type="number"
          min={1}
          max={2100}
          value={year}
          onChange={(e) => setYear(e.target.value)}
          placeholder="Year (optional)"
          className="sm:col-span-3 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2.5 py-2 text-xs outline-none focus:border-[var(--ink)]"
        />
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
          className="sm:col-span-4 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2.5 py-2 text-xs font-semibold outline-none focus:border-[var(--ink)]"
        >
          <option value="birthday">Birthday</option>
          <option value="historic">Historic Event</option>
          <option value="special">Special Day</option>
        </select>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Event title (e.g. Mom's Birthday)"
          required
          className="sm:col-span-6 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
        />
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional)"
          className="sm:col-span-4 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
        />
        <button
          type="submit"
          disabled={saving}
          className="sm:col-span-2 btn-pop inline-flex items-center justify-center gap-1 rounded-[8px] bg-[var(--green)] px-3 py-2 text-xs font-bold disabled:opacity-50"
        >
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
          Add
        </button>
      </form>

      {/* Events list */}
      {visibleEvents.length === 0 ? (
        <p className="text-xs italic text-[var(--muted-ink)]">
          No special days saved{viewMonth ? ` in ${SHORT_MONTHS[viewMonth - 1]}` : ""}.
        </p>
      ) : (
        <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
          {visibleEvents.map((ev) => (
            <div
              key={ev.id}
              className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="shrink-0 text-[var(--muted-ink)]">
                  {ev.kind === "birthday" ? (
                    <Cake className="size-3.5 text-amber-500" />
                  ) : ev.kind === "historic" ? (
                    <Landmark className="size-3.5 text-sky-500" />
                  ) : (
                    <Sparkles className="size-3.5 text-violet-500" />
                  )}
                </span>
                <span className="shrink-0 rounded bg-[var(--paper-2)] px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums">
                  {SHORT_MONTHS[ev.month - 1]} {ev.day}{ev.year ? `, ${ev.year}` : ""}
                </span>
                <span className="font-semibold truncate">{ev.title}</span>
                {ev.note && (
                  <span className="hidden sm:inline text-[11px] text-[var(--muted-ink)] truncate">
                    — {ev.note}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleDelete(ev.id)}
                className="shrink-0 rounded p-1 text-[var(--muted-ink)] hover:text-destructive"
                title="Delete event"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
