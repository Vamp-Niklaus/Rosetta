import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  BookOpen, Calendar, ChevronDown, Code2, FolderTree, KeyRound,
  ListChecks, LogIn, LogOut, Menu, Moon, Search, Settings, Sun, X,
} from "lucide-react";
import { toast } from "sonner";
import { useEffect, useState, type ReactNode } from "react";
import { api, clearToken, getToken } from "@/lib/api";
import { cn } from "@/lib/utils";
import { CommandPalette } from "./CommandPalette";

const TABS = [
  { to: "/", label: "Rosetta", icon: BookOpen },
  { to: "/dsa", label: "DSA Sheet", icon: ListChecks },
  { to: "/algo", label: "Algo Sheet", icon: Code2 },
  { to: "/files", label: "Files & Links", icon: FolderTree },
  { to: "/vault", label: "Vault", icon: KeyRound },
  { to: "/journal", label: "Journal", icon: Calendar },
] as const;

let cachedUserEmail: string | null =
  typeof window !== "undefined" ? localStorage.getItem("crate_user_email") : null;

export function CrateIcon({ className = "size-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      className={className}
      stroke="currentColor"
      strokeWidth="6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polygon points="50,48 90,32 90,75 50,92" fill="currentColor" fillOpacity="0.22" />
      <polygon points="10,32 50,48 90,32 90,75 50,92 10,75" strokeWidth="7" />
      <line x1="50" y1="48" x2="50" y2="92" strokeWidth="7" />
      <polygon points="10,32 30,10 50,22 10,32" strokeWidth="6" fill="currentColor" fillOpacity="0.14" />
      <polygon points="90,32 70,10 50,22 90,32" strokeWidth="6" fill="currentColor" fillOpacity="0.14" />
    </svg>
  );
}

export function useTheme() {
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const saved = localStorage.getItem("crate_theme");
    if (saved) return saved === "dark";
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("crate_theme", dark ? "dark" : "light");
  }, [dark]);

  return { dark, setDark, toggle: () => setDark((d) => !d) };
}

export function AppShell({
  children,
  requireAuth = false,
  fullBleed = false,
  onToggleMobileDrawer,
  hasSidebar = false,
  onPickRosettaEntry,
}: {
  children: ReactNode;
  requireAuth?: boolean;
  fullBleed?: boolean;
  hasSidebar?: boolean;
  onToggleMobileDrawer?: () => void;
  onPickRosettaEntry?: (sectionSlug: string, entryId: string) => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { dark, toggle: toggleTheme } = useTheme();
  const [userEmail, setUserEmail] = useState<string | null>(cachedUserEmail);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const token = getToken();

  useEffect(() => {
    if (!token) {
      setUserEmail(null);
      return;
    }
    api.auth
      .me()
      .then((u) => {
        setUserEmail(u.email);
        cachedUserEmail = u.email;
        localStorage.setItem("crate_user_email", u.email);
      })
      .catch((err) => {
        if (err?.message === "Unauthorized") {
          clearToken();
          setUserEmail(null);
        }
      });
  }, [token]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const logout = async () => {
    await api.auth.logout().catch(() => {});
    clearToken();
    setUserEmail(null);
    toast.success("Signed out");
    if (requireAuth) navigate("/login");
  };

  const avatar = userEmail?.charAt(0).toUpperCase() ?? "U";

  return (
    <div className="min-h-screen flex flex-col bg-[var(--paper)] text-[var(--ink)]">
      {/* Topbar (54px sticky, inspired by designed-to-scale.vercel.app) */}
      <header className="sticky top-0 z-30 border-b border-[var(--line-strong)] bg-[var(--paper)]/95 backdrop-blur">
        <div className="mx-auto flex h-[54px] max-w-[1600px] items-center gap-2 px-3 sm:px-4">
          {/* Mobile/tablet sidebar toggle (when page has a sidebar) */}
          {hasSidebar && onToggleMobileDrawer && (
            <button
              onClick={onToggleMobileDrawer}
              className="lg:hidden grid size-8 shrink-0 place-items-center rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--ink)]"
              title="Toggle sidebar"
              aria-label="Toggle sidebar"
            >
              <Menu className="size-4" />
            </button>
          )}

          {/* Mobile/tablet navigation menu button — shown whenever desktop pills are collapsed */}
          <button
            onClick={() => setMobileNavOpen((v) => !v)}
            className="lg:hidden grid size-8 shrink-0 place-items-center rounded-[8px] border border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--ink)]"
            title="Navigation menu"
            aria-label="Navigation menu"
          >
            {mobileNavOpen ? <X className="size-4" /> : <Menu className="size-4" />}
          </button>

          {/* Brand */}
          <Link to="/" className="flex items-center gap-2 pr-1 shrink-0">
            <span className="grid size-8 place-items-center rounded-[8px] border-[1.5px] border-[var(--ink)] bg-[var(--sand)] text-[var(--ink)] shadow-[1.5px_2px_0_var(--drop)]">
              <CrateIcon className="size-[18px]" />
            </span>
            <span className="text-[16px] sm:text-[17px] font-extrabold tracking-tight text-[var(--ink)]">
              Punk<span className="highlighter">DB</span>
            </span>
          </Link>

          {/* Center Nav Pills — shown from lg: (1024px+) where all 6 fit cleanly with zero scrollbar */}
          <nav className="hidden lg:flex flex-1 items-center gap-1 xl:gap-1.5 py-1 min-w-0">
            {TABS.map((t) => {
              const active = pathname === t.to;
              return (
                <Link
                  key={t.to}
                  to={t.to}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[9px] px-2.5 xl:px-3 py-1 text-[12px] xl:text-[12.5px] font-semibold whitespace-nowrap transition-all shrink-0",
                    active
                      ? "btn-pop bg-[var(--green)] text-[var(--ink)] font-bold"
                      : "border border-transparent text-[var(--ink-2)] hover:border-[var(--line-strong)] hover:bg-[var(--elevated)]",
                  )}
                >
                  <t.icon className="size-3.5 shrink-0" />
                  {t.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex-1 lg:hidden" />

          {/* Right Controls: Search + Theme + Settings + Auth */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setSearchOpen(true)}
              className="flex h-8 items-center gap-2 rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2 sm:px-2.5 xl:w-48 text-xs text-[var(--muted-ink)] hover:border-[var(--ink)] transition-colors"
              title="Search (Ctrl+K)"
            >
              <Search className="size-3.5 shrink-0" />
              <span className="hidden xl:inline flex-1 text-left truncate">Search…</span>
              <kbd className="hidden sm:inline rounded border border-[var(--line-strong)] bg-[var(--paper)] px-1.5 py-0.5 text-[10px] font-bold">
                Ctrl K
              </kbd>
            </button>

            <button
              onClick={toggleTheme}
              className="grid size-8 place-items-center rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--ink)] hover:border-[var(--ink)] transition-colors"
              title={dark ? "Switch to light mode" : "Switch to dark mode"}
            >
              {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>

            <Link
              to="/settings"
              className={cn(
                "grid size-8 place-items-center rounded-[9px] border transition-colors",
                pathname === "/settings"
                  ? "btn-pop bg-[var(--green)] text-[var(--ink)]"
                  : "border-[var(--line-strong)] bg-[var(--elevated)] text-[var(--ink)] hover:border-[var(--ink)]",
              )}
              title="Settings"
            >
              <Settings className="size-4" />
            </Link>

            {token ? (
              <div className="relative">
                <button
                  onClick={() => setMenuOpen((o) => !o)}
                  className="flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--line-strong)] bg-[var(--elevated)] px-1.5 sm:px-2 text-xs font-semibold hover:border-[var(--ink)]"
                >
                  <span className="grid size-5 place-items-center rounded-full border border-[var(--ink)] bg-[var(--violet)] text-[10px] font-extrabold">
                    {avatar}
                  </span>
                  <span className="hidden xl:inline max-w-[110px] truncate text-[var(--ink-2)]">
                    {userEmail ?? "Account"}
                  </span>
                  <ChevronDown className="hidden sm:block size-3 text-[var(--muted-ink)]" />
                </button>

                {menuOpen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                    <div className="absolute right-0 z-20 mt-2 w-48 rounded-[12px] border-[1.5px] border-[var(--ink)] bg-[var(--sheet)] p-1 shadow-[var(--pop-shadow)]">
                      <div className="border-b border-[var(--line)] px-2.5 py-1.5 text-[11px] text-[var(--muted-ink)] truncate">
                        {userEmail}
                      </div>
                      <Link
                        to="/settings"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--paper-2)]"
                      >
                        <Settings className="size-3.5" /> Settings
                      </Link>
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          logout();
                        }}
                        className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-xs font-medium text-[var(--rust)] hover:bg-[var(--red)]/40"
                      >
                        <LogOut className="size-3.5" /> Sign Out
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <Link
                to="/login"
                className="btn-pop inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--green)] px-3 text-xs font-bold text-[var(--ink)]"
              >
                <LogIn className="size-3.5" />
                <span className="hidden sm:inline">Sign In</span>
              </Link>
            )}
          </div>
        </div>

        {/* Mobile & tablet navigation drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden border-t border-[var(--line)] bg-[var(--paper-2)] px-3 py-2.5 grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {TABS.map((t) => {
              const active = pathname === t.to;
              return (
                <Link
                  key={t.to}
                  to={t.to}
                  onClick={() => setMobileNavOpen(false)}
                  className={cn(
                    "flex items-center gap-2 rounded-[9px] px-3 py-2 text-xs font-semibold",
                    active ? "btn-pop bg-[var(--green)] font-bold" : "border border-[var(--line-strong)] bg-[var(--elevated)]",
                  )}
                >
                  <t.icon className="size-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </Link>
              );
            })}
          </div>
        )}
      </header>

      {/* Content */}
      {requireAuth && !token ? (
        <main className="mx-auto flex w-full max-w-lg flex-1 items-center justify-center px-4 py-12">
          <div className="paper-card w-full p-7 text-center">
            <span className="mx-auto mb-4 grid size-12 place-items-center rounded-[12px] border-[1.5px] border-[var(--ink)] bg-[var(--sand)] shadow-[var(--pop-shadow)]">
              <CrateIcon className="size-6" />
            </span>
            <h1 className="text-lg font-extrabold tracking-tight">Sign in to open your Workspace</h1>
            <p className="mt-2 text-xs leading-relaxed text-[var(--muted-ink)]">
              Your DSA Sheet, Algo Sheet, Files &amp; Links, Encrypted Vault, and Coding Journal are saved privately to your account.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              <Link
                to="/login"
                className="btn-pop inline-flex items-center gap-2 rounded-[10px] bg-[var(--green)] px-5 py-2 text-xs font-bold text-[var(--ink)]"
              >
                <LogIn className="size-3.5" /> Sign In / Register
              </Link>
              <Link
                to="/"
                className="inline-flex items-center gap-2 rounded-[10px] border border-[var(--line-strong)] bg-[var(--elevated)] px-4 py-2 text-xs font-semibold hover:border-[var(--ink)]"
              >
                Browse Public Rosetta
              </Link>
            </div>
          </div>
        </main>
      ) : fullBleed ? (
        <div className="flex-1 flex flex-col min-h-0">{children}</div>
      ) : (
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-4 sm:px-4 sm:py-6">{children}</main>
      )}

      <CommandPalette
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onPickRosettaEntry={onPickRosettaEntry}
      />
    </div>
  );
}
