import { cpSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { defaultMigrationsDir, migrateDown, migrateUp } from "../src/migrations.js";

const names = (db: Database.Database, type: string) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type=?").all(type) as Array<{ name: string }>).map((r) => r.name);

function only001(): string {
  const dir = mkdtempSync(join(tmpdir(), "tutotv-mig-"));
  for (const f of ["001_create_schedule_items.up.sql", "001_create_schedule_items.down.sql"]) {
    cpSync(join(defaultMigrationsDir, f), join(dir, f));
  }
  return dir;
}

const ins001 = (db: Database.Database, yid: string, d: number, pos: number) =>
  db
    .prepare(
      "INSERT INTO schedule_items (youtube_id,title,duration_seconds,thumbnail_url,position,created_at,updated_at) VALUES (?,'t',?, 'u',?,'x','x')",
    )
    .run(yid, d, pos);

const ins002 = (db: Database.Database, grid: string, yid: string, d: number, isLive = 0) =>
  db
    .prepare(
      "INSERT INTO schedule_items (youtube_id,grid,title,duration_seconds,thumbnail_url,is_live,position,created_at,updated_at) VALUES (?,?,'t',?,'u',?,0,'x','x')",
    )
    .run(yid, grid, d, isLive);

describe("migrations 001 + 002 + 003", () => {
  it("up aplica as duas, é idempotente e down reverte tudo", () => {
    const db = new Database(":memory:");
    migrateUp(db);
    expect(names(db, "table")).toEqual(expect.arrayContaining(["schedule_items", "settings", "schema_migrations"]));
    migrateUp(db);
    expect(db.prepare("SELECT id FROM schema_migrations ORDER BY id").all()).toEqual([
      { id: "001_create_schedule_items" },
      { id: "002_grids_and_settings" },
      { id: "003_room_and_clock_settings" },
      { id: "004_playlist_metadata" },
    ]);
    expect(names(db, "index")).toContain("idx_schedule_items_grid_position");

    migrateDown(db);
    expect(names(db, "table")).not.toContain("schedule_items");
    expect(names(db, "table")).not.toContain("settings");
    expect(db.prepare("SELECT id FROM schema_migrations").all()).toEqual([]);

    migrateUp(db);
    expect(names(db, "table")).toContain("settings");
  });

  it("settings nasce com a linha padrão id=1", () => {
    const db = new Database(":memory:");
    migrateUp(db);
    expect(db.prepare("SELECT * FROM settings").all()).toEqual([
      {
        id: 1,
        day_start: "07:00",
        night_start: "18:30",
        sleep_start: "20:30",
        child_name: "Augusto",
        pin_hash: null,
        mode: "auto",
        mode_until: null,
        clock_offset_sec: 0,
        muted: 0,
        sleep_after_current: 0,
        simulated_offset_ms: null,
        version: 1,
        show_clock: 1,
        allow_touch_expand: 0,
        video_expanded: 0,
      },
    ]);
    expect(() => db.prepare("INSERT INTO settings (id) VALUES (2)").run()).toThrow();
  });

  it("002 preserva itens existentes como grid='day' e remove duplicados legados", () => {
    const db = new Database(":memory:");
    migrateUp(db, only001());
    ins001(db, "aaa", 10, 0);
    ins001(db, "bbb", 20, 1);
    ins001(db, "aaa", 30, 2); // duplicado legado
    ins001(db, "ccc", 40, 3);
    migrateUp(db);
    const rows = db.prepare("SELECT youtube_id, grid, duration_seconds, position, enabled, embeddable, is_live, channel_title FROM schedule_items ORDER BY position").all();
    expect(rows).toEqual([
      { youtube_id: "aaa", grid: "day", duration_seconds: 10, position: 0, enabled: 1, embeddable: 1, is_live: 0, channel_title: "" },
      { youtube_id: "bbb", grid: "day", duration_seconds: 20, position: 1, enabled: 1, embeddable: 1, is_live: 0, channel_title: "" },
      { youtube_id: "ccc", grid: "day", duration_seconds: 40, position: 2, enabled: 1, embeddable: 1, is_live: 0, channel_title: "" },
    ]);
  });

  it("aceita lives com duração 0, rejeita gravado com duração <= 0 e duplicado na mesma grade", () => {
    const db = new Database(":memory:");
    migrateUp(db);
    expect(() => ins002(db, "live", "L1", 0, 1)).not.toThrow();
    expect(() => ins002(db, "day", "V1", 0, 0)).toThrow();
    expect(() => ins002(db, "day", "V1", -5, 0)).toThrow();
    ins002(db, "day", "V1", 10);
    expect(() => ins002(db, "day", "V1", 10)).toThrow();
    expect(() => ins002(db, "night", "V1", 10)).not.toThrow();
    expect(() => ins002(db, "outra", "V2", 10)).toThrow();
  });

  it("down restaura o formato da 001, descartando itens com duração <= 0 e preservando os demais", () => {
    const db = new Database(":memory:");
    migrateUp(db);
    ins002(db, "day", "D1", 10);
    ins002(db, "night", "N1", 20);
    ins002(db, "live", "L1", 0, 1);
    // Executa só o down da 002 (migrateDown reverteria também a 001).
    db.exec(readFileSync(join(defaultMigrationsDir, "002_grids_and_settings.down.sql"), "utf8"));
    expect(names(db, "table")).not.toContain("settings");
    const rows = db.prepare("SELECT youtube_id, duration_seconds, position FROM schedule_items ORDER BY position").all();
    expect(rows).toEqual([
      { youtube_id: "D1", duration_seconds: 10, position: 0 },
      { youtube_id: "N1", duration_seconds: 20, position: 1 },
    ]);
    expect(names(db, "index")).toContain("idx_schedule_items_position");
    expect(db.prepare("PRAGMA table_info(schedule_items)").all().map((c: any) => c.name)).not.toContain("grid");
  });

  it("003: up adiciona as 3 colunas com defaults e down as remove preservando settings", () => {
    const db = new Database(":memory:");
    migrateUp(db);
    db.prepare("UPDATE settings SET child_name = 'Bia', version = 7, muted = 1 WHERE id = 1").run();
    const cols = () => (db.prepare("PRAGMA table_info(settings)").all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols()).toEqual(expect.arrayContaining(["show_clock", "allow_touch_expand", "video_expanded"]));
    db.prepare("UPDATE settings SET show_clock = 0, allow_touch_expand = 1, video_expanded = 1").run();

    db.exec(readFileSync(join(defaultMigrationsDir, "003_room_and_clock_settings.down.sql"), "utf8"));
    expect(cols()).not.toContain("show_clock");
    expect(cols()).not.toContain("allow_touch_expand");
    expect(cols()).not.toContain("video_expanded");
    expect(db.prepare("SELECT child_name, version, muted, day_start FROM settings").get()).toEqual({
      child_name: "Bia",
      version: 7,
      muted: 1,
      day_start: "07:00",
    });
    db.exec(readFileSync(join(defaultMigrationsDir, "003_room_and_clock_settings.up.sql"), "utf8"));
    expect(db.prepare("SELECT show_clock, allow_touch_expand, video_expanded FROM settings").get()).toEqual({
      show_clock: 1,
      allow_touch_expand: 0,
      video_expanded: 0,
    });
  });

  it("buildApp aplica as migrations automaticamente", async () => {
    const db = new Database(":memory:");
    const app = buildApp({ db, basePath: "" });
    const res = await app.inject("/api/state");
    expect(res.statusCode).toBe(200);
    expect(res.json().videos).toEqual([]);
    await app.close();
  });
});

describe("migration 004 playlist metadata", () => {
  function upTo003(): { db: Database.Database; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), "tutotv-mig4-"));
    for (const f of readdirSync(defaultMigrationsDir)) {
      if (!f.startsWith("004_")) cpSync(join(defaultMigrationsDir, f), join(dir, f));
    }
    const db = new Database(":memory:");
    migrateUp(db, dir);
    return { db, dir };
  }
  const cols = (db: Database.Database) =>
    (db.prepare("PRAGMA table_info(schedule_items)").all() as Array<{ name: string; notnull: number }>);

  it("preserva vídeos existentes com playlist NULL, é idempotente e reverte", () => {
    const { db } = upTo003();
    ins002(db, "day", "aaaaaaaaaaa", 10);
    ins002(db, "night", "bbbbbbbbbbb", 20);
    expect(cols(db).map((c) => c.name)).not.toContain("playlist_id");

    migrateUp(db);
    migrateUp(db);
    const c = cols(db);
    expect(c.find((x) => x.name === "playlist_id")).toMatchObject({ notnull: 0 });
    expect(c.find((x) => x.name === "playlist_title")).toMatchObject({ notnull: 0 });
    expect(db.prepare("SELECT youtube_id, playlist_id, playlist_title FROM schedule_items ORDER BY id").all()).toEqual([
      { youtube_id: "aaaaaaaaaaa", playlist_id: null, playlist_title: null },
      { youtube_id: "bbbbbbbbbbb", playlist_id: null, playlist_title: null },
    ]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE id = '004_playlist_metadata'").get()).toEqual({ n: 1 });

    migrateDown(db);
    expect(names(db, "table")).not.toContain("schedule_items");
    migrateUp(db);
    expect(cols(db).map((x) => x.name)).toContain("playlist_title");
  });

  it("down da 004 remove só as colunas e mantém os dados", () => {
    const db = new Database(":memory:");
    migrateUp(db);
    db.prepare("UPDATE settings SET id = id").run();
    ins002(db, "day", "aaaaaaaaaaa", 10);
    db.exec(readFileSync(join(defaultMigrationsDir, "004_playlist_metadata.down.sql"), "utf8"));
    expect(cols(db).map((x) => x.name)).not.toContain("playlist_id");
    expect(db.prepare("SELECT youtube_id FROM schedule_items").all()).toEqual([{ youtube_id: "aaaaaaaaaaa" }]);
  });
});
