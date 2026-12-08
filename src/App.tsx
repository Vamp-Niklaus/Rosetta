import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import { RosettaPage } from "./pages/RosettaPage";
import { DsaPage } from "./pages/DsaPage";
import { AlgoPage } from "./pages/AlgoPage";
import { FilesPage } from "./pages/FilesPage";
import { VaultPage } from "./pages/VaultPage";
import { JournalPage } from "./pages/JournalPage";
import { SettingsPage } from "./pages/SettingsPage";
import { LoginPage } from "./pages/LoginPage";
import { api, ensureAuthToken, getToken, hasSession } from "./lib/api";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 15,
      gcTime: 1000 * 60 * 60,
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function AuthBootstrap({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(() => !hasSession() || Boolean(getToken()));

  useEffect(() => {
    if (ready) return;
    let alive = true;
    ensureAuthToken().finally(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [ready]);

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--paper)] text-[var(--muted-ink)] text-xs font-medium">
        Loading workspace…
      </div>
    );
  }
  return <>{children}</>;
}

function ShareHandler() {
  const navigate = useNavigate();
  const qc = useQueryClient();

  useEffect(() => {
    const processShare = async (rawPayload?: { text?: string; subject?: string } | null) => {
      let payload = rawPayload;
      if (!payload) {
        const stored = localStorage.getItem("rosetta_pending_share");
        if (!stored) return;
        try {
          payload = JSON.parse(stored);
        } catch {
          localStorage.removeItem("rosetta_pending_share");
          return;
        }
      }
      const text = (payload?.text || "").trim();
      const subject = (payload?.subject || "").trim();
      if (!text) {
        localStorage.removeItem("rosetta_pending_share");
        return;
      }

      if (!getToken()) {
        // Keep pending share until user signs in
        localStorage.setItem("rosetta_pending_share", JSON.stringify({ text, subject }));
        navigate("/login");
        return;
      }

      localStorage.removeItem("rosetta_pending_share");
      const urlMatch = /(https?:\/\/[^\s]+)/i.exec(text);
      try {
        if (urlMatch) {
          const url = urlMatch[1];
          let domain = url;
          try {
            domain = new URL(url).hostname.replace(/^www\./i, "");
          } catch {}
          const leftover = text.replace(url, "").trim();
          const remark = leftover || (subject && subject !== url ? subject : "");
          await api.items.create({
            folder_id: null,
            type: "link",
            title: domain,
            url,
            content: remark,
          });
          toast.success(`Saved ${domain} to Files root`);
        } else {
          await api.items.create({
            folder_id: null,
            type: "note",
            title: subject || "Shared Note",
            content: text,
          });
          toast.success("Saved shared note to Files root");
        }
        await qc.invalidateQueries({ queryKey: ["items"] });
        navigate("/files");
      } catch (err: any) {
        toast.error(err?.message || "Failed to save shared item");
      }
    };

    void processShare();
    const onShare = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      void processShare(detail);
    };
    window.addEventListener("rosetta-share", onShare);
    return () => window.removeEventListener("rosetta-share", onShare);
  }, [navigate, qc]);

  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthBootstrap>
          <ShareHandler />
          <Routes>
            <Route path="/" element={<RosettaPage />} />
            <Route path="/dsa" element={<DsaPage />} />
            <Route path="/algo" element={<AlgoPage />} />
            <Route path="/files" element={<FilesPage />} />
            <Route path="/vault" element={<VaultPage />} />
            <Route path="/journal" element={<JournalPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthBootstrap>
      </BrowserRouter>
      <Toaster position="bottom-right" />
    </QueryClientProvider>
  );
}
