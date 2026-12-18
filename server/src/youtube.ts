export const PLAYLIST_LIMIT = 50;

export type SkipReason = "not_embeddable" | "not_found" | "live_or_no_duration";

export const MESSAGES = {
  notFound: "Vídeo não encontrado, privado ou removido.",
  notEmbeddable:
    "Este vídeo tem incorporação desativada pelo criador e não pode ser exibido na TutoTV.",
  liveOrNoDuration: "Vídeos ao vivo ou sem duração definida não são suportados na grade.",
} as const;

export const SKIP_MESSAGES: Record<SkipReason, string> = {
  not_found: MESSAGES.notFound,
  not_embeddable: MESSAGES.notEmbeddable,
  live_or_no_duration: MESSAGES.liveOrNoDuration,
};

// ---------- URL ----------

export type ParsedYoutubeUrl =
  | { kind: "video"; id: string }
  | { kind: "playlist"; id: string }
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

export function parseYoutubeUrl(input: string): ParsedYoutubeUrl {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { kind: "invalid" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { kind: "invalid" };
  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) return { kind: "invalid" };

  const segments = url.pathname.split("/").filter(Boolean);
  const v = url.searchParams.get("v");
  const list = url.searchParams.get("list");

  if (host === "youtu.be") {
    if (segments.length === 1 && VIDEO_ID.test(segments[0])) {
      return { kind: "video", id: segments[0] };
    }
  } else if (segments.length === 1 && segments[0] === "watch" && v !== null) {
    if (VIDEO_ID.test(v)) return { kind: "video", id: v };
    return { kind: "invalid" };
  } else if (
    segments.length === 2 &&
    (segments[0] === "shorts" || segments[0] === "embed") &&
    VIDEO_ID.test(segments[1])
  ) {
    return { kind: "video", id: segments[1] };
  }

  if (list !== null && v === null && PLAYLIST_ID.test(list)) {
    return { kind: "playlist", id: list };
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
  /** null quando ausente/inválida. */
  durationSeconds: number | null;
  thumbnailUrl: string;
  embeddable: boolean;
  /** true quando é live/upcoming. */
  live: boolean;
}

export interface YoutubePlaylistPage {
  /** IDs dos vídeos na ordem da playlist (até 50). */
  videoIds: string[];
  /** Títulos conhecidos pela playlist (para itens ignorados). */
  titles: Record<string, string>;
  truncated: boolean;
}

export interface YoutubeClient {
  /** Retorna só os vídeos encontrados/acessíveis (ausentes = não encontrados). */
  getVideos(ids: string[]): Promise<YoutubeVideo[]>;
  /** null quando a playlist não existe ou é privada. */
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
const THUMB_ORDER = ["high", "medium", "default", "standard", "maxres"] as const;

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

  return {
    async getVideos(ids) {
      const unique = [...new Set(ids)];
      if (unique.length === 0) return [];
      const { status, body } = await call("videos", {
        part: "snippet,contentDetails,status",
        id: unique.join(","),
        maxResults: String(PLAYLIST_LIMIT),
      });
      if (status < 200 || status >= 300 || !body || !Array.isArray(body.items)) {
        throw new YoutubeApiError(`videos.list status ${status}`);
      }
      return body.items.map((item: any): YoutubeVideo => {
        const id: string = item.id;
        const thumbs = item.snippet?.thumbnails ?? {};
        let thumb = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
        for (const key of THUMB_ORDER) {
          if (typeof thumbs[key]?.url === "string") {
            thumb = thumbs[key].url;
            break;
          }
        }
        return {
          youtubeId: id,
          title: String(item.snippet?.title ?? ""),
          durationSeconds: parseIsoDuration(item.contentDetails?.duration),
          thumbnailUrl: thumb,
          embeddable: item.status?.embeddable !== false,
          live: (item.snippet?.liveBroadcastContent ?? "none") !== "none",
        };
      });
    },

    async getPlaylist(playlistId) {
      const { status, body } = await call("playlistItems", {
        part: "contentDetails,snippet",
        playlistId,
        maxResults: String(PLAYLIST_LIMIT),
      });
      if (status === 404) return null;
      if (status === 403) {
        const reason = (body as ApiErrorBody | null)?.error?.errors?.[0]?.reason;
        if (reason === "playlistForbidden" || reason === "playlistItemsNotAccessible") return null;
        throw new YoutubeApiError("playlistItems.list forbidden");
      }
      if (status < 200 || status >= 300 || !body || !Array.isArray(body.items)) {
        throw new YoutubeApiError(`playlistItems.list status ${status}`);
      }
      const videoIds: string[] = [];
      const titles: Record<string, string> = {};
      for (const item of body.items.slice(0, PLAYLIST_LIMIT)) {
        const id = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
        if (typeof id !== "string") continue;
        videoIds.push(id);
        if (typeof item.snippet?.title === "string") titles[id] = item.snippet.title;
      }
      return { videoIds, titles, truncated: !!body.nextPageToken };
    },
  };
}
