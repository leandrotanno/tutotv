import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { migrateDown, migrateUp } from "../src/migrations.js";

const tables = (db: Database.Database) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map(
    (r) => r.name,
  );

describe("migrations", () => {
  it("up cria tabelas, é idempotente e down remove tudo", () => {
    const db = new Database(":memory:");
    migrateUp(db);
    expect(tables(db)).toContain("schedule_items");
    expect(tables(db)).toContain("schema_migrations");
    migrateUp(db);
    const rows = db.prepare("SELECT id FROM schema_migrations").all();
    expect(rows).toEqual([{ id: "001_create_schedule_items" }]);
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_schedule_items_position'").get(),
    ).toBeTruthy();

    migrateDown(db);
    expect(tables(db)).not.toContain("schedule_items");
    expect(db.prepare("SELECT id FROM schema_migrations").all()).toEqual([]);

    migrateUp(db);
    expect(tables(db)).toContain("schedule_items");
  });

  it("permite duplicados de youtube_id e rejeita duração <= 0", () => {
    const db = new Database(":memory:");
    migrateUp(db);
    const ins = (d: number) =>
      db
        .prepare(
          "INSERT INTO schedule_items (youtube_id,title,duration_seconds,thumbnail_url,position,created_at,updated_at) VALUES ('a','t',?, 'u',0,'x','x')",
        )
        .run(d);
    ins(10);
    ins(10);
    expect(() => ins(0)).toThrow();
  });

  it("buildApp aplica a migration automaticamente", async () => {
    const db = new Database(":memory:");
    const app = buildApp({ db });
    const res = await app.inject("/api/schedule");
    expect(res.json()).toEqual({ items: [], totalDurationSeconds: 0 });
    await app.close();
  });
});
