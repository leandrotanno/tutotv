import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { buildApp } from "./app.js";
import { loadEnv } from "./env.js";

loadEnv();

const here = dirname(fileURLToPath(import.meta.url));
// src/ ou dist/ -> server/ -> ../web/dist
const defaultStaticDir = resolve(here, "..", "..", "web", "dist");

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";
const dbPath = process.env.DB_PATH ?? "./data/tutotv.db";
const staticDir = process.env.STATIC_DIR ?? defaultStaticDir;

if (dbPath !== ":memory:") {
  mkdirSync(dirname(resolve(dbPath)), { recursive: true });
}

const db = new Database(dbPath);
const app = buildApp({ db, staticDir, logger: true });

const shutdown = async () => {
  await app.close();
  db.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

app.listen({ port, host }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
