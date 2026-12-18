import type { FastifyInstance } from "fastify";
import { verifyToken } from "./auth.js";
import type { Core } from "./core.js";

/** Subconjunto de `ws.WebSocket` usado aqui (evita depender de @types/ws). */
interface WebSocket {
  readonly OPEN: number;
  readyState: number;
  send(data: string): void;
  ping(): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  on(event: "message", cb: (data: Buffer) => void): void;
  on(event: "close", cb: () => void): void;
  on(event: "error", cb: () => void): void;
}

const PING_INTERVAL_MS = 30_000;
const EMBED_ERROR_CODES = new Set([100, 101, 150]);
const GRIDS = new Set(["day", "night", "live"]);

type NowStatus = Record<string, unknown>;

function str(v: unknown, max: number): string | null {
  return typeof v === "string" && v.length <= max ? v : null;
}
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Aceita só os campos conhecidos do NowPlayingStatus; null se o formato for inválido. */
function sanitizeNow(v: unknown): NowStatus | null | undefined {
  if (v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const youtubeId = str(o.youtubeId, 64);
  if (youtubeId === null) return undefined;
  return {
    youtubeId,
    title: str(o.title, 500) ?? "",
    channelTitle: str(o.channelTitle, 500) ?? "",
    thumbnailUrl: str(o.thumbnailUrl, 1000) ?? "",
    grid: typeof o.grid === "string" && GRIDS.has(o.grid) ? o.grid : "day",
    isLive: o.isLive === true,
    offsetSeconds: num(o.offsetSeconds) ?? 0,
    durationSeconds: num(o.durationSeconds) ?? 0,
    updatedAtMs: num(o.updatedAtMs) ?? 0,
  };
}

export function registerRealtime(
  app: FastifyInstance,
  core: Core,
  opts: { getSessionSecret: () => string | undefined },
): void {
  const players = new Set<WebSocket>();
  const admins = new Set<WebSocket>();
  const lastNow = new Map<WebSocket, NowStatus | null>();
  let currentNow: NowStatus | null = null;

  const send = (ws: WebSocket, payload: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
  };
  const statusPayload = () => ({ type: "status", online: players.size > 0, now: players.size > 0 ? currentNow : null });
  const statePayload = () => {
    const { serverTimeMs, state, videos } = core.snapshot();
    return { type: "state", serverTimeMs, state, videos };
  };
  const broadcastStatus = () => {
    const msg = statusPayload();
    for (const a of admins) send(a, msg);
  };

  core.onChange(() => {
    const msg = statePayload();
    for (const ws of [...players, ...admins]) send(ws, msg);
  });

  app.get("/ws", { websocket: true }, (socket, req) => {
    const query = req.query as { role?: string; token?: string };
    const role = query.role === "admin" ? "admin" : "player";

    if (role === "admin" && !verifyToken(opts.getSessionSecret(), query.token, core.now())) {
      socket.close(4401, "unauthorized");
      return;
    }

    const ping = setInterval(() => {
      if (socket.readyState === socket.OPEN) socket.ping();
    }, PING_INTERVAL_MS);
    ping.unref();

    if (role === "admin") {
      admins.add(socket);
    } else {
      players.add(socket);
      lastNow.set(socket, null);
    }

    send(socket, statePayload());
    if (role === "admin") send(socket, statusPayload());
    else broadcastStatus();

    socket.on("message", (data: Buffer) => {
      if (role !== "player") return;
      let msg: any;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      try {
        if (msg.type === "status") {
          const now = sanitizeNow(msg.now);
          if (now === undefined) return;
          lastNow.set(socket, now);
          currentNow = now;
          broadcastStatus();
        } else if (msg.type === "ended") {
          if (typeof msg.youtubeId === "string") core.handleEnded();
        } else if (msg.type === "videoExpanded") {
          if (typeof msg.expanded === "boolean") core.handleVideoExpanded(msg.expanded);
        } else if (msg.type === "embedError") {
          if (typeof msg.youtubeId === "string" && EMBED_ERROR_CODES.has(msg.code)) {
            core.handleEmbedError(msg.youtubeId);
          }
        }
      } catch (err) {
        req.log.error({ err }, "falha ao tratar mensagem do player");
      }
    });

    socket.on("close", () => {
      clearInterval(ping);
      admins.delete(socket);
      if (players.delete(socket)) {
        lastNow.delete(socket);
        currentNow = [...lastNow.values()].filter((v) => v !== null).pop() ?? null;
        broadcastStatus();
      }
    });
    socket.on("error", () => socket.terminate());
  });
}
