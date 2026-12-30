import { toast } from "sonner";

export function getBackendUrl(): string {
  if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
    const custom = localStorage.getItem("rosetta_api_url");
    if (custom) return custom.replace(/\/+$/, "");
  }
  return ((import.meta.env.VITE_API_URL as string) || "").replace(/\/+$/, "");
}

export function setBackendUrl(url: string) {
  if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
    const clean = url.trim().replace(/\/+$/, "");
    if (clean) localStorage.setItem("rosetta_api_url", clean);
    else localStorage.removeItem("rosetta_api_url");
  }
}

export const BACKEND_URL = getBackendUrl();
const apiBase = () => `${getBackendUrl()}/api/v1`;

// ---- Token helpers (Access Token in RAM, Refresh Token via HttpOnly Cookie / Native Fallback) ----

let _accessTokenInRam: string | null = null;
let _hasSessionHint: boolean =
  typeof window !== "undefined" && typeof localStorage !== "undefined"
    ? Boolean(localStorage.getItem("rosetta_has_session") || localStorage.getItem("refresh_token"))
    : false;

// Clean up any legacy access_token left in localStorage
if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
  localStorage.removeItem("access_token");
}

export function getToken(): string | null {
  return _accessTokenInRam;
}

export function hasSession(): boolean {
  return Boolean(_accessTokenInRam || _hasSessionHint);
}

export function getRefreshToken(): string | null {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return null;
  return localStorage.getItem("refresh_token");
}

export function setTokens(accessToken: string, refreshToken?: string) {
  _accessTokenInRam = accessToken;
  _hasSessionHint = true;
  if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
    localStorage.setItem("rosetta_has_session", "1");
    // Store refresh token only when needed for cross-origin/Capacitor mobile; web also gets HttpOnly cookie
    if (refreshToken) localStorage.setItem("refresh_token", refreshToken);
  }
}

export function clearToken() {
  _accessTokenInRam = null;
  _hasSessionHint = false;
  if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
    localStorage.removeItem("access_token");
    localStorage.removeItem("refresh_token");
    localStorage.removeItem("rosetta_has_session");
    localStorage.removeItem("crate_user_email");
    localStorage.removeItem("rosetta_vault_phrase");
    localStorage.removeItem("rosetta_vault_verifier");
    localStorage.removeItem("rosetta_sheet_cache_v1");
  }
}

let _refreshing: Promise<string | null> | null = null;

export async function tryRefresh(): Promise<string | null> {
  if (_refreshing) return _refreshing;
  _refreshing = (async () => {
    const rf = getRefreshToken();
    try {
      const res = await fetch(`${apiBase()}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: rf || undefined }),
        credentials: "include",
      });
      if (!res.ok) {
        clearToken();
        return null;
      }
      const data = await res.json();
      setTokens(data.access_token, data.refresh_token);
      return data.access_token as string;
    } catch {
      return null;
    }
  })().finally(() => {
    _refreshing = null;
  });
  return _refreshing;
}

export async function ensureAuthToken(): Promise<string | null> {
  if (_accessTokenInRam) return _accessTokenInRam;
  if (!_hasSessionHint) return null;
  return tryRefresh();
}

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  let token = getToken();
  if (!token && _hasSessionHint && !path.startsWith("/auth/")) {
    token = await ensureAuthToken();
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${apiBase()}${path}`, { ...init, headers, credentials: "include" });

  if (res.status === 401 && retry && (token || _hasSessionHint)) {
    const newToken = await tryRefresh();
    if (newToken) return request<T>(path, init, false);
    clearToken();
    throw new Error("Unauthorized");
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || err.error || "API error");
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

async function upload<T>(path: string, formData: FormData): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${apiBase()}${path}`, {
    method: "POST",
    body: formData,
    headers,
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || "Upload error");
  }
  return res.json();
}

export async function* streamChat(
  message: string,
  context: "dsa" | "algo",
  sessionId?: string | null,
  toolResult?: { tool_call_id: string; name: string; args: any; content: string },
): AsyncGenerator<any, void, unknown> {
  const token = getToken();
  const res = await fetch(`${apiBase()}/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, context, session_id: sessionId || undefined, tool_result: toolResult }),
    credentials: "include",
  });
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || "Chat unavailable");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        const s = line.slice(6);
        if (s === "[DONE]") return;
        try {
          yield JSON.parse(s);
        } catch {}
      }
    }
  }
}

export async function clearChatSession(sessionId: string) {
  return request<void>(`/chat/session/${sessionId}`, { method: "DELETE" });
}

// ---- Types ----------------------------------------------------------------

export type LangKey = "cpp" | "java" | "js" | "python" | "go";

export interface RosettaEntry {
  _id: string;
  section: string;
  title: string;
  note: string;
  code: Record<LangKey, string>;
  order: number;
}

export interface RosettaSection {
  _id: string;
  slug: string;
  title: string;
  order: number;
  entries: RosettaEntry[];
}

export interface RosettaSettings {
  langOrder: LangKey[];
  hiddenLangs: LangKey[];
}

export interface ProblemOut {
  id: string;
  category: string;
  subtopic: string;
  title: string;
  platform: string;
  practice_url: string;
  article_url: string;
  youtube_url: string;
  difficulty: string;
  status: string;
  starred: boolean;
  note: string;
  revision: string;
  order: number;
  algos: string[];
  deleted?: boolean;
  practice_links?: { platform: string; url: string }[];
  created_at: string;
}

export interface ProblemIn {
  category: string;
  subtopic: string;
  title: string;
  platform?: string;
  practice_url?: string;
  article_url?: string;
  youtube_url?: string;
  difficulty?: string;
  status?: string;
  starred?: boolean;
  note?: string;
  revision?: string;
  order?: number;
  algos?: string[];
  deleted?: boolean;
  practice_links?: { platform: string; url: string }[];
}

export interface FolderOut {
  id: string;
  parent_id: string | null;
  name: string;
  created_at: string;
}

export interface FileItemOut {
  id: string;
  folder_id: string | null;
  type: string;
  title: string;
  content: string;
  url: string;
  tags: string[];
  thumbnail_url?: string;
  favicon_url?: string;
  file_path: string | null;
  updated_at: string;
}

export interface FileItemIn {
  folder_id?: string | null;
  type?: string;
  title: string;
  content?: string;
  url?: string;
  tags?: string[];
  thumbnail_url?: string;
  favicon_url?: string;
}

export interface VaultRowOut {
  id: string;
  title: string;
  remark: string;
  identity: string;
  cipher: string;
  created_at: string;
}

export interface VaultRowIn {
  title?: string;
  remark?: string;
  identity?: string;
  cipher?: string;
}

export interface JournalEntryOut {
  id: string;
  date: string;
  content: string;
  problems_solved: number;
  mood: number;
  hours: number;
  updated_at: string;
}

export interface JournalEntryIn {
  content: string;
  problems_solved: number;
  mood: number;
  hours: number;
}

export interface AnnualEventOut {
  id: string;
  month: number;
  day: number;
  year: number | null;
  title: string;
  kind: string;
  note: string;
  created_at: string;
}

export interface AnnualEventIn {
  month: number;
  day: number;
  year?: number | null;
  title: string;
  kind?: string;
  note?: string;
}

export interface CategoryOut {
  id: string;
  name: string;
  created_at: string;
}

export interface SubtopicOut {
  id: string;
  category_id: string;
  name: string;
  created_at: string;
}

export interface UserProfile {
  id: string;
  email: string;
  is_verified: boolean;
  is_admin?: boolean;
  created_at: string;
}

// ---- API Namespaces -------------------------------------------------------

export interface SheetBootstrapOut {
  problems: ProblemOut[];
  trashed_problems: ProblemOut[];
  categories: CategoryOut[];
  subtopics: SubtopicOut[];
  ui_state: {
    active_mode: string;
    selected_category_dsa: string;
    selected_category_algo: string;
    collapsed_groups: Record<string, boolean>;
  };
}

export const api = {
  auth: {
    register: (email: string, password: string) =>
      request<{ access_token: string; refresh_token?: string }>("/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      }),
    login: (email: string, password: string) =>
      request<{ access_token: string; refresh_token?: string }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      }),
    logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
    me: () => request<UserProfile>("/auth/me"),
  },

  rosetta: {
    listSections: () => request<RosettaSection[]>("/rosetta/sections"),
    createSection: (title: string) =>
      request<RosettaSection>("/rosetta/sections", { method: "POST", body: JSON.stringify({ title }) }),
    renameSection: (id: string, title: string) =>
      request<RosettaSection>(`/rosetta/sections/${id}`, { method: "PUT", body: JSON.stringify({ title }) }),
    deleteSection: (id: string) =>
      request<{ ok: boolean }>(`/rosetta/sections/${id}`, { method: "DELETE" }),
    reorderSections: (ids: string[]) =>
      request<{ ok: boolean }>("/rosetta/sections/reorder", { method: "PUT", body: JSON.stringify({ ids }) }),

    createEntry: (body: { section: string; title: string; note: string; code: Record<string, string> }) =>
      request<RosettaEntry>("/rosetta/entries", { method: "POST", body: JSON.stringify(body) }),
    updateEntry: (id: string, body: { title?: string; note?: string; code?: Record<string, string> }) =>
      request<RosettaEntry>(`/rosetta/entries/${id}`, { method: "PUT", body: JSON.stringify(body) }),
    deleteEntry: (id: string) =>
      request<{ ok: boolean }>(`/rosetta/entries/${id}`, { method: "DELETE" }),
    reorderEntries: (items: Array<{ id: string; section: string; order: number }>) =>
      request<{ ok: boolean }>("/rosetta/entries/reorder", { method: "PUT", body: JSON.stringify({ items }) }),

    getSettings: () => request<RosettaSettings>("/rosetta/settings"),
    saveSettings: (body: RosettaSettings) =>
      request<RosettaSettings>("/rosetta/settings", { method: "PUT", body: JSON.stringify(body) }),
  },

  problems: {
    bootstrap: () => request<SheetBootstrapOut>("/problems/bootstrap"),
    list: (params?: { category?: string; status?: string; starred?: boolean; difficulty?: string; deleted?: boolean }) => {
      const q = new URLSearchParams();
      if (params?.category) q.set("category", params.category);
      if (params?.status) q.set("status", params.status);
      if (params?.starred !== undefined) q.set("starred", String(params.starred));
      if (params?.difficulty) q.set("difficulty", params.difficulty);
      if (params?.deleted !== undefined) q.set("deleted", String(params.deleted));
      return request<ProblemOut[]>(`/problems?${q}`);
    },
    create: (body: ProblemIn) =>
      request<ProblemOut>("/problems", { method: "POST", body: JSON.stringify(body) }),
    patch: (id: string | number, body: Partial<ProblemIn>) =>
      request<ProblemOut>(`/problems/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    delete: (id: string | number, permanent = false) =>
      request<void>(`/problems/${id}${permanent ? "?permanent=true" : ""}`, { method: "DELETE" }),
    restore: (id: string | number) =>
      request<ProblemOut>(`/problems/${id}/restore`, { method: "POST" }),
    deleteSection: (category: string) =>
      request<{ status: string }>(`/problems/section/${encodeURIComponent(category)}`, { method: "DELETE" }),
    deleteAll: () => request<{ status: string }>("/problems/all", { method: "DELETE" }),
    emptyTrash: () => request<{ status: string; deleted_count: number }>("/problems/empty-trash", { method: "POST" }),
    restoreAll: () => request<{ status: string }>("/problems/restore-all", { method: "POST" }),
    bulkStatus: (ids: (string | number)[], status: string) =>
      request<ProblemOut[]>("/problems/bulk-status", { method: "POST", body: JSON.stringify({ ids, status }) }),
    export: (fmt: "json" | "csv") => `${apiBase()}/problems/export?fmt=${fmt}`,
    sync: (problems: any[]) =>
      request<{ status: string; synced: number }>("/problems/sync", {
        method: "POST",
        body: JSON.stringify({ problems }),
      }),
    seed: (reset = false) =>
      request<{ status: string; seeded_count: number }>(`/problems/seed?reset=${reset}`, { method: "POST" }),
  },

  folders: {
    list: () => request<FolderOut[]>("/folders"),
    create: (name: string, parent_id?: string | null) =>
      request<FolderOut>("/folders", { method: "POST", body: JSON.stringify({ name, parent_id }) }),
    rename: (id: string, name: string, parent_id?: string | null) =>
      request<FolderOut>(`/folders/${id}`, { method: "PATCH", body: JSON.stringify({ name, parent_id }) }),
    delete: (id: string) => request<void>(`/folders/${id}`, { method: "DELETE" }),
  },

  items: {
    list: (folder_id?: string | null) => {
      const q = folder_id != null ? `?folder_id=${folder_id}` : "";
      return request<FileItemOut[]>(`/items${q}`);
    },
    create: (body: FileItemIn) =>
      request<FileItemOut>("/items", { method: "POST", body: JSON.stringify(body) }),
    patch: (id: string, body: Partial<FileItemIn>) =>
      request<FileItemOut>(`/items/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    delete: (id: string) => request<void>(`/items/${id}`, { method: "DELETE" }),
    upload: (file: File, folder_id?: string | null) => {
      const fd = new FormData();
      fd.append("file", file);
      if (folder_id != null) fd.append("folder_id", String(folder_id));
      return upload<FileItemOut>("/items/upload", fd);
    },
    downloadUrl: (id: string) => `${apiBase()}/items/${id}/download`,
    linkPreview: (url: string) =>
      request<{ thumbnail_url: string; favicon_url: string; title: string; video_count?: number }>(
        `/items/link-preview?url=${encodeURIComponent(url)}`,
      ),
  },

  vault: {
    list: () => request<VaultRowOut[]>("/vault"),
    create: (body: VaultRowIn) =>
      request<VaultRowOut>("/vault", { method: "POST", body: JSON.stringify(body) }),
    patch: (id: string, body: Partial<VaultRowIn>) =>
      request<VaultRowOut>(`/vault/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    delete: (id: string) => request<void>(`/vault/${id}`, { method: "DELETE" }),
    rekey: (items: Array<{ id: string; new_cipher: string }>) =>
      request<VaultRowOut[]>("/vault/rekey", { method: "POST", body: JSON.stringify({ items }) }),
  },

  journal: {
    list: () => request<JournalEntryOut[]>("/journal"),
    upsert: (date: string, body: JournalEntryIn) =>
      request<JournalEntryOut>(`/journal/${date}`, { method: "PUT", body: JSON.stringify(body) }),
    delete: (date: string) => request<void>(`/journal/${date}`, { method: "DELETE" }),
  },

  events: {
    list: () => request<AnnualEventOut[]>("/events"),
    create: (body: AnnualEventIn) =>
      request<AnnualEventOut>("/events", { method: "POST", body: JSON.stringify(body) }),
    patch: (id: string, body: Partial<AnnualEventIn>) =>
      request<AnnualEventOut>(`/events/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    delete: (id: string) => request<void>(`/events/${id}`, { method: "DELETE" }),
  },

  settings: {
    profile: () => request<UserProfile>("/settings/profile"),
    patchProfile: (email: string) =>
      request<UserProfile>("/settings/profile", { method: "PATCH", body: JSON.stringify({ email }) }),
    changePassword: (current_password: string, new_password: string) =>
      request<{ detail: string }>("/settings/password", {
        method: "PATCH",
        body: JSON.stringify({ current_password, new_password }),
      }),
    getUIState: () =>
      request<{ active_mode: string; selected_category_dsa: string; selected_category_algo: string; collapsed_groups: Record<string, boolean> }>("/settings/ui-state"),
    patchUIState: (body: { active_mode?: string; selected_category_dsa?: string; selected_category_algo?: string; collapsed_groups?: Record<string, boolean> }) =>
      request<{ active_mode: string; selected_category_dsa: string; selected_category_algo: string; collapsed_groups: Record<string, boolean> }>("/settings/ui-state", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },

  sections: {
    listCategories: () => request<CategoryOut[]>("/sections"),
    createCategory: (name: string) =>
      request<CategoryOut>("/sections", { method: "POST", body: JSON.stringify({ name }) }),
    renameCategory: (id: string, name: string) =>
      request<CategoryOut>(`/sections/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
    deleteCategory: (id: string) => request<void>(`/sections/${id}`, { method: "DELETE" }),

    listSubtopics: (category_id: string) => request<SubtopicOut[]>(`/sections/${category_id}/subtopics`),
    createSubtopic: (category_id: string, name: string) =>
      request<SubtopicOut>(`/sections/${category_id}/subtopics`, { method: "POST", body: JSON.stringify({ name }) }),
    renameSubtopic: (id: string, name: string) =>
      request<SubtopicOut>(`/sections/subtopics/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
    deleteSubtopic: (id: string) => request<void>(`/sections/subtopics/${id}`, { method: "DELETE" }),
  },

  chat: {
    sheetAssist: (data: {
      message: string;
      mode: "dsa" | "algo";
      categories: string[];
      subtopics: string[];
      algos: string[];
      titles: string[];
    }) =>
      request<{ reply: string; actions: any[] }>("/chat/sheet-assist", {
        method: "POST",
        body: JSON.stringify(data),
      }),
  },

  transcribe: (audioBlob: Blob, filename = "recording.webm") => {
    const fd = new FormData();
    fd.append("audio", audioBlob, filename);
    return upload<{ text: string; engine?: string }>("/transcribe", fd);
  },
};

export async function downloadFileItem(item: FileItemOut) {
  try {
    const isMd =
      item.type === "md" ||
      item.type === "note" ||
      (item.title && (item.title.endsWith(".md") || item.title.endsWith(".txt")));
    const isLink = item.type === "link";

    if (isMd) {
      const formattedDate = item.updated_at ? new Date(item.updated_at).toLocaleString() : new Date().toLocaleString();
      const textContent = `Title: ${item.title}\nDate: ${formattedDate}\nContent:\n${item.content || ""}`;
      const blob = new Blob([textContent], { type: "text/plain;charset=utf-8" });
      const filename =
        item.title.endsWith(".txt") || item.title.endsWith(".md")
          ? item.title
          : `${item.title.replaceAll(/[^a-zA-Z0-9_-]/g, "_")}.txt`;
      triggerBlobDownload(blob, filename);
      toast.success("Note downloaded");
      return;
    }

    if (isLink) {
      const textContent = `Title: ${item.title}\nURL: ${item.url}\nRemark: ${item.content || "N/A"}`;
      const blob = new Blob([textContent], { type: "text/plain;charset=utf-8" });
      triggerBlobDownload(blob, `${item.title.replaceAll(/[^a-zA-Z0-9_-]/g, "_")}_link.txt`);
      toast.success("Link downloaded");
      return;
    }

    const token = getToken();
    const res = await fetch(api.items.downloadUrl(item.id), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const blob = await res.blob();
    triggerBlobDownload(blob, item.title || "download");
    toast.success("File downloaded");
  } catch (err: any) {
    toast.error(err.message || "Failed to download item");
  }
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
