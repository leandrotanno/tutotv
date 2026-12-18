export const PLAYLIST_LIMIT = 500;
export const BATCH_SIZE = 50;

// ---------- URL ----------

export type ParsedYoutubeToken =
  | { kind: "video"; id: string; mix: boolean }
  | { kind: "playlist"; id: string }
  | { kind: "mix" }
  | { kind: "channelLive" }
  | { kind: "invalid" };

const ALLOWED_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Separa texto livre em tokens (linha, espaço ou vírgula). */
export function splitTokens(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}

/** Interpreta um link/ID. `list=RD...` (mix) é ignorada e marcada em `mix`. */
export function parseYoutubeToken(input: string): ParsedYoutubeToken {
  const raw = input.trim();
  if (VIDEO_ID.test(raw)) return { kind: "video", id: raw, mix: false };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { kind: "invalid" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { kind: "invalid" };
  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) return { kind: "invalid" };

  const segments = url.pathname.split("/").filter(Boolean);
  const v = url.searchParams.get("v");
  const list = url.searchParams.get("list");
  const isMix = list !== null && /^RD/i.test(list);

  const last = segments[segments.length - 1];
  if (
    host !== "youtu.be" &&
    last === "live" &&
    segments.length >= 2 &&
    (segments[0].startsWith("@") || ["channel", "c", "user"].includes(segments[0]))
  ) {
    return { kind: "channelLive" };
  }

  let id: string | null = null;
  if (host === "youtu.be") {
    if (segments.length === 1 && VIDEO_ID.test(segments[0])) id = segments[0];
  } else if (segments.length === 1 && segments[0] === "watch" && v !== null) {
    if (!VIDEO_ID.test(v)) return { kind: "invalid" };
    id = v;
  } else if (
    segments.length === 2 &&
    ["shorts", "embed", "live", "v"].includes(segments[0]) &&
    VIDEO_ID.test(segments[1])
  ) {
    id = segments[1];
  }
  if (id) return { kind: "video", id, mix: isMix };
  if (list !== null && v === null) {
    if (isMix) return { kind: "mix" };
    if (segments[0] === "playlist" && PLAYLIST_ID.test(list)) return { kind: "playlist", id: list };
  }
  return { kind: "invalid" };
}

// ---------- Duração ----------

/** Converte duração ISO-8601 (ex.: PT1H2M3S) em segundos; null se inválida. */
export function parseIsoDuration(value: string | undefined | null): number | null {
  if (!value) return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!m || value === "P" || value.endsWith("T")) return null;
  const [, d, h, min, s] = m;
  return (
    Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0)
  );
}


// ---------- Cliente ----------

export interface YoutubeVideo {
  youtubeId: string;
  title: string;
  channelTitle: string;
  /** null quando ausente/inválida. */
  durationSeconds: number | null;
  thumbnailUrl: string;
  embeddable: boolean;
  /** true quando o vídeo é privado. */
  private: boolean;
  /** true quando é live/upcoming ou duração PT0S/P0D. */
  live: boolean;
}

export interface YoutubePlaylistPage {
  /** IDs dos vídeos na ordem da playlist (até 500). */
  videoIds: string[];
  /** Títulos conhecidos pela playlist. */
  titles: Record<string, string>;
  /** Título da playlist (playlists.list); null quando indisponível. */
  playlistTitle: string | null;
  /** true quando a playlist tinha mais itens que o limite. */
  truncated: boolean;
}

export interface YoutubeClient {
  /** Retorna só os vídeos encontrados/acessíveis (ausentes = não encontrados). Lotes de 50. */
  getVideos(ids: string[]): Promise<YoutubeVideo[]>;
  /** null quando a playlist não existe ou é privada. Pagina de 50 em 50 até 500 itens. */
  getPlaylist(playlistId: string): Promise<YoutubePlaylistPage | null>;
}

/** Falha de rede, cota ou erro inesperado da API. Mensagem nunca contém a chave. */
export class YoutubeApiError extends Error {
  constructor(message = "YouTube API error") {
    super(message);
    this.name = "YoutubeApiError";
  }
}

type Fetcher = (input: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const API_BASE = "https://www.googleapis.com/youtube/v3";
const THUMB_ORDER = ["medium", "high", "default"] as const;

interface ApiErrorBody {
  error?: { errors?: Array<{ reason?: string }> };
}

export function createYoutubeClient(apiKey: string, fetcher: Fetcher = fetch as Fetcher): YoutubeClient {
  async function call(
    path: string,
    params: Record<string, string>,
  ): Promise<{ status: number; body: any }> {
    const url = `${API_BASE}/${path}?${new URLSearchParams({ ...params, key: apiKey }).toString()}`;
    let res;
    try {
      res = await fetcher(url, { signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new YoutubeApiError("network error");
    }
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      /* corpo inválido tratado abaixo */
    }
    return { status: res.status, body };
  }

  function toVideo(item: any): YoutubeVideo {
    const id: string = item.id;
    const thumbs = item.snippet?.thumbnails ?? {};
    let thumb = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    for (const key of THUMB_ORDER) {
      if (typeof thumbs[key]?.url === "string") {
        thumb = thumbs[key].url;
        break;
      }
    }
    const durationSeconds = parseIsoDuration(item.contentDetails?.duration);
    const broadcast = item.snippet?.liveBroadcastContent ?? "none";
    return {
      youtubeId: id,
      title: String(item.snippet?.title ?? ""),
      channelTitle: String(item.snippet?.channelTitle ?? ""),
      durationSeconds,
      thumbnailUrl: thumb,
      embeddable: item.status?.embeddable !== false,
      private: item.status?.privacyStatus === "private",
      live: broadcast === "live" || broadcast === "upcoming" || durationSeconds === 0,
    };
  }

  return {
    async getVideos(ids) {
      const unique = [...new Set(ids)];
      const out: YoutubeVideo[] = [];
      for (let i = 0; i < unique.length; i += BATCH_SIZE) {
        const batch = unique.slice(i, i + BATCH_SIZE);
        const { status, body } = await call("videos", {
          part: "snippet,contentDetails,status",
          id: batch.join(","),
          maxResults: String(BATCH_SIZE),
        });
        if (status < 200 || status >= 300 || !body || !Array.isArray(body.items)) {
          throw new YoutubeApiError(`videos.list status ${status}`);
        }
        for (const item of body.items) if (typeof item?.id === "string") out.push(toVideo(item));
      }
      return out;
    },

    async getPlaylist(playlistId) {
      const videoIds: string[] = [];
      const titles: Record<string, string> = {};
      let pageToken: string | undefined;
      let truncated = false;
      for (let page = 0; page < PLAYLIST_LIMIT / BATCH_SIZE + 1; page++) {
        const params: Record<string, string> = {
          part: "contentDetails,snippet",
          playlistId,
          maxResults: String(BATCH_SIZE),
        };
        if (pageToken) params.pageToken = pageToken;
        const { status, body } = await call("playlistItems", params);
        if (status === 404) return null;
        if (status === 403) {
          const reason = (body as ApiErrorBody | null)?.error?.errors?.[0]?.reason;
          if (reason === "playlistForbidden" || reason === "playlistItemsNotAccessible") return null;
          throw new YoutubeApiError("playlistItems.list forbidden");
        }
        if (status < 200 || status >= 300 || !body || !Array.isArray(body.items)) {
          throw new YoutubeApiError(`playlistItems.list status ${status}`);
        }
        for (const item of body.items) {
          const id = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
          if (typeof id !== "string") continue;
          if (videoIds.length >= PLAYLIST_LIMIT) {
            truncated = true;
            break;
          }
          videoIds.push(id);
          if (typeof item.snippet?.title === "string") titles[id] = item.snippet.title;
        }
        pageToken = typeof body.nextPageToken === "string" ? body.nextPageToken : undefined;
        if (!pageToken) break;
        if (videoIds.length >= PLAYLIST_LIMIT) {
          truncated = true;
          break;
        }
      }
      let playlistTitle: string | null = null;
      try {
        const { status, body } = await call("playlists", { part: "snippet", id: playlistId });
        const t = status >= 200 && status < 300 ? body?.items?.[0]?.snippet?.title : null;
        if (typeof t === "string" && t.trim() !== "") playlistTitle = t;
      } catch {
        /* título é opcional: fallback para null */
      }
      return { videoIds, titles, playlistTitle, truncated };
    },
  };
}
