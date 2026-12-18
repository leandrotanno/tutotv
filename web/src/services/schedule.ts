export interface ScheduleItem {
  id: number;
  youtubeId: string;
  title: string;
  durationSeconds: number;
  thumbnailUrl: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleResponse {
  items: ScheduleItem[];
  totalDurationSeconds: number;
}

export interface SkippedItem {
  youtubeId: string;
  title: string;
  reason: "not_embeddable" | "not_found" | "live_or_no_duration";
  message: string;
}

export interface ImportResponse {
  sourceType: "video" | "playlist";
  imported: ScheduleItem[];
  skipped: SkippedItem[];
  truncated: boolean;
  limit: number;
}

export class ApiError extends Error {}

const NETWORK_MESSAGE = "Não foi possível falar com o servidor da TutoTV. Verifique sua conexão e tente de novo.";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = import.meta.env.VITE_API_BASE_URL ?? "";
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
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
    throw new ApiError(msg);
  }
  if (data === null || typeof data !== "object") {
    throw new ApiError("Resposta inválida do servidor.");
  }
  return data as T;
}

export const getSchedule = () => request<ScheduleResponse>("/api/schedule");

export const importSchedule = (url: string) =>
  request<ImportResponse>("/api/schedule/import", {
    method: "POST",
    body: JSON.stringify({ url }),
  });

export const reorderSchedule = (ids: number[]) =>
  request<ScheduleResponse>("/api/schedule/reorder", {
    method: "PUT",
    body: JSON.stringify({ ids }),
  });

export const removeScheduleItem = (id: number) =>
  request<ScheduleResponse>(`/api/schedule/${id}`, { method: "DELETE" });
