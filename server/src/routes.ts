import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  bearerToken,
  hashPin,
  PIN_REGEX,
  RateLimiter,
  signToken,
  verifyPinHash,
  verifyPlainPin,
  verifyToken,
} from "./auth.js";
import { ConflictError, type Core, type Video } from "./core.js";
import { localToUtcMs, parseHm, type Grid, type Mode } from "./linear.js";
import {
  parseYoutubeToken,
  splitTokens,
  YoutubeApiError,
  type YoutubeClient,
  type YoutubeVideo,
} from "./youtube.js";

export const ERR = {
  invalidBody: "Requisição inválida.",
  unauthorized: "Não autorizado. Faça login com o PIN.",
  invalidPin: "PIN inválido.",
  pinFormat: "O PIN deve ter exatamente 4 dígitos.",
  tooMany: "Muitas tentativas. Tente novamente em 15 minutos.",
  authNotConfigured: "Autenticação não configurada no servidor (ADMIN_PIN e SESSION_SECRET).",
  importEmpty: "Informe ao menos um link ou ID do YouTube.",
  importGrid: "Grade inválida. Use day, night ou live.",
  noKey: "Chave da API do YouTube (YOUTUBE_API_KEY) não configurada no servidor.",
  youtubeDown: "Não foi possível consultar o YouTube no momento. Tente novamente em instantes.",
  channelLive: "Link de canal /live não tem ID fixo, cole o link do vídeo da live.",
  invalidLink: "Link do YouTube inválido",
  playlistNotFound: "Playlist não encontrada ou privada",
  invalidId: "ID do vídeo inválido.",
  videoNotFound: "Vídeo não encontrado.",
  enabledField: "Informe `enabled` como verdadeiro ou falso.",
  enableBlocked: "Vídeo com incorporação bloqueada não pode ser ativado.",
  reorder: "A lista de IDs deve conter todos os vídeos atuais da grade, sem repetições.",
  control: "Informe mode (auto, day, night, live ou sleep), muted, sleepAfterCurrent ou videoExpanded válidos.",
  skipConflict: "Não é possível pular agora: sem vídeo gravado em reprodução.",
  settings: "Configurações inválidas.",
  settingsBool: "Informe showClock e allowTouchExpand como verdadeiro ou falso.",
  time: "Horário inválido. Use HH:MM (00:00 a 23:59).",
  childName: "O nome deve ter de 1 a 60 caracteres.",
  simulatedTime: "Data/hora simulada inválida. Use ISO-8601 ou null.",
} as const;

const MODES = new Set(["auto", "day", "night", "live", "sleep"]);
const GRIDS = new Set(["day", "night", "live"]);
const MAX_IMPORT_CHARS = 20_000;

export interface RouteOptions {
  core: Core;
  getClient: () => YoutubeClient | null;
  getAdminPin: () => string | undefined;
  getSessionSecret: () => string | undefined;
}

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const bad = (reply: FastifyReply, error: string) => reply.code(400).send({ error });

function clientIp(req: FastifyRequest): string {
  const cf = req.headers["cf-connecting-ip"];
  const v = Array.isArray(cf) ? cf[0] : cf;
  return v?.trim() || req.ip;
}

export function registerRoutes(app: FastifyInstance, opts: RouteOptions): void {
  const { core, getClient, getAdminPin, getSessionSecret } = opts;
  const limiter = new RateLimiter();

  const fullState = () => {
    const { serverTimeMs, state, videos } = core.snapshot();
    return { serverTimeMs, state, videos };
  };
  const stateAndVideos = () => {
    const { state, videos } = core.snapshot();
    return { state, videos };
  };

  // ---------- Públicas ----------

  app.get("/api/state", async (_req, reply) => {
    const { serverTimeMs, state, videos, playback } = core.snapshot();
    reply.header("Cache-Control", "no-store");
    return { serverTimeMs, state, videos, nowPlaying: playback.nowPlaying };
  });

  app.get("/api/now-playing", async (_req, reply) => {
    const { serverTimeMs, playback } = core.snapshot();
    reply.header("Cache-Control", "no-store");
    return {
      serverTimeMs,
      totalDurationSeconds: playback.totalDurationSeconds,
      items: playback.items,
      nowPlaying: playback.nowPlaying,
    };
  });

  app.post("/api/auth", async (req, reply) => {
    const body = asObj(req.body);
    const pin = body?.pin;
    if (typeof pin !== "string" || !PIN_REGEX.test(pin)) return bad(reply, ERR.pinFormat);
    const key = `auth:${clientIp(req)}`;
    if (limiter.isBlocked(key, core.now())) return reply.code(429).send({ error: ERR.tooMany });

    const secret = getSessionSecret();
    const stored = core.settings().pin_hash;
    const envPin = getAdminPin();
    if (!secret || (!stored && !envPin)) return reply.code(503).send({ error: ERR.authNotConfigured });

    const ok = stored ? verifyPinHash(pin, stored) : verifyPlainPin(pin, envPin!);
    if (!ok) {
      limiter.recordFailure(key, core.now());
      return reply.code(401).send({ error: ERR.invalidPin });
    }
    return { token: signToken(secret, core.now()) };
  });

  // ---------- Protegidas ----------

  app.register(async (admin) => {
    admin.addHook("onRequest", async (req, reply) => {
      if (!verifyToken(getSessionSecret(), bearerToken(req.headers.authorization), core.now())) {
        return reply.code(401).send({ error: ERR.unauthorized });
      }
    });

    admin.post("/api/control", async (req, reply) => {
      const body = asObj(req.body);
      if (!body) return bad(reply, ERR.control);
      const { mode, muted, sleepAfterCurrent, videoExpanded } = body;
      if (mode !== undefined && (typeof mode !== "string" || !MODES.has(mode))) return bad(reply, ERR.control);
      if (muted !== undefined && typeof muted !== "boolean") return bad(reply, ERR.control);
      if (sleepAfterCurrent !== undefined && typeof sleepAfterCurrent !== "boolean") return bad(reply, ERR.control);
      if (videoExpanded !== undefined && typeof videoExpanded !== "boolean") return bad(reply, ERR.control);
      if (
        mode === undefined &&
        muted === undefined &&
        sleepAfterCurrent === undefined &&
        videoExpanded === undefined
      ) {
        return bad(reply, ERR.control);
      }
      core.setControl({
        mode: mode as Mode | undefined,
        muted: muted as boolean | undefined,
        sleepAfterCurrent: sleepAfterCurrent as boolean | undefined,
        videoExpanded: videoExpanded as boolean | undefined,
      });
      return fullState();
    });

    admin.post("/api/control/skip", async (_req, reply) => {
      try {
        core.skip();
      } catch (err) {
        if (err instanceof ConflictError) return reply.code(409).send({ error: ERR.skipConflict });
        throw err;
      }
      return fullState();
    });

    admin.post("/api/import", async (req, reply) => {
      const body = asObj(req.body);
      const text = body?.text;
      const grid = body?.grid;
      if (typeof text !== "string" || text.trim() === "" || text.length > MAX_IMPORT_CHARS) {
        return bad(reply, ERR.importEmpty);
      }
      if (typeof grid !== "string" || !GRIDS.has(grid)) return bad(reply, ERR.importGrid);
      return importVideos(req, reply, text, grid as Grid);
    });

    admin.patch("/api/videos/:id", async (req, reply) => {
      const id = parseId((req.params as Obj).id);
      if (id === null) return bad(reply, ERR.invalidId);
      const enabled = asObj(req.body)?.enabled;
      if (typeof enabled !== "boolean") return bad(reply, ERR.enabledField);
      const video = core.getVideo(id);
      if (!video) return reply.code(404).send({ error: ERR.videoNotFound });
      if (enabled && !video.embeddable) return bad(reply, ERR.enableBlocked);
      core.mutate(() => {
        core.db
          .prepare("UPDATE schedule_items SET enabled = ?, updated_at = ? WHERE id = ?")
          .run(enabled ? 1 : 0, new Date(core.now()).toISOString(), id);
      });
      return { video: core.getVideo(id), ...stateAndVideos() };
    });

    admin.put("/api/videos/reorder", async (req, reply) => {
      const body = asObj(req.body);
      const grid = body?.grid;
      const ids = body?.ids;
      if (typeof grid !== "string" || !GRIDS.has(grid)) return bad(reply, ERR.importGrid);
      if (!Array.isArray(ids) || !ids.every((n) => Number.isSafeInteger(n) && n > 0)) return bad(reply, ERR.reorder);
      const order = ids as number[];
      const current = (
        core.db.prepare("SELECT id FROM schedule_items WHERE grid = ?").all(grid) as Array<{ id: number }>
      ).map((r) => r.id);
      const set = new Set(order);
      if (set.size !== order.length || order.length !== current.length || !current.every((id) => set.has(id))) {
        return bad(reply, ERR.reorder);
      }
      core.mutate(() => {
        const upd = core.db.prepare("UPDATE schedule_items SET position = ?, updated_at = ? WHERE id = ?");
        const at = new Date(core.now()).toISOString();
        order.forEach((id, pos) => upd.run(pos, at, id));
      });
      return stateAndVideos();
    });

    admin.delete("/api/videos/:id", async (req, reply) => {
      const id = parseId((req.params as Obj).id);
      if (id === null) return bad(reply, ERR.invalidId);
      const video = core.getVideo(id);
      if (!video) return reply.code(404).send({ error: ERR.videoNotFound });
      core.mutate(() => {
        core.db.prepare("DELETE FROM schedule_items WHERE id = ?").run(id);
        const rows = core.db
          .prepare("SELECT id FROM schedule_items WHERE grid = ? ORDER BY position ASC, id ASC")
          .all(video.grid) as Array<{ id: number }>;
        const upd = core.db.prepare("UPDATE schedule_items SET position = ? WHERE id = ?");
        rows.forEach((r, pos) => upd.run(pos, r.id));
      });
      return stateAndVideos();
    });

    admin.put("/api/settings", async (req, reply) => {
      const body = asObj(req.body);
      if (!body) return bad(reply, ERR.settings);
      const patch: Record<string, string | number | null> = {};
      for (const [field, column] of [
        ["dayStart", "day_start"],
        ["nightStart", "night_start"],
        ["sleepStart", "sleep_start"],
      ] as const) {
        if (body[field] === undefined) continue;
        if (parseHm(body[field]) === null) return bad(reply, ERR.time);
        patch[column] = body[field] as string;
      }
      if (body.childName !== undefined) {
        const name = typeof body.childName === "string" ? body.childName.trim() : "";
        if (name.length < 1 || name.length > 60) return bad(reply, ERR.childName);
        patch.child_name = name;
      }
      if (body.simulatedTimeIso !== undefined) {
        if (body.simulatedTimeIso === null) {
          patch.simulated_offset_ms = null;
        } else {
          const at = parseIso(body.simulatedTimeIso, core.timezone);
          if (at === null) return bad(reply, ERR.simulatedTime);
          patch.simulated_offset_ms = at - core.now();
        }
      }
      for (const [field, column] of [
        ["showClock", "show_clock"],
        ["allowTouchExpand", "allow_touch_expand"],
      ] as const) {
        if (body[field] === undefined) continue;
        if (typeof body[field] !== "boolean") return bad(reply, ERR.settingsBool);
        patch[column] = body[field] ? 1 : 0;
      }
      if (Object.keys(patch).length === 0) return bad(reply, ERR.settings);
      core.mutate(() => core.updateSettings(patch));
      return stateAndVideos();
    });

    admin.put("/api/pin", async (req, reply) => {
      const body = asObj(req.body);
      const current = body?.current;
      const next = body?.next;
      if (typeof current !== "string" || typeof next !== "string" || !PIN_REGEX.test(current) || !PIN_REGEX.test(next)) {
        return bad(reply, ERR.pinFormat);
      }
      const key = `pin:${clientIp(req)}`;
      if (limiter.isBlocked(key, core.now())) return reply.code(429).send({ error: ERR.tooMany });
      const stored = core.settings().pin_hash;
      const envPin = getAdminPin();
      if (!stored && !envPin) return reply.code(503).send({ error: ERR.authNotConfigured });
      const ok = stored ? verifyPinHash(current, stored) : verifyPlainPin(current, envPin!);
      if (!ok) {
        limiter.recordFailure(key, core.now());
        return reply.code(401).send({ error: ERR.invalidPin });
      }
      const hash = hashPin(next);
      core.mutate(() => core.updateSettings({ pin_hash: hash }));
      return { ok: true };
    });
  });

  // ---------- Importador ----------

  async function importVideos(req: FastifyRequest, reply: FastifyReply, text: string, grid: Grid) {
    const errors: string[] = [];
    const notFound: string[] = [];
    let ignoredMixes = 0;
    let duplicates = 0;
    let blocked = 0;
    let movedToLive = 0;
    let added = 0;

    // 1. Tokens -> IDs de vídeo e playlists
    const wanted: string[] = []; // IDs de vídeo diretos, na ordem
    const playlists: string[] = [];
    const seenDirect = new Set<string>();
    for (const token of splitTokens(text)) {
      const p = parseYoutubeToken(token);
      if (p.kind === "video") {
        if (p.mix) ignoredMixes++;
        if (seenDirect.has(p.id)) duplicates++;
        else {
          seenDirect.add(p.id);
          wanted.push(p.id);
        }
      } else if (p.kind === "playlist") playlists.push(p.id);
      else if (p.kind === "mix") {
        ignoredMixes++;
        errors.push("Mix do YouTube (list=RD...) sem vídeo principal foi ignorado.");
      } else if (p.kind === "channelLive") errors.push(ERR.channelLive);
      else errors.push(`${ERR.invalidLink}: ${token.slice(0, 80)}`);
    }

    const needsClient = wanted.length > 0 || playlists.length > 0;
    const client = needsClient ? getClient() : null;
    if (needsClient && !client) return reply.code(503).send({ error: ERR.noKey });

    const ordered: string[] = [...wanted];
    const seen = new Set(wanted);
    const plMeta = new Map<string, { id: string; title: string | null }>();
    try {
      for (const pid of playlists) {
        const page = await client!.getPlaylist(pid);
        if (!page) {
          errors.push(`${ERR.playlistNotFound}: ${pid}`);
          continue;
        }
        if (page.truncated) errors.push(`Playlist ${pid} tem mais de 500 vídeos; só os 500 primeiros foram lidos.`);
        for (const id of page.videoIds) {
          if (seen.has(id)) duplicates++;
          else {
            seen.add(id);
            ordered.push(id);
            plMeta.set(id, { id: pid, title: page.playlistTitle ?? null });
          }
        }
      }
      const meta = new Map<string, YoutubeVideo>();
      if (ordered.length > 0) {
        for (const v of await client!.getVideos(ordered)) meta.set(v.youtubeId, v);
      }

      // 2. Inserção atômica
      const inserted = core.db.transaction(() => {
        const nowIso = new Date(core.now()).toISOString();
        const exists = core.db.prepare("SELECT 1 FROM schedule_items WHERE grid = ? AND youtube_id = ?");
        const nextPos = core.db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM schedule_items WHERE grid = ?");
        const insert = core.db.prepare(
          `INSERT INTO schedule_items
             (youtube_id, grid, title, channel_title, duration_seconds, thumbnail_url, is_live, embeddable, enabled, position, playlist_id, playlist_title, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const id of ordered) {
          const v = meta.get(id);
          if (!v) {
            notFound.push(id);
            continue;
          }
          const isLive = v.live;
          if (!isLive && (v.durationSeconds === null || v.durationSeconds <= 0)) {
            errors.push(`Vídeo sem duração válida ignorado: ${id}`);
            continue;
          }
          const target: Grid = isLive ? "live" : grid === "live" ? "day" : grid;
          if (exists.get(target, id)) {
            duplicates++;
            continue;
          }
          const isBlocked = !v.embeddable || v.private;
          const { next } = nextPos.get(target) as { next: number };
          insert.run(
            id,
            target,
            v.title,
            v.channelTitle,
            isLive ? 0 : (v.durationSeconds as number),
            v.thumbnailUrl,
            isLive ? 1 : 0,
            isBlocked ? 0 : 1,
            isBlocked ? 0 : 1,
            next,
            plMeta.get(id)?.id ?? null,
            plMeta.get(id)?.title ?? null,
            nowIso,
            nowIso,
          );
          added++;
          if (isBlocked) blocked++;
          if (isLive && grid !== "live") movedToLive++;
        }
        return added;
      });
      inserted();
    } catch (err) {
      if (err instanceof YoutubeApiError) {
        req.log.warn({ detail: err.message }, "falha ao consultar a API do YouTube");
      } else {
        req.log.error({ err }, "erro inesperado na importação");
      }
      return reply.code(502).send({ error: ERR.youtubeDown });
    }

    core.mutate(() => undefined);
    return reply.code(201).send({
      added,
      blocked,
      duplicates,
      movedToLive,
      ignoredMixes,
      errors,
      notFound,
      ...stateAndVideos(),
    });
  }
}

function parseId(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^[0-9]+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** ISO-8601; sem fuso explícito é interpretado no fuso do servidor (TZ). */
function parseIso(value: unknown, tz: string): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, zone] = m;
  const nums = [y, mo, d, h, mi, s ?? "0"].map(Number);
  if (nums[1] < 1 || nums[1] > 12 || nums[2] < 1 || nums[2] > 31 || nums[3] > 23 || nums[4] > 59 || nums[5] > 59) {
    return null;
  }
  const ms = zone
    ? Date.parse(value.trim().replace(" ", "T"))
    : localToUtcMs(nums[0], nums[1], nums[2], nums[3], nums[4], nums[5], tz);
  return Number.isFinite(ms) ? ms : null;
}

export type { Video };
