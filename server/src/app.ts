import { existsSync, statSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import type Database from "better-sqlite3";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { Core } from "./core.js";
import { DEFAULT_TIMEZONE, isValidTimezone } from "./linear.js";
import { migrateUp } from "./migrations.js";
import { registerRealtime } from "./realtime.js";
import { registerRoutes } from "./routes.js";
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
  /** PIN inicial (testes). Default: process.env.ADMIN_PIN. */
  adminPin?: string;
  /** Segredo HMAC (testes). Default: process.env.SESSION_SECRET. */
  sessionSecret?: string;
  /** Fuso das viradas (testes). Default: process.env.TZ ou America/Sao_Paulo. */
  timezone?: string;
  /** Subcaminho das rotas (testes). Default: process.env.BASE_PATH ou "/tutotv". "" ou "/" = raiz. */
  basePath?: string;
}

export const DEFAULT_BASE_PATH = "/tutotv";

/** Normaliza para "" (raiz) ou "/segmento" sem barra final. */
export function normalizeBasePath(raw: string | undefined): string {
  if (raw === undefined) return DEFAULT_BASE_PATH;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (trimmed === "") return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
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
  adminPin,
  sessionSecret,
  timezone,
  basePath: basePathOption,
}: AppOptions): FastifyInstance {
  migrateUp(db);
  const app = Fastify({ logger });
  const hasStatic = isDirectory(staticDir);
  const basePath = normalizeBasePath(basePathOption ?? process.env.BASE_PATH);

  const candidate = timezone ?? process.env.TZ;
  const tz = candidate && isValidTimezone(candidate) ? candidate : DEFAULT_TIMEZONE;
  const core = new Core(db, now, tz);
  const getSessionSecret = () => sessionSecret ?? (process.env.SESSION_SECRET || undefined);
  const getAdminPin = () => adminPin ?? (process.env.ADMIN_PIN || undefined);

  // Aceita corpo JSON vazio (ex.: POST sem payload com Content-Type: application/json).
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const text = typeof body === "string" ? body : body.toString();
    if (text.trim() === "") return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      const err = new Error("JSON inválido.") as Error & { statusCode?: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  const health = async (_req: unknown, reply: FastifyReply) => {
    try {
      db.prepare("SELECT 1").get();
      return { status: "ok", database: "ok" };
    } catch {
      return reply.code(503).send({ status: "error", database: "error" });
    }
  };
  app.get("/health", health);
  app.get("/healthz", health);

  if (basePath !== "") {
    const toBase = (_req: unknown, reply: FastifyReply) => reply.redirect(`${basePath}/`, 302);
    app.get("/", toBase);
    app.get(basePath, toBase);
  }

  app.register(fastifyWebsocket, { options: { maxPayload: 64 * 1024 } });
  app.register(
    async (scope) => {
      scope.register(async (instance) => {
        registerRealtime(instance, core, { getSessionSecret });
      });
      registerRoutes(scope, {
        core,
        getAdminPin,
        getSessionSecret,
        getClient: () => {
          if (youtube) return youtube;
          const key = process.env.YOUTUBE_API_KEY;
          return key ? createYoutubeClient(key, youtubeFetch) : null;
        },
      });
    },
    { prefix: basePath },
  );

  if (hasStatic) {
    app.register(fastifyStatic, { root: staticDir, prefix: `${basePath}/` });
  }

  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split("?")[0];
    const lastSegment = path.split("/").pop() ?? "";
    const isApiOrWs = [basePath, ""].some((b) =>
      [`${b}/api`, `${b}/ws`].some((p) => path === p || path.startsWith(`${p}/`)),
    );
    const isSpaRoute =
      hasStatic &&
      req.method === "GET" &&
      path.startsWith(`${basePath}/`) &&
      !isApiOrWs &&
      path !== "/health" &&
      path !== "/healthz" &&
      !lastSegment.includes(".");
    if (isSpaRoute) {
      return reply.sendFile("index.html");
    }
    return reply.code(404).send({ error: "Not Found" });
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err.statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: status === 400 ? "Requisição inválida." : err.message });
    }
    req.log.error({ err }, "erro interno");
    return reply.code(500).send({ error: "Internal Server Error" });
  });

  return app;
}
