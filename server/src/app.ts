import { existsSync, statSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import type Database from "better-sqlite3";
import Fastify, { type FastifyInstance } from "fastify";

export interface AppOptions {
  db: Database.Database;
  staticDir?: string;
  logger?: boolean;
}

function isDirectory(path: string | undefined): path is string {
  return !!path && existsSync(path) && statSync(path).isDirectory();
}

export function buildApp({ db, staticDir, logger = false }: AppOptions): FastifyInstance {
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

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err.statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: err.message });
    }
    return reply.code(500).send({ error: "Internal Server Error" });
  });

  return app;
}
