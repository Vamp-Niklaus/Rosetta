import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Copy, Eye, EyeOff, KeyRound, Loader2, Lock, Plus, Save, Settings, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, getToken, type VaultRowOut } from "@/lib/api";
import { decryptSecret, encryptSecret, hasKey, lockVault, unlockVault } from "@/lib/crypto";

const KEY = ["vault"];
const VERIFIER_KEY = "rosetta_vault_verifier";
const PHRASE_KEY = "rosetta_vault_phrase";
const EMPTY_ROWS: VaultRowOut[] = [];

export function VaultPage() {
  if (!getToken()) {
    return (
      <AppShell requireAuth>
        <div />
      </AppShell>
    );
  }
  return <VaultContent />;
}

function VaultContent() {
  const navigate = useNavigate();
  const qc = useQueryClient();

  const { data: rows = EMPTY_ROWS, isPending } = useQuery({
    queryKey: KEY,
    queryFn: () => api.vault.list(),
    staleTime: Infinity,
  });

  const [unlocked, setUnlocked] = useState(hasKey());
  const [manuallyLocked, setManuallyLocked] = useState(false);
  const [checkingSaved, setCheckingSaved] = useState(false);
  const [pass, setPass] = useState("");
  const [q, setQ] = useState("");
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [showingAll, setShowingAll] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<VaultRowOut | null>(null);
  const [mathA, setMathA] = useState(0);
  const [mathB, setMathB] = useState(0);
  const [mathInput, setMathInput] = useState("");
  const [deletingRow, setDeletingRow] = useState(false);
  const pendingEditsRef = useRef<Record<string, { title?: string; remark?: string; identity?: string; password?: string }>>({});
  const autoTriedRef = useRef(false);

  const refresh = () => qc.invalidateQueries({ queryKey: KEY });

  const tryUnlockWith = async (candidate: string, fromStorage = false) => {
    if (candidate.length < 4) {
      if (!fromStorage) toast.error("Use at least 4 characters");
      return false;
    }

    const verifier = fromStorage ? localStorage.getItem(VERIFIER_KEY) : localStorage.getItem(VERIFIER_KEY);
    const res = await unlockVault(candidate, verifier);
    if (!res.ok) {
      localStorage.removeItem(PHRASE_KEY);
      localStorage.removeItem(VERIFIER_KEY);
      lockVault();
      if (!fromStorage) toast.error("Wrong passphrase");
      else toast.error("Saved passphrase failed — please enter your master passphrase");
      return false;
    }

    // Also verify against an existing encrypted row in DB (catches rotations from another device)
    const sample = rows.find((r) => Boolean(r.cipher && r.cipher.includes(":")));
    if (sample) {
      try {
        await decryptSecret(sample.cipher);
      } catch {
        localStorage.removeItem(PHRASE_KEY);
        localStorage.removeItem(VERIFIER_KEY);
        lockVault();
        toast.error(
          fromStorage
            ? "Saved passphrase did not match vault rows — please re-enter"
            : "Wrong passphrase for existing vault entries",
        );
        return false;
      }
    }

    localStorage.setItem(PHRASE_KEY, candidate);
    if (res.verifier) {
      localStorage.setItem(VERIFIER_KEY, res.verifier);
    } else if (!verifier) {
      const fresh = await unlockVault(candidate, null);
      if (fresh.verifier) localStorage.setItem(VERIFIER_KEY, fresh.verifier);
    }
    setPass("");
    setManuallyLocked(false);
    setUnlocked(true);
    return true;
  };

  useEffect(() => {
    if (isPending || unlocked || manuallyLocked || autoTriedRef.current) return;
    const saved = typeof window !== "undefined" ? localStorage.getItem(PHRASE_KEY) : null;
    if (!saved) return;

    autoTriedRef.current = true;
    setCheckingSaved(true);
    tryUnlockWith(saved, true).finally(() => setCheckingSaved(false));
  }, [isPending, unlocked, manuallyLocked, rows]);

  const unlock = () => {
    void tryUnlockWith(pass, false);
  };

  const addRow = async () => {
    setSaveStatus("saving");
    try {
      await api.vault.create({ title: "New entry", remark: "", identity: "", cipher: await encryptSecret("") });
      await refresh();
      setSaveStatus("saved");
    } catch (e: any) {
      setSaveStatus("error");
      toast.error(e?.message || "Failed to add row");
    }
  };

  const patch = async (row: VaultRowOut, changes: { title?: string; remark?: string; identity?: string; cipher?: string }) => {
    setSaveStatus("saving");
    try {
      await api.vault.patch(row.id, changes);
      await refresh();
      setSaveStatus("saved");
    } catch (e: any) {
      setSaveStatus("error");
      toast.error(e?.message || "Failed to save changes");
    }
  };

  const saveAllPending = async () => {
    // Commit active focused input blur so latest typed text is flushed
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const entries = Object.entries(pendingEditsRef.current);
    if (entries.length === 0) {
      setSaveStatus("saved");
      toast.success("All vault changes saved");
      return;
    }
    setSaveStatus("saving");
    try {
      for (const [rowId, changes] of entries) {
        const payload: { title?: string; remark?: string; identity?: string; cipher?: string } = {};
        if (changes.title !== undefined) payload.title = changes.title;
        if (changes.remark !== undefined) payload.remark = changes.remark;
        if (changes.identity !== undefined) payload.identity = changes.identity;
        if (changes.password !== undefined) payload.cipher = await encryptSecret(changes.password);
        if (Object.keys(payload).length > 0) {
          await api.vault.patch(rowId, payload);
        }
      }
      pendingEditsRef.current = {};
      await refresh();
      setSaveStatus("saved");
      toast.success("Vault saved");
    } catch (e: any) {
      setSaveStatus("error");
      toast.error(e?.message || "Failed to save vault");
    }
  };

  const trackPending = (rowId: string, field: "title" | "remark" | "identity" | "password", val: string) => {
    pendingEditsRef.current[rowId] = { ...(pendingEditsRef.current[rowId] || {}), [field]: val };
    setSaveStatus("idle");
  };

  const clearPendingField = (rowId: string, field: "title" | "remark" | "identity" | "password") => {
    if (!pendingEditsRef.current[rowId]) return;
    delete pendingEditsRef.current[rowId][field];
    if (Object.keys(pendingEditsRef.current[rowId]).length === 0) {
      delete pendingEditsRef.current[rowId];
    }
  };

  const toggleAllPasswords = async () => {
    if (showingAll) {
      setRevealed({});
      setShowingAll(false);
      return;
    }
    const next: Record<string, string> = {};
    for (const r of rows) {
      try {
        next[r.id] = await decryptSecret(r.cipher);
      } catch {
        next[r.id] = "";
      }
    }
    setRevealed(next);
    setShowingAll(true);
  };

  const askDeleteRow = (row: VaultRowOut) => {
    setMathA(Math.floor(Math.random() * 80) + 10);
    setMathB(Math.floor(Math.random() * 80) + 10);
    setMathInput("");
    setDeleteTarget(row);
  };

  const confirmDeleteRow = async () => {
    if (!deleteTarget || deletingRow) return;
    if (Number(mathInput.trim()) !== mathA + mathB) {
      toast.error("Incorrect answer");
      return;
    }
    setDeletingRow(true);
    setSaveStatus("saving");
    try {
      await api.vault.delete(deleteTarget.id);
      await refresh();
      setDeleteTarget(null);
      setSaveStatus("saved");
      toast.success("Row deleted");
    } catch (e: any) {
      setSaveStatus("error");
      toast.error(e?.message || "Failed to delete row");
    } finally {
      setDeletingRow(false);
    }
  };

  const toggleReveal = async (row: VaultRowOut) => {
    if (revealed[row.id] !== undefined) {
      setRevealed((r) => {
        const n = { ...r };
        delete n[row.id];
        return n;
      });
      return;
    }
    try {
      const plain = await decryptSecret(row.cipher);
      setRevealed((r) => ({ ...r, [row.id]: plain }));
    } catch {
      toast.error("Could not decrypt this entry");
    }
  };

  const copyPassword = async (row: VaultRowOut) => {
    try {
      const plain = await decryptSecret(row.cipher);
      await navigator.clipboard.writeText(plain);
      toast.success("Copied — clipboard clears in 30s");
      setTimeout(() => navigator.clipboard.writeText("").catch(() => {}), 30_000);
    } catch {
      toast.error("Could not copy");
    }
  };

  const visible = rows.filter((r) => !q || `${r.title} ${r.remark} ${r.identity}`.toLowerCase().includes(q.toLowerCase()));

  if (!unlocked) {
    return (
      <AppShell>
        <div className="mx-auto mt-16 max-w-sm paper-card p-6 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-[12px] border-[1.5px] border-[var(--ink)] bg-[var(--violet)] shadow-[var(--pop-shadow)]">
            <KeyRound className="size-5" />
          </span>
          <h1 className="mt-4 text-lg font-extrabold">Unlock Credential Vault</h1>
          <p className="mt-1.5 text-xs text-[var(--muted-ink)] leading-relaxed">
            Passwords are encrypted client-side with AES-GCM. Your passphrase never leaves this browser.
          </p>
          <input
            type="password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && unlock()}
            placeholder="Master passphrase"
            className="mt-4 w-full rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
          />
          <button onClick={unlock} disabled={checkingSaved} className="btn-pop mt-3 w-full rounded-[9px] bg-[var(--green)] px-3 py-2 text-xs font-bold disabled:opacity-50">
            {checkingSaved ? "Unlocking…" : "Unlock"}
          </button>
          <button
            onClick={() => navigate("/settings")}
            className="mt-3 flex w-full items-center justify-center gap-1.5 text-[11px] text-[var(--muted-ink)] hover:text-[var(--ink)]"
          >
            <Settings className="size-3.5" /> Rotate passphrase in Settings
          </button>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Account Vault</h1>
          <p className="text-xs text-[var(--muted-ink)]">Encrypted locally with AES-GCM. Click any cell to edit.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {saveStatus === "saving" && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--muted-ink)]">
              <Loader2 className="size-3 animate-spin" /> Saving…
            </span>
          )}
          {saveStatus === "saved" && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
              <Check className="size-3" /> Saved
            </span>
          )}
          {saveStatus === "error" && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rust)]">
              Save failed
            </span>
          )}
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by title or remark…"
            className="h-9 w-52 rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 text-xs outline-none focus:border-[var(--ink)]"
          />
          <button
            onClick={saveAllPending}
            disabled={saveStatus === "saving"}
            className="btn-pop inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-[var(--sand)] px-3 text-xs font-bold disabled:opacity-50"
          >
            <Save className="size-3.5" /> {saveStatus === "saving" ? "Saving…" : "Save"}
          </button>
          <button onClick={addRow} className="btn-pop inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-[var(--green)] px-3 text-xs font-bold">
            <Plus className="size-3.5" /> Row
          </button>
          <button
            onClick={() => { lockVault(); setManuallyLocked(true); setRevealed({}); setShowingAll(false); setUnlocked(false); }}
            className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 text-xs font-semibold hover:border-[var(--ink)]"
          >
            <Lock className="size-3.5" /> Lock
          </button>
        </div>
      </div>

      <div className="mt-5 paper-card overflow-x-auto">
        <table className="w-full min-w-[820px] text-xs">
          <thead className="border-b border-[var(--line-strong)] bg-[var(--paper-2)] text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted-ink)]">
            <tr>
              <th className="p-3 text-left">Title / Service</th>
              <th className="p-3 text-left">Remarks</th>
              <th className="p-3 text-left">ID / Email</th>
              <th className="p-3 text-left">
                <div className="flex items-center gap-2">
                  <span>Password</span>
                  <button
                    type="button"
                    onClick={toggleAllPasswords}
                    className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2 py-0.5 text-[10px] font-bold normal-case tracking-normal text-[var(--ink)] hover:border-[var(--ink)]"
                  >
                    {showingAll ? <><EyeOff className="size-3" /> Hide All</> : <><Eye className="size-3" /> Show All</>}
                  </button>
                </div>
              </th>
              <th className="w-12 p-3" />
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id} className="border-t border-[var(--line)] hover:bg-[var(--paper-2)]/50">
                <Cell
                  value={row.title}
                  onDraft={(v) => trackPending(row.id, "title", v)}
                  onCommit={(v) => { clearPendingField(row.id, "title"); void patch(row, { title: v }); }}
                />
                <Cell
                  value={row.remark}
                  onDraft={(v) => trackPending(row.id, "remark", v)}
                  onCommit={(v) => { clearPendingField(row.id, "remark"); void patch(row, { remark: v }); }}
                />
                <td className="border-l border-[var(--line)] p-0">
                  <div className="flex items-center">
                    <input
                      defaultValue={row.identity}
                      onChange={(e) => trackPending(row.id, "identity", e.target.value)}
                      onBlur={(e) => {
                        if (e.target.value !== row.identity) {
                          clearPendingField(row.id, "identity");
                          void patch(row, { identity: e.target.value });
                        }
                      }}
                      className="w-full bg-transparent px-3 py-2.5 font-mono text-xs outline-none focus:bg-[var(--elevated)]"
                    />
                    <button
                      onClick={() => { navigator.clipboard.writeText(row.identity); toast.success("Copied"); }}
                      className="px-2 text-[var(--muted-ink)] hover:text-[var(--ink)]"
                    >
                      <Copy className="size-3.5" />
                    </button>
                  </div>
                </td>
                <td className="border-l border-[var(--line)] p-0">
                  <div className="flex items-center">
                    {revealed[row.id] !== undefined ? (
                      <input
                        defaultValue={revealed[row.id]}
                        onChange={(e) => trackPending(row.id, "password", e.target.value)}
                        onBlur={async (e) => {
                          if (e.target.value !== revealed[row.id]) {
                            clearPendingField(row.id, "password");
                            const nextVal = e.target.value;
                            setRevealed((r) => ({ ...r, [row.id]: nextVal }));
                            await patch(row, { cipher: await encryptSecret(nextVal) });
                          }
                        }}
                        className="w-full bg-transparent px-3 py-2.5 font-mono text-xs outline-none focus:bg-[var(--elevated)]"
                      />
                    ) : (
                      <span className="w-full px-3 py-2.5 font-mono tracking-widest text-[var(--muted-ink)]">••••••••</span>
                    )}
                    <button onClick={() => toggleReveal(row)} className="px-2 text-[var(--muted-ink)] hover:text-[var(--ink)]">
                      {revealed[row.id] !== undefined ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </button>
                    <button onClick={() => copyPassword(row)} className="px-2 text-[var(--muted-ink)] hover:text-[var(--ink)]">
                      <Copy className="size-3.5" />
                    </button>
                  </div>
                </td>
                <td className="border-l border-[var(--line)] p-3 text-center">
                  <button
                    onClick={() => askDeleteRow(row)}
                    className="text-[var(--muted-ink)] hover:text-[var(--rust)]"
                    title="Delete entry"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-xs text-[var(--muted-ink)]">
                  No entries yet. Click "+ Row" to add one.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && !deletingRow && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base font-extrabold text-[var(--rust)]">
              Confirm Delete Vault Entry
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <p className="text-[var(--muted-ink)]">
              You are about to permanently delete <span className="font-bold text-[var(--ink)]">{deleteTarget?.title || "this entry"}</span>. Solve this addition to confirm:
            </p>
            <div className="rounded-[9px] border border-[var(--line-strong)] bg-[var(--paper-2)] px-4 py-3 text-center text-lg font-extrabold tabular-nums">
              {mathA} + {mathB} = ?
            </div>
            <input
              autoFocus
              type="number"
              value={mathInput}
              onChange={(e) => setMathInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && confirmDeleteRow()}
              placeholder="Enter the sum"
              className="w-full rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--ink)]"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingRow}
                onClick={() => setDeleteTarget(null)}
                className="rounded-[8px] border border-[var(--line-strong)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--paper-2)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingRow || Number(mathInput.trim()) !== mathA + mathB}
                onClick={confirmDeleteRow}
                className="rounded-[8px] bg-destructive px-3 py-1.5 text-xs font-bold text-destructive-foreground disabled:opacity-40"
              >
                {deletingRow ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

function Cell({ value, onDraft, onCommit }: { value: string; onDraft?: (v: string) => void; onCommit: (v: string) => void }) {
  return (
    <td className="border-l border-[var(--line)] first:border-l-0 p-0">
      <input
        defaultValue={value}
        onChange={(e) => onDraft?.(e.target.value)}
        onBlur={(e) => e.target.value !== value && onCommit(e.target.value)}
        className="w-full bg-transparent px-3 py-2.5 text-xs outline-none focus:bg-[var(--elevated)]"
      />
    </td>
  );
}
