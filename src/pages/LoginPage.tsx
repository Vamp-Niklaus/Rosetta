import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff, Globe, Loader2, Lock, Mail } from "lucide-react";
import { toast } from "sonner";
import { CrateIcon, useTheme } from "@/components/AppShell";
import { api, getBackendUrl, setBackendUrl, setTokens } from "@/lib/api";

export function LoginPage() {
  useTheme();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const isCapacitor = typeof window !== "undefined" && (window as any).Capacitor?.isNativePlatform?.();
  const [showServer, setShowServer] = useState(() => Boolean(isCapacitor && !getBackendUrl()));
  const [serverUrl, setServerUrl] = useState(() => getBackendUrl());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    if (showServer || serverUrl) {
      setBackendUrl(serverUrl);
    }
    setLoading(true);
    try {
      const res =
        mode === "login"
          ? await api.auth.login(email, password)
          : await api.auth.register(email, password);
      setTokens(res.access_token, res.refresh_token);
      qc.clear();
      toast.success(mode === "login" ? "Welcome back!" : "Account created!");
      navigate("/dsa");
    } catch (err: any) {
      toast.error(err.message || "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen paper-grid flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <Link to="/" className="inline-flex flex-col items-center">
            <span className="mb-3 grid size-14 place-items-center rounded-[14px] border-[1.5px] border-[var(--ink)] bg-[var(--sand)] shadow-[var(--pop-shadow)]">
              <CrateIcon className="size-8" />
            </span>
            <span className="text-2xl font-extrabold tracking-tight">
              Rose<span className="highlighter">tta</span>
            </span>
          </Link>
          <p className="mt-1 text-xs text-[var(--muted-ink)]">
            Syntax Book, DSA Sheet, Files &amp; Vault
          </p>
        </div>

        <div className="paper-card p-6">
          <div className="mb-5 flex rounded-[9px] border border-[var(--line-strong)] bg-[var(--paper-2)] p-1">
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`flex-1 rounded-[7px] py-1.5 text-xs font-bold transition-all ${
                  mode === m ? "btn-pop bg-[var(--green)]" : "text-[var(--muted-ink)]"
                }`}
              >
                {m === "login" ? "Sign In" : "Register"}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-3.5">
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-ink)]" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                required
                className="w-full rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] py-2.5 pl-9 pr-3 text-xs outline-none focus:border-[var(--ink)]"
              />
            </div>

            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-ink)]" />
              <input
                type={showPass ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                required
                className="w-full rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] py-2.5 pl-9 pr-10 text-xs outline-none focus:border-[var(--ink)]"
              />
              <button
                type="button"
                onClick={() => setShowPass((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--muted-ink)] hover:text-[var(--ink)]"
              >
                {showPass ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-pop flex w-full items-center justify-center gap-2 rounded-[9px] bg-[var(--green)] py-2.5 text-xs font-extrabold disabled:opacity-50"
            >
              {loading ? <Loader2 className="size-4 animate-spin" /> : <><span>{mode === "login" ? "Sign In" : "Create Account"}</span><ArrowRight className="size-4" /></>}
            </button>

            {showServer ? (
              <div className="pt-1">
                <div className="relative">
                  <Globe className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-ink)]" />
                  <input
                    type="url"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://your-rosetta-server.onrender.com"
                    className="w-full rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] py-2 pl-9 pr-3 text-xs outline-none focus:border-[var(--ink)]"
                  />
                </div>
                <p className="mt-1 text-[10px] text-[var(--muted-ink)]">Backend API URL (saved on device)</p>
              </div>
            ) : (
              <div className="text-right">
                <button
                  type="button"
                  onClick={() => setShowServer(true)}
                  className="text-[10px] font-semibold text-[var(--muted-ink)] hover:text-[var(--ink)]"
                >
                  Server URL
                </button>
              </div>
            )}
          </form>

          <div className="mt-4 text-center">
            <Link to="/" className="text-[11px] font-semibold text-[var(--muted-ink)] hover:text-[var(--ink)] hover:underline">
              ← Continue browsing public Rosetta syntax book
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
