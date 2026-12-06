import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { RosettaPage } from "./pages/RosettaPage";
import { DsaPage } from "./pages/DsaPage";
import { AlgoPage } from "./pages/AlgoPage";
import { FilesPage } from "./pages/FilesPage";
import { VaultPage } from "./pages/VaultPage";
import { JournalPage } from "./pages/JournalPage";
import { SettingsPage } from "./pages/SettingsPage";
import { LoginPage } from "./pages/LoginPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 10,
      retry: 1,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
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
      </BrowserRouter>
      <Toaster position="bottom-right" />
    </QueryClientProvider>
  );
}
