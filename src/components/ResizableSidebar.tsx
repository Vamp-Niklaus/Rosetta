import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";

export function ResizableSidebar({
  storageKey = "rosetta_sidebar_w",
  defaultWidth = 296,
  minWidth = 220,
  maxWidth = 480,
  drawerOpen,
  onCloseDrawer,
  children,
}: {
  storageKey?: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  children: ReactNode;
}) {
  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (saved >= minWidth && saved <= maxWidth) return saved;
    } catch {}
    return defaultWidth;
  });

  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: PointerEvent) => {
      const next = Math.max(minWidth, Math.min(maxWidth, e.clientX));
      setWidth(next);
    };
    const onUp = () => {
      setResizing(false);
      localStorage.setItem(storageKey, String(width));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [resizing, width, minWidth, maxWidth, storageKey]);

  return (
    <>
      {/* Desktop Resizable Sidebar */}
      <aside
        style={{ width }}
        className="hidden lg:flex relative shrink-0 border-r border-[var(--line-strong)] bg-[var(--paper)] h-[calc(100vh-55px)] sticky top-[55px] flex-col"
      >
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
        {/* Drag-to-resize handle */}
        <div
          onPointerDown={(e) => {
            e.preventDefault();
            setResizing(true);
          }}
          title="Drag to resize sidebar"
          className={`group absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize z-10 flex items-center justify-center transition-colors ${
            resizing ? "bg-[var(--green-3)]" : "hover:bg-[var(--green-2)]"
          }`}
        >
          <span className="h-8 w-0.5 rounded-full bg-[var(--line-strong)] group-hover:bg-[var(--ink)]" />
        </div>
      </aside>

      {/* Mobile Slide-Out Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onCloseDrawer} />
          <div className="relative z-10 flex h-full w-[min(320px,88vw)] flex-col border-r-[1.5px] border-[var(--ink)] bg-[var(--paper)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-3.5 py-2.5">
              <span className="text-sm font-extrabold">Navigation</span>
              <button
                onClick={onCloseDrawer}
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
                  onClick={onCloseDrawer}
                  className="rounded-[7px] border border-[var(--line-strong)] bg-[var(--elevated)] px-2.5 py-1.5 text-center text-xs font-semibold"
                >
                  {n.label}
                </Link>
              ))}
            </div>
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">{children}</div>
          </div>
        </div>
      )}
    </>
  );
}
