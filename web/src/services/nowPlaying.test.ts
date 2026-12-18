import { CACHE_KEY, fetchNowPlaying } from "./nowPlaying";

const item = {
  id: 1, youtubeId: "yt1", title: "Um", durationSeconds: 100, thumbnailUrl: "", position: 0,
  createdAt: "", updatedAt: "",
};
const body = (over = {}) => ({
  serverTimeMs: 1_734_480_000_000, totalDurationSeconds: 100, items: [item], nowPlaying: null, ...over,
});
const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(1_734_479_990_000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("fetchNowPlaying", () => {
  it("chama GET /api/now-playing, calcula clockOffsetMs e salva cache", async () => {
    const fn = vi.fn().mockResolvedValue(ok(body()));
    vi.stubGlobal("fetch", fn);
    const r = await fetchNowPlaying();
    expect(fn.mock.calls[0][0]).toBe("/api/now-playing");
    expect(r).toMatchObject({ clockOffsetMs: 10_000, source: "network", totalDurationSeconds: 100 });
    expect(r.items).toEqual([item]);
    expect(JSON.parse(localStorage.getItem(CACHE_KEY)!)).toEqual({
      items: [item], totalDurationSeconds: 100, clockOffsetMs: 10_000, savedAtMs: 1_734_479_990_000,
    });
  });

  it("em falha de rede com cache válido retorna o cache offline", async () => {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ items: [item], totalDurationSeconds: 100, clockOffsetMs: 777, savedAtMs: 1 }),
    );
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await fetchNowPlaying()).toMatchObject({ source: "cache", clockOffsetMs: 777, items: [item] });
  });

  it("em status 500 com cache também usa o cache", async () => {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ items: [item], totalDurationSeconds: 100, clockOffsetMs: 5, savedAtMs: 1 }),
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 500 })));
    expect((await fetchNowPlaying()).source).toBe("cache");
  });

  it("sem cache lança erro; cache vazio ou corrompido não conta", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(fetchNowPlaying()).rejects.toThrow();
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ items: [], totalDurationSeconds: 0, clockOffsetMs: 0, savedAtMs: 1 }),
    );
    await expect(fetchNowPlaying()).rejects.toThrow();
    localStorage.setItem(CACHE_KEY, "{lixo");
    await expect(fetchNowPlaying()).rejects.toThrow();
  });

  it("payload inválido é tratado como falha", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok({ items: "x" })));
    await expect(fetchNowPlaying()).rejects.toThrow();
  });

  it("grade vazia da rede é retornada (sem usar cache antigo)", async () => {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ items: [item], totalDurationSeconds: 100, clockOffsetMs: 5, savedAtMs: 1 }),
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok(body({ items: [], totalDurationSeconds: 0 }))));
    expect(await fetchNowPlaying()).toMatchObject({ source: "network", items: [] });
  });
});
