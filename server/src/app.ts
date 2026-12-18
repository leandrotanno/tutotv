import { existsSync, statSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import type Database from "better-sqlite3";
import Fastify, { type FastifyInstance } from "fastify";
import { migrateUp } from "./migrations.js";
import { ERR, registerScheduleRoutes } from "./schedule.js";
import { createYoutubeClient, type YoutubeClient } from "./youtube.js";

export interface AppOptions {
  db: Database.Database;
  staticDir?: string;
  logger?: boolean;
  /** Cliente do YouTube injetável (testes). Se ausente, usa YOUTUBE_API_KEY. */
  youtube?: YoutubeClient;
  /** Fetch injetável para o cliente real do YouTube (testes). */
  youtubeFetch?: Parameters<typeof createYoutubeClient>[1];
  /** Relógio injetável (testes). Default: Date.now. */
  now?: () => number;
}

function isDirectory(path: string | undefined): path is string {
  return !!path && existsSync(path) && statSync(path).isDirectory();
}

export function buildApp({
  db,
  staticDir,
  logger = false,
  youtube,
  youtubeFetch,
  now = Date.now,
}: AppOptions): FastifyInstance {
  migrateUp(db);
  const app = Fastify({ logger });
  const hasStatic = isDirectory(staticDir);

  app.get("/health", async (_req, reply) => {
    try {
      db.prepare("SELECT 1").get();
      return { status: "ok", database: "ok" };
    } catch {
      return reply.code(503).send({ status: "error", database: "error" });
    }
  });

  registerScheduleRoutes(app, {
    db,
    now,
    getClient: () => {
      if (youtube) return youtube;
      const key = process.env.YOUTUBE_API_KEY;
      return key ? createYoutubeClient(key, youtubeFetch) : null;
    },
  });

  if (hasStatic) {
    app.register(fastifyStatic, { root: staticDir });
  }

  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split("?")[0];
    const lastSegment = path.split("/").pop() ?? "";
    const isSpaRoute =
      hasStatic &&
      req.method === "GET" &&
      path !== "/health" &&
      !path.startsWith("/api/") &&
      path !== "/api" &&
      !lastSegment.includes(".");
    if (isSpaRoute) {
      return reply.sendFile("index.html");
    }
    return reply.code(404).send({ error: "Not Found" });
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err.statusCode;
    const path = req.url.split("?")[0];
    if (status === 400 && path === "/api/schedule/import") {
      return reply.code(400).send({ error: ERR.invalidUrlEmpty });
    }
    if (status === 400 && path === "/api/schedule/reorder") {
      return reply.code(400).send({ error: ERR.reorder });
    }
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: err.message });
    }
    return reply.code(500).send({ error: "Internal Server Error" });
  });

  return app;
}
