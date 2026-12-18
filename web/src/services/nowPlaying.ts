import type { ScheduleItem } from "./schedule";

export const CACHE_KEY = "tutotv:last-schedule:v1";

export interface NowPlayingData {
  items: ScheduleItem[];
  totalDurationSeconds: number;
  clockOffsetMs: number;
  /** "network" = resposta fresca do servidor; "cache" = cache offline. */
  source: "network" | "cache";
}

interface CachedSchedule {
  items: ScheduleItem[];
  totalDurationSeconds: number;
  clockOffsetMs: number;
  savedAtMs: number;
}

export class NowPlayingError extends Error {}

const ERROR_MESSAGE = "Não foi possível sintonizar a TutoTV. Verifique a conexão e tente de novo.";

function readCache(): CachedSchedule | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Partial<CachedSchedule> | null;
    if (
      c &&
      Array.isArray(c.items) &&
      c.items.length > 0 &&
      typeof c.totalDurationSeconds === "number" &&
      typeof c.clockOffsetMs === "number" &&
      Number.isFinite(c.clockOffsetMs)
    ) {
      return c as CachedSchedule;
    }
  } catch {
    /* cache corrompido: ignora */
  }
  return null;
}

function writeCache(c: CachedSchedule) {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    /* sem espaço/permissão: segue sem cache */
  }
}

async function fetchFresh(): Promise<NowPlayingData> {
  const base = import.meta.env.VITE_API_BASE_URL ?? "";
  const res = await fetch(`${base}/api/now-playing`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new NowPlayingError(`HTTP ${res.status}`);
  const data = (await res.json()) as Record<string, unknown> | null;
  if (
    !data ||
    typeof data !== "object" ||
    !Array.isArray(data.items) ||
    typeof data.serverTimeMs !== "number" ||
    typeof data.totalDurationSeconds !== "number"
  ) {
    throw new NowPlayingError("Resposta inválida");
  }
  const clockOffsetMs = data.serverTimeMs - Date.now();
  const items = data.items as ScheduleItem[];
  writeCache({ items, totalDurationSeconds: data.totalDurationSeconds, clockOffsetMs, savedAtMs: Date.now() });
  return { items, totalDurationSeconds: data.totalDurationSeconds, clockOffsetMs, source: "network" };
}

/** GET /api/now-playing; em falha usa o cache offline (se houver itens) ou lança. */
export async function fetchNowPlaying(): Promise<NowPlayingData> {
  try {
    return await fetchFresh();
  } catch {
    const cache = readCache();
    if (cache) {
      return {
        items: cache.items,
        totalDurationSeconds: cache.totalDurationSeconds,
        clockOffsetMs: cache.clockOffsetMs,
        source: "cache",
      };
    }
    throw new NowPlayingError(ERROR_MESSAGE);
  }
}
