import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

let clock = 0;
const apps: Array<ReturnType<typeof buildApp>> = [];

function make() {
  const db = new Database(":memory:");
  const app = buildApp({ db, now: () => clock });
  apps.push(app);
  return { app, db };
}

function seed(db: Database.Database, durations: number[]) {
  const ins = db.prepare(
    `INSERT INTO schedule_items (youtube_id, title, duration_seconds, thumbnail_url, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 't', 't')`,
  );
  durations.forEach((d, i) => ins.run(`vid${i}`, `Título ${i}`, d, `https://i.ytimg.com/vi/vid${i}/hqdefault.jpg`, i));
}

const get = (app: ReturnType<typeof buildApp>) => app.inject({ method: "GET", url: "/api/now-playing" });

afterEach(async () => {
  while (apps.length) await apps.pop()!.close().catch(() => {});
  clock = 0;
});

describe("GET /api/now-playing", () => {
  it("grade vazia: 200 com nowPlaying null e no-store", async () => {
    clock = 1734480000000;
    const { app } = make();
    const res = await get(app);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.json()).toEqual({
      serverTimeMs: 1734480000000,
      totalDurationSeconds: 0,
      items: [],
      nowPlaying: null,
    });
  });

  it("grade populada: payload do contrato e nowPlaying determinístico", async () => {
    const { app, db } = make();
    seed(db, [100, 200, 50]);
    clock = 150_500;
    const res = await get(app);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(["items", "nowPlaying", "serverTimeMs", "totalDurationSeconds"]);
    expect(body.serverTimeMs).toBe(150_500);
    expect(body.totalDurationSeconds).toBe(350);
    expect(body.items).toHaveLength(3);
    expect(body.items.map((i: { position: number }) => i.position)).toEqual([0, 1, 2]);
    expect(body.nowPlaying).toEqual({
      item: body.items[1],
      index: 1,
      offsetSeconds: 50,
      remainingSeconds: 150,
    });
    expect(body.items[1]).toMatchObject({ youtubeId: "vid1", title: "Título 1", durationSeconds: 200 });
  });

  it("avançar o relógio troca de vídeo e dá a volta no loop", async () => {
    const { app, db } = make();
    seed(db, [100, 200, 50]);
    clock = 99_000;
    expect((await get(app)).json().nowPlaying).toMatchObject({ index: 0, offsetSeconds: 99, remainingSeconds: 1 });
    clock = 100_000;
    expect((await get(app)).json().nowPlaying).toMatchObject({ index: 1, offsetSeconds: 0, remainingSeconds: 200 });
    clock = 300_000;
    const third = (await get(app)).json().nowPlaying;
    expect(third).toMatchObject({ index: 2, offsetSeconds: 0, remainingSeconds: 50 });
    expect(third.item.youtubeId).toBe("vid2");
    clock = 350_000;
    expect((await get(app)).json().nowPlaying).toMatchObject({ index: 0, offsetSeconds: 0, remainingSeconds: 100 });
  });

  it("respeita position ASC, id ASC após reordenação e remoção", async () => {
    const { app, db } = make();
    seed(db, [100, 200, 50]);
    const ids = (db.prepare("SELECT id FROM schedule_items ORDER BY id").all() as Array<{ id: number }>).map(
      (r) => r.id,
    );
    const re = await app.inject({
      method: "PUT",
      url: "/api/schedule/reorder",
      payload: { ids: [ids[2], ids[0], ids[1]] },
    });
    expect(re.statusCode).toBe(200);
    clock = 0;
    let body = (await get(app)).json();
    expect(body.items.map((i: { id: number }) => i.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(body.nowPlaying).toMatchObject({ index: 0, remainingSeconds: 50 });
    clock = 50_000;
    expect((await get(app)).json().nowPlaying).toMatchObject({ index: 1, offsetSeconds: 0 });

    const del = await app.inject({ method: "DELETE", url: `/api/schedule/${ids[2]}` });
    expect(del.statusCode).toBe(200);
    clock = 0;
    body = (await get(app)).json();
    expect(body.items.map((i: { id: number }) => i.id)).toEqual([ids[0], ids[1]]);
    expect(body.totalDurationSeconds).toBe(300);
    expect(body.nowPlaying).toMatchObject({ index: 0, offsetSeconds: 0, remainingSeconds: 100 });
  });

  it("banco fechado: 500 JSON sem vazar detalhes", async () => {
    const { app, db } = make();
    seed(db, [100]);
    db.close();
    const res = await get(app);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "Internal Server Error" });
    expect(res.body).not.toMatch(/sqlite|database connection|SELECT|at .*\.ts/i);
  });

  it("usa Date.now por padrão", async () => {
    const app = buildApp({ db: new Database(":memory:") });
    apps.push(app);
    const before = Date.now();
    const body = (await get(app)).json();
    expect(body.serverTimeMs).toBeGreaterThanOrEqual(before);
    expect(body.serverTimeMs).toBeLessThanOrEqual(Date.now());
  });
});
