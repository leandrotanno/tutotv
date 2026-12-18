import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { computeLinearTarget } from "./linear.js";
import {
  PLAYLIST_LIMIT,
  SKIP_MESSAGES,
  YoutubeApiError,
  parseYoutubeUrl,
  type SkipReason,
  type YoutubeClient,
  type YoutubeVideo,
} from "./youtube.js";

export const ERR = {
  invalidUrlEmpty: "Informe um link válido do YouTube.",
  invalidUrlFormat:
    "Link do YouTube inválido. Use o link de um vídeo ou de uma playlist (/playlist?list=...).",
  playlistNotFound: "Playlist não encontrada ou privada.",
  playlistEmpty: "Nenhum vídeo da playlist pôde ser importado.",
  noKey: "Chave da API do YouTube (YOUTUBE_API_KEY) não configurada no servidor.",
  youtubeDown: "Não foi possível consultar o YouTube no momento. Tente novamente em instantes.",
  reorder: "A lista de IDs deve conter todos os itens atuais da grade sem repetições.",
  invalidId: "ID do item inválido.",
  itemNotFound: "Item não encontrado na grade.",
} as const;

interface Row {
  id: number;
  youtube_id: string;
  title: string;
  duration_seconds: number;
  thumbnail_url: string;
  position: number;
  created_at: string;
  updated_at: string;
}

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

interface SkippedItem {
  youtubeId: string;
  title: string;
  reason: SkipReason;
  message: string;
}

const toItem = (r: Row): ScheduleItem => ({
  id: r.id,
  youtubeId: r.youtube_id,
  title: r.title,
  durationSeconds: r.duration_seconds,
  thumbnailUrl: r.thumbnail_url,
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface ScheduleRouteOptions {
  db: Database.Database;
  /** Cliente injetado (testes). Se ausente, é criado via `getClient` quando houver chave. */
  getClient: () => YoutubeClient | null;
  /** Relógio injetável (testes). Default: Date.now. */
  now?: () => number;
}

export function registerScheduleRoutes(app: FastifyInstance, { db, getClient, now = Date.now }: ScheduleRouteOptions) {
  const listRows = db.prepare("SELECT * FROM schedule_items ORDER BY position ASC, id ASC");

  function readSchedule() {
    const items = (listRows.all() as Row[]).map(toItem);
    return {
      items,
      totalDurationSeconds: items.reduce((sum, i) => sum + i.durationSeconds, 0),
    };
  }

  function classify(video: YoutubeVideo | undefined): SkipReason | null {
    if (!video) return "not_found";
    if (!video.embeddable) return "not_embeddable";
    if (video.durationSeconds === null || video.durationSeconds <= 0) return "live_or_no_duration";
    return null;
  }

  app.get("/api/schedule", async () => readSchedule());

  app.get("/api/now-playing", async (_req, reply) => {
    const serverTimeMs = now();
    const { items, totalDurationSeconds } = readSchedule();
    const target = computeLinearTarget(items, serverTimeMs);
    reply.header("Cache-Control", "no-store");
    return {
      serverTimeMs,
      totalDurationSeconds,
      items,
      nowPlaying: target ? { item: items[target.index], ...target } : null,
    };
  });

  app.post("/api/schedule/import", async (req, reply) => {
    const body = req.body as { url?: unknown } | null | undefined;
    const raw = body && typeof body === "object" ? body.url : undefined;
    if (typeof raw !== "string" || raw.trim() === "" || raw.length > 2048) {
      return reply.code(400).send({ error: ERR.invalidUrlEmpty });
    }
    const parsed = parseYoutubeUrl(raw);
    if (parsed.kind === "invalid") {
      return reply.code(400).send({ error: ERR.invalidUrlFormat });
    }

    const client = getClient();
    if (!client) return reply.code(503).send({ error: ERR.noKey });

    let toInsert: YoutubeVideo[] = [];
    const skipped: SkippedItem[] = [];
    let truncated = false;

    try {
      if (parsed.kind === "video") {
        const videos = await client.getVideos([parsed.id]);
        const video = videos.find((v) => v.youtubeId === parsed.id);
        const reason = classify(video);
        if (reason) {
          return reply.code(400).send({ error: SKIP_MESSAGES[reason] });
        }
        toInsert = [video!];
      } else {
        const page = await client.getPlaylist(parsed.id);
        if (!page) return reply.code(400).send({ error: ERR.playlistNotFound });
        truncated = page.truncated;
        const found = new Map<string, YoutubeVideo>();
        for (const v of await client.getVideos(page.videoIds)) found.set(v.youtubeId, v);
        for (const id of page.videoIds) {
          const video = found.get(id);
          const reason = classify(video);
          if (reason) {
            skipped.push({
              youtubeId: id,
              title: video?.title || page.titles[id] || "Título indisponível",
              reason,
              message: SKIP_MESSAGES[reason],
            });
          } else {
            toInsert.push(video!);
          }
        }
        if (toInsert.length === 0) {
          return reply.code(400).send({ error: ERR.playlistEmpty, skipped });
        }
      }
    } catch (err) {
      if (err instanceof YoutubeApiError) {
        req.log.warn({ detail: err.message }, "falha ao consultar a API do YouTube");
      } else {
        req.log.error("erro inesperado na importação do YouTube");
      }
      return reply.code(502).send({ error: ERR.youtubeDown });
    }

    const insertAll = db.transaction((videos: YoutubeVideo[]): ScheduleItem[] => {
      const { next } = db
        .prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM schedule_items")
        .get() as { next: number };
      const insert = db.prepare(
        `INSERT INTO schedule_items
           (youtube_id, title, duration_seconds, thumbnail_url, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const now = new Date().toISOString();
      const ids: number[] = [];
      videos.forEach((v, i) => {
        const info = insert.run(
          v.youtubeId,
          v.title,
          v.durationSeconds,
          v.thumbnailUrl,
          next + i,
          now,
          now,
        );
        ids.push(Number(info.lastInsertRowid));
      });
      return ids.map((id) => toItem(db.prepare("SELECT * FROM schedule_items WHERE id = ?").get(id) as Row));
    });

    const imported = insertAll(toInsert.slice(0, PLAYLIST_LIMIT));
    return reply.code(201).send({
      sourceType: parsed.kind,
      imported,
      skipped,
      truncated,
      limit: PLAYLIST_LIMIT,
    });
  });

  app.put("/api/schedule/reorder", async (req, reply) => {
    const body = req.body as { ids?: unknown } | null | undefined;
    const ids = body && typeof body === "object" ? body.ids : undefined;
    const invalid = () => reply.code(400).send({ error: ERR.reorder });
    if (!Array.isArray(ids) || !ids.every((n) => Number.isSafeInteger(n) && n > 0)) return invalid();

    const apply = db.transaction((order: number[]): boolean => {
      const current = (db.prepare("SELECT id FROM schedule_items").all() as Array<{ id: number }>).map(
        (r) => r.id,
      );
      const set = new Set(order);
      if (set.size !== order.length || order.length !== current.length || !current.every((id) => set.has(id))) {
        return false;
      }
      const upd = db.prepare("UPDATE schedule_items SET position = ?, updated_at = ? WHERE id = ?");
      const now = new Date().toISOString();
      order.forEach((id, pos) => upd.run(pos, now, id));
      return true;
    });

    if (!apply(ids as number[])) return invalid();
    return readSchedule();
  });

  app.delete("/api/schedule/:id", async (req, reply) => {
    const { id: rawId } = req.params as { id: string };
    const id = /^[0-9]+$/.test(rawId) ? Number(rawId) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0) {
      return reply.code(400).send({ error: ERR.invalidId });
    }
    const remove = db.transaction((target: number): boolean => {
      const info = db.prepare("DELETE FROM schedule_items WHERE id = ?").run(target);
      if (info.changes === 0) return false;
      const rows = db.prepare("SELECT id FROM schedule_items ORDER BY position ASC, id ASC").all() as Array<{
        id: number;
      }>;
      const upd = db.prepare("UPDATE schedule_items SET position = ? WHERE id = ?");
      rows.forEach((r, pos) => upd.run(pos, r.id));
      return true;
    });
    if (!remove(id)) return reply.code(404).send({ error: ERR.itemNotFound });
    return readSchedule();
  });
}
