import type { Grid, ImportSummary, Mode, PublicState, StateBundle, Video } from "../lib/types";

export const TOKEN_KEY = "tutotv:token";

export function getToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
export function setToken(token: string) {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* sem armazenamento */
  }
}
export function clearToken() {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* sem armazenamento */
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

const NETWORK_MESSAGE = "Não foi possível falar com o servidor da TutoTV. Verifique sua conexão e tente de novo.";

/**
 * Prefixo das rotas de API/WS (sem barra final): VITE_API_BASE_URL quando definido,
 * senão o BASE_URL do Vite ("/tutotv/" -> "/tutotv"; "/" -> "").
 */
export function getApiPrefix(
  apiBase: string | undefined = import.meta.env.VITE_API_BASE_URL as string | undefined,
  baseUrl: string = import.meta.env.BASE_URL,
): string {
  if (apiBase) return apiBase.replace(/\/+$/, "");
  const b = (baseUrl || "/").replace(/\/+$/, "");
  return b.startsWith("/") || b === "" ? b : `/${b}`;
}

async function request<T>(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const base = getApiPrefix();
  const { auth, ...rest } = init;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (rest.body) headers["Content-Type"] = "application/json";
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...rest, headers });
  } catch {
    throw new ApiError(NETWORK_MESSAGE);
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg =
      data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Erro inesperado do servidor (${res.status}).`;
    throw new ApiError(msg, res.status);
  }
  if (data === null || typeof data !== "object") throw new ApiError("Resposta inválida do servidor.", res.status);
  return data as T;
}

const json = (body: unknown) => JSON.stringify(body);

export interface FullState extends StateBundle {
  serverTimeMs: number;
  nowPlaying: unknown;
}

export const getState = () => request<FullState>("/api/state", { cache: "no-store" });

export const login = (pin: string) => request<{ token: string }>("/api/auth", { method: "POST", body: json({ pin }) });

export const control = (body: { mode?: Mode; muted?: boolean; sleepAfterCurrent?: boolean; videoExpanded?: boolean }) =>
  request<StateBundle>("/api/control", { method: "POST", body: json(body), auth: true });

export const skip = () => request<StateBundle>("/api/control/skip", { method: "POST", auth: true });

export const importVideos = (text: string, grid: Grid) =>
  request<ImportSummary>("/api/import", { method: "POST", body: json({ text, grid }), auth: true });

export const patchVideo = (id: number, enabled: boolean) =>
  request<StateBundle & { video: Video }>(`/api/videos/${id}`, { method: "PATCH", body: json({ enabled }), auth: true });

export const reorderVideos = (grid: Grid, ids: number[]) =>
  request<StateBundle>("/api/videos/reorder", { method: "PUT", body: json({ grid, ids }), auth: true });

export const deleteVideo = (id: number) => request<StateBundle>(`/api/videos/${id}`, { method: "DELETE", auth: true });

export interface SettingsPatch {
  dayStart?: string;
  nightStart?: string;
  sleepStart?: string;
  childName?: string;
  simulatedTimeIso?: string | null;
  showClock?: boolean;
  allowTouchExpand?: boolean;
}
export const saveSettings = (body: SettingsPatch) =>
  request<StateBundle>("/api/settings", { method: "PUT", body: json(body), auth: true });

export const changePin = (current: string, next: string) =>
  request<{ ok: true }>("/api/pin", { method: "PUT", body: json({ current, next }), auth: true });

export type { PublicState };
