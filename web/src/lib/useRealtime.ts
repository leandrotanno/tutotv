import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, clearToken, getApiPrefix, getState } from "../services/api";
import type { NowPlayingStatus, PublicState, StateBundle, Video } from "./types";

export const STATE_CACHE_KEY = "tutotv:state-cache:v1";
export const MAX_BACKOFF_MS = 30_000;
const BASE_BACKOFF_MS = 1000;

export type RealtimeRole = "player" | "admin";

interface Options {
  role: RealtimeRole;
  token?: string | null;
  /** Chamado quando o servidor recusa o token (WS 4401). O token já foi limpo. */
  onUnauthorized?: () => void;
}

export type ClientMessage =
  | { type: "status"; now: NowPlayingStatus | null }
  | { type: "ended"; youtubeId: string }
  | { type: "embedError"; youtubeId: string; code: number }
  | { type: "videoExpanded"; expanded: boolean };

interface Cached {
  state: PublicState;
  videos: Video[];
  clockOffsetMs: number;
}

function readCache(): Cached | null {
  try {
    const raw = window.localStorage.getItem(STATE_CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Partial<Cached> | null;
    if (c && c.state && typeof c.state === "object" && Array.isArray(c.videos) && Number.isFinite(c.clockOffsetMs)) {
      return c as Cached;
    }
  } catch {
    /* cache corrompido */
  }
  return null;
}

function writeCache(c: Cached) {
  try {
    window.localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(c));
  } catch {
    /* sem espaço */
  }
}

export function backoffDelay(attempt: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt);
}

export function buildWsUrl(
  role: RealtimeRole,
  token?: string | null,
  apiBase: string | undefined = import.meta.env.VITE_API_BASE_URL as string | undefined,
  baseUrl: string = import.meta.env.BASE_URL,
): string {
  const prefix = getApiPrefix(apiBase, baseUrl);
  let root: string;
  if (apiBase) root = prefix.replace(/^http/, "ws");
  else root = `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}${prefix}`;
  const q = role === "admin" ? `role=admin&token=${encodeURIComponent(token ?? "")}` : "role=player";
  return `${root}/ws?${q}`;
}

export type RealtimeStatus = "loading" | "error" | "ready";

export function useRealtime({ role, token, onUnauthorized }: Options) {
  const [status, setStatus] = useState<RealtimeStatus>("loading");
  const [error, setError] = useState("");
  const [data, setData] = useState<{ state: PublicState; videos: Video[] } | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [connected, setConnected] = useState(false);
  const [online, setOnline] = useState(false);
  const [now, setNow] = useState<NowPlayingStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  const socketRef = useRef<WebSocket | null>(null);
  const versionRef = useRef(-1);
  const unauthorizedRef = useRef(onUnauthorized);
  unauthorizedRef.current = onUnauthorized;

  const apply = useCallback(
    (bundle: StateBundle, serverTimeMs?: number) => {
      const t = serverTimeMs ?? bundle.serverTimeMs;
      const offset = typeof t === "number" ? t - Date.now() : undefined;
      if (bundle.state.version < versionRef.current) return;
      versionRef.current = bundle.state.version;
      setData({ state: bundle.state, videos: bundle.videos });
      if (offset !== undefined) setClockOffsetMs(offset);
      setStatus("ready");
      setError("");
      if (role === "player") {
        writeCache({ state: bundle.state, videos: bundle.videos, clockOffsetMs: offset ?? 0 });
      }
    },
    [role],
  );
  const applyRef = useRef(apply);
  applyRef.current = apply;

  // Carga inicial via HTTP (com cache offline para o player).
  useEffect(() => {
    let alive = true;
    setStatus("loading");
    getState().then(
      (r) => {
        if (alive) applyRef.current(r, r.serverTimeMs);
      },
      (e) => {
        if (!alive) return;
        const cached = role === "player" ? readCache() : null;
        if (cached) {
          versionRef.current = cached.state.version;
          setData({ state: cached.state, videos: cached.videos });
          setClockOffsetMs(cached.clockOffsetMs);
          setStatus("ready");
        } else {
          setError(e instanceof ApiError ? e.message : "Sem sinal.");
          setStatus("error");
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [role, attempt]);

  // WebSocket com reconexão exponencial.
  useEffect(() => {
    if (role === "admin" && !token) return;
    let closed = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(buildWsUrl(role, token));
      } catch {
        timer = setTimeout(connect, backoffDelay(tries++));
        return;
      }
      socketRef.current = ws;
      ws.onopen = () => {
        tries = 0;
        setConnected(true);
      };
      ws.onmessage = (ev) => {
        let msg: Record<string, unknown> | null = null;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "state" && msg.state && Array.isArray(msg.videos)) {
          applyRef.current(
            { state: msg.state as PublicState, videos: msg.videos as Video[] },
            typeof msg.serverTimeMs === "number" ? msg.serverTimeMs : undefined,
          );
        } else if (msg.type === "status") {
          setOnline(Boolean(msg.online));
          setNow((msg.now as NowPlayingStatus | null) ?? null);
        }
      };
      ws.onclose = (ev) => {
        if (socketRef.current === ws) socketRef.current = null;
        setConnected(false);
        if (closed) return;
        if (ev.code === 4401) {
          closed = true;
          clearToken();
          unauthorizedRef.current?.();
          return;
        }
        timer = setTimeout(connect, backoffDelay(tries++));
      };
      ws.onerror = () => {
        /* o onclose cuida da reconexão */
      };
    };
    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      const ws = socketRef.current;
      socketRef.current = null;
      if (ws) {
        ws.onclose = null;
        ws.onmessage = null;
        try {
          ws.close();
        } catch {
          /* ignora */
        }
      }
    };
  }, [role, token]);

  const send = useCallback((msg: ClientMessage) => {
    const ws = socketRef.current;
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        /* conexão caiu: o próximo ciclo reenvia */
      }
    }
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return {
    status,
    error,
    retry,
    state: data?.state ?? null,
    videos: data?.videos ?? [],
    clockOffsetMs,
    connected,
    online,
    now,
    send,
    apply,
  };
}
