import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";

const here = dirname(fileURLToPath(import.meta.url));
// src/ ou dist/ -> server/migrations
export const defaultMigrationsDir = resolve(here, "..", "migrations");

function ensureTable(db: Database.Database): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
}

function migrationIds(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".up.sql"))
    .map((f) => f.slice(0, -".up.sql".length))
    .sort();
}

/** Aplica, em ordem, as migrations ainda não registradas. Idempotente. */
export function migrateUp(db: Database.Database, dir: string = defaultMigrationsDir): void {
  ensureTable(db);
  const applied = new Set(
    (db.prepare("SELECT id FROM schema_migrations").all() as Array<{ id: string }>).map((r) => r.id),
  );
  for (const id of migrationIds(dir)) {
    if (applied.has(id)) continue;
    const sql = readFileSync(join(dir, `${id}.up.sql`), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run(
        id,
        new Date().toISOString(),
      );
    })();
  }
}

/** Reverte todas as migrations aplicadas, da mais recente para a mais antiga. */
export function migrateDown(db: Database.Database, dir: string = defaultMigrationsDir): void {
  ensureTable(db);
  const applied = (
    db.prepare("SELECT id FROM schema_migrations ORDER BY id DESC").all() as Array<{ id: string }>
  ).map((r) => r.id);
  for (const id of applied) {
    const sql = readFileSync(join(dir, `${id}.down.sql`), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("DELETE FROM schema_migrations WHERE id = ?").run(id);
    })();
  }
}
