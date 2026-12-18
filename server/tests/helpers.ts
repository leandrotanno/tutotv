import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { YoutubeClient, YoutubeVideo } from "../src/youtube.js";

export const PIN = "1234";
export const SECRET = "segredo-de-teste-nao-real";

/** 2026-12-18 (sexta), hora local de São Paulo (UTC-3, sem horário de verão). */
export const at = (h: number, m = 0, s = 0, dayOffset = 0) =>
  Date.UTC(2026, 11, 18 + dayOffset, h + 3, m, s);

export const yt = (id: string, over: Partial<YoutubeVideo> = {}): YoutubeVideo => ({
  youtubeId: id,
  title: `Título ${id}`,
  channelTitle: `Canal ${id}`,
  durationSeconds: 100,
  thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
  embeddable: true,
  private: false,
  live: false,
  ...over,
});

export interface FakeYoutube {
  videos: Record<string, YoutubeVideo>;
  playlists: Record<string, string[] | null>;
  playlistTitles: Record<string, string | null>;
  calls: { videos: string[][]; playlists: string[] };
  error?: Error;
  client: YoutubeClient;
}

export function fakeYoutube(): FakeYoutube {
  const fake: FakeYoutube = {
    videos: {},
    playlists: {},
    playlistTitles: {},
    calls: { videos: [], playlists: [] },
    client: {
      async getVideos(ids) {
        if (fake.error) throw fake.error;
        fake.calls.videos.push(ids);
        return ids.filter((i) => fake.videos[i]).map((i) => fake.videos[i]);
      },
      async getPlaylist(pid) {
        if (fake.error) throw fake.error;
        fake.calls.playlists.push(pid);
        const p = fake.playlists[pid];
        return p ? { videoIds: p, titles: {}, playlistTitle: fake.playlistTitles[pid] ?? null, truncated: false } : null;
      },
    },
  };
  return fake;
}

export interface Ctx {
  app: FastifyInstance;
  db: Database.Database;
  clock: { now: number };
  fake: FakeYoutube;
  token: string;
  auth: { authorization: string };
  json: (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown, headers?: Record<string, string>) => Promise<{ status: number; body: any; headers: Record<string, any> }>;
  admin: (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => ReturnType<Ctx["json"]>;
  seed: (grid: "day" | "night" | "live", youtubeId: string, over?: Record<string, unknown>) => number;
}

export async function makeCtx(opts: { start?: number; adminPin?: string | undefined; sessionSecret?: string | undefined; noAuthConfig?: boolean; basePath?: string; staticDir?: string } = {}): Promise<Ctx> {
  const db = new Database(":memory:");
  const clock = { now: opts.start ?? at(12) };
  const fake = fakeYoutube();
  const app = buildApp({
    db,
    now: () => clock.now,
    youtube: fake.client,
    timezone: "America/Sao_Paulo",
    basePath: opts.basePath ?? "",
    staticDir: opts.staticDir,
    adminPin: opts.noAuthConfig ? undefined : (opts.adminPin ?? PIN),
    sessionSecret: opts.noAuthConfig ? undefined : (opts.sessionSecret ?? SECRET),
  });
  const json: Ctx["json"] = async (method, url, payload, headers) => {
    const res = await app.inject({ method, url, payload: payload as any, headers });
    let body: any = null;
    try {
      body = res.json();
    } catch {
      body = res.body;
    }
    return { status: res.statusCode, body, headers: res.headers };
  };
  let token = "";
  if (!opts.noAuthConfig) {
    const login = await json("POST", `${opts.basePath ?? ""}/api/auth`, { pin: opts.adminPin ?? PIN });
    token = login.body.token;
  }
  const auth = { authorization: `Bearer ${token}` };
  const seed: Ctx["seed"] = (grid, youtubeId, over = {}) => {
    const pos = (db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS n FROM schedule_items WHERE grid = ?").get(grid) as { n: number }).n;
    const isLive = grid === "live" ? 1 : 0;
    const row = {
      title: `Título ${youtubeId}`,
      channel_title: "Canal",
      duration_seconds: isLive ? 0 : 100,
      is_live: isLive,
      embeddable: 1,
      enabled: 1,
      position: pos,
      ...over,
    };
    const info = db
      .prepare(
        `INSERT INTO schedule_items (youtube_id, grid, title, channel_title, duration_seconds, thumbnail_url, is_live, embeddable, enabled, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'https://i.ytimg.com/x.jpg', ?, ?, ?, ?, 't', 't')`,
      )
      .run(youtubeId, grid, row.title, row.channel_title, row.duration_seconds, row.is_live, row.embeddable, row.enabled, row.position);
    return Number(info.lastInsertRowid);
  };
  return {
    app,
    db,
    clock,
    fake,
    token,
    auth,
    json,
    admin: (method, url, payload) => json(method, url, payload, auth),
    seed,
  };
}
