import { afterEach, describe, expect, it } from "vitest";
import { at, makeCtx, type Ctx } from "./helpers.js";

let ctx: Ctx;
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  await ctx?.app.close().catch(() => {});
});

interface Client {
  ws: WebSocket;
  msgs: any[];
  closed: Promise<number>;
  next: (pred: (m: any) => boolean, ms?: number) => Promise<any>;
  send: (m: unknown) => void;
}

let base = "";
async function listen() {
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  const addr = ctx.app.server.address() as { port: number };
  base = `ws://127.0.0.1:${addr.port}`;
}

function connect(path: string): Promise<Client> {
  const ws = new WebSocket(`${base}${path}`);
  sockets.push(ws);
  const msgs: any[] = [];
  const waiters: Array<{ pred: (m: any) => boolean; resolve: (m: any) => void }> = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data));
    msgs.push(m);
    for (const w of [...waiters]) {
      if (w.pred(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(m);
      }
    }
  });
  const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
  const client: Client = {
    ws,
    msgs,
    closed,
    send: (m) => ws.send(JSON.stringify(m)),
    next: (pred, ms = 2000) => {
      const hit = msgs.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout; recebidas: ${JSON.stringify(msgs)}`)), ms);
        waiters.push({ pred, resolve: (m) => (clearTimeout(t), resolve(m)) });
      });
    },
  };
  return new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve(client));
    ws.addEventListener("error", () => reject(new Error("falha ao conectar")));
    ws.addEventListener("close", () => resolve(client)); // fechamento imediato (4401)
  });
}

const isState = (m: any) => m.type === "state";
const status = (online: boolean) => (m: any) => m.type === "status" && m.online === online;
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const nowStatus = {
  youtubeId: "dia00000001",
  title: "T",
  channelTitle: "C",
  thumbnailUrl: "https://i.ytimg.com/x.jpg",
  grid: "day",
  isLive: false,
  offsetSeconds: 42,
  durationSeconds: 100,
  updatedAtMs: 123,
};

describe("WebSocket /ws", () => {
  it("player conecta sem token e recebe state (com state, videos e serverTimeMs)", async () => {
    ctx = await makeCtx();
    ctx.seed("day", "dia00000001");
    await listen();
    const p = await connect("/ws?role=player");
    const m = await p.next(isState);
    expect(m).toMatchObject({ type: "state", serverTimeMs: ctx.clock.now, state: { version: 1, effectiveMode: "day" } });
    expect(m.videos).toHaveLength(1);
    expect(p.msgs.some((x) => x.type === "status")).toBe(false);
  });

  it("state via WS expõe playlistId e playlistTitle em ordem por position", async () => {
    ctx = await makeCtx();
    ctx.seed("day", "dia00000001");
    const id2 = ctx.seed("day", "dia00000002");
    ctx.db.prepare("UPDATE schedule_items SET playlist_id='PLw', playlist_title='W' WHERE id = ?").run(id2);
    await listen();
    const p = await connect("/ws?role=player");
    const m = await p.next(isState);
    expect(m.videos.map((v: any) => [v.youtubeId, v.playlistId, v.playlistTitle])).toEqual([
      ["dia00000001", null, null],
      ["dia00000002", "PLw", "W"],
    ]);
  });

  it("admin com token válido recebe state e status {online:false, now:null}", async () => {
    ctx = await makeCtx();
    await listen();
    const a = await connect(`/ws?role=admin&token=${ctx.token}`);
    await a.next(isState);
    expect(await a.next((m) => m.type === "status")).toEqual({ type: "status", online: false, now: null });
  });

  it("admin sem token ou com token inválido fecha com 4401", async () => {
    ctx = await makeCtx();
    await listen();
    const a = await connect("/ws?role=admin");
    expect(await a.closed).toBe(4401);
    const b = await connect("/ws?role=admin&token=lixo");
    expect(await b.closed).toBe(4401);
    expect(a.msgs).toEqual([]);
    expect(b.msgs).toEqual([]);
  });

  it("player envia status -> admin recebe {online:true, now}; ao desconectar -> online:false", async () => {
    ctx = await makeCtx();
    await listen();
    const a = await connect(`/ws?role=admin&token=${ctx.token}`);
    await a.next(status(false));
    const p = await connect("/ws?role=player");
    await a.next(status(true));
    p.send({ type: "status", now: nowStatus });
    const m = await a.next((x) => x.type === "status" && x.now !== null);
    expect(m).toEqual({ type: "status", online: true, now: nowStatus });
    p.ws.close();
    const off = await a.next((x) => x.type === "status" && x.online === false && a.msgs.indexOf(x) > a.msgs.indexOf(m));
    expect(off).toEqual({ type: "status", online: false, now: null });
  });

  it("status inválido do player é ignorado", async () => {
    ctx = await makeCtx();
    await listen();
    const a = await connect(`/ws?role=admin&token=${ctx.token}`);
    const p = await connect("/ws?role=player");
    await a.next(status(true));
    const before = a.msgs.length;
    p.ws.send("não é json");
    p.send({ type: "status", now: 5 });
    p.send({ type: "desconhecido" });
    p.send({ type: "status", now: null });
    await a.next((m) => m.type === "status" && a.msgs.indexOf(m) >= before);
    expect(a.msgs.slice(before).filter((m) => m.type === "status")).toEqual([{ type: "status", online: true, now: null }]);
  });

  it("mutação REST faz broadcast de state para player e admin", async () => {
    ctx = await makeCtx();
    await listen();
    const a = await connect(`/ws?role=admin&token=${ctx.token}`);
    const p = await connect("/ws?role=player");
    await a.next(isState);
    await p.next(isState);
    await ctx.admin("POST", "/api/control", { muted: true });
    const onP = await p.next((m) => isState(m) && m.state.version === 2);
    const onA = await a.next((m) => isState(m) && m.state.version === 2);
    expect(onP.state.muted).toBe(true);
    expect(onA.state.muted).toBe(true);
  });

  it("ended com sleepAfterCurrent -> sleep até o próximo dayStart, zera flag e faz broadcast; duplicado é inofensivo", async () => {
    ctx = await makeCtx({ start: at(12) });
    await listen();
    await ctx.admin("POST", "/api/control", { sleepAfterCurrent: true });
    const p = await connect("/ws?role=player");
    await p.next((m) => isState(m) && m.state.sleepAfterCurrent === true);
    p.send({ type: "ended", youtubeId: "dia00000001" });
    const m = await p.next((x) => isState(x) && x.state.mode === "sleep");
    expect(m.state).toMatchObject({
      effectiveMode: "sleep",
      modeUntil: at(7, 0, 0, 1),
      sleepAfterCurrent: false,
    });
    const v = m.state.version;
    p.send({ type: "ended", youtubeId: "dia00000001" });
    await delay(100);
    expect((await ctx.json("GET", "/api/state")).body.state.version).toBe(v);
  });

  it("ended sem sleepAfterCurrent não muda nada", async () => {
    ctx = await makeCtx();
    await listen();
    const p = await connect("/ws?role=player");
    await p.next(isState);
    p.send({ type: "ended", youtubeId: "dia00000001" });
    await delay(100);
    expect((await ctx.json("GET", "/api/state")).body.state).toMatchObject({ mode: "auto", version: 1 });
  });

  it.each([100, 101, 150])("embedError %i em vídeo gravado -> embeddable=0, enabled=0 e broadcast", async (code) => {
    ctx = await makeCtx();
    ctx.seed("day", "dia00000001");
    ctx.seed("day", "dia00000002");
    await listen();
    const p = await connect("/ws?role=player");
    await p.next(isState);
    p.send({ type: "embedError", youtubeId: "dia00000001", code });
    const m = await p.next((x) => isState(x) && x.state.version === 2);
    expect(m.videos.find((v: any) => v.youtubeId === "dia00000001")).toMatchObject({ embeddable: false, enabled: false });
    expect(m.videos.find((v: any) => v.youtubeId === "dia00000002")).toMatchObject({ embeddable: true, enabled: true });
    expect(ctx.db.prepare("SELECT embeddable, enabled FROM schedule_items WHERE youtube_id = 'dia00000001'").get()).toEqual({
      embeddable: 0,
      enabled: 0,
    });
  });

  it("embedError em live -> quarentena de 10 min + fallback; expira depois", async () => {
    ctx = await makeCtx({ start: at(12) });
    ctx.seed("live", "live0000001");
    ctx.seed("day", "dia00000001");
    await listen();
    await ctx.admin("POST", "/api/control", { mode: "live" });
    const p = await connect("/ws?role=player");
    await p.next((m) => isState(m) && m.state.liveFallback === false);
    p.send({ type: "embedError", youtubeId: "live0000001", code: 150 });
    const m = await p.next((x) => isState(x) && x.state.liveFallback === true);
    expect(m.state.liveQuarantineUntil).toEqual({ live0000001: at(12) + 10 * 60 * 1000 });
    expect(m.videos.find((v: any) => v.youtubeId === "live0000001")).toMatchObject({ embeddable: true, enabled: true });
    expect((await ctx.json("GET", "/api/state")).body.nowPlaying.item.youtubeId).toBe("dia00000001");
    ctx.clock.now = at(12, 10);
    const after = (await ctx.json("GET", "/api/state")).body;
    expect(after.state).toMatchObject({ liveFallback: false, liveQuarantineUntil: {} });
    expect(after.nowPlaying.item.youtubeId).toBe("live0000001");
  });

  it("embedError com código desconhecido ou vídeo inexistente é ignorado", async () => {
    ctx = await makeCtx();
    ctx.seed("day", "dia00000001");
    await listen();
    const p = await connect("/ws?role=player");
    await p.next(isState);
    p.send({ type: "embedError", youtubeId: "dia00000001", code: 2 });
    p.send({ type: "embedError", youtubeId: "naoexiste01", code: 150 });
    await delay(100);
    const st = (await ctx.json("GET", "/api/state")).body;
    expect(st.state.version).toBe(1);
    expect(st.videos[0]).toMatchObject({ embeddable: true, enabled: true });
  });

  it("admin não consegue enviar comandos de player (ended é ignorado)", async () => {
    ctx = await makeCtx();
    await listen();
    await ctx.admin("POST", "/api/control", { sleepAfterCurrent: true });
    const a = await connect(`/ws?role=admin&token=${ctx.token}`);
    await a.next(isState);
    a.send({ type: "ended", youtubeId: "dia00000001" });
    await delay(100);
    expect((await ctx.json("GET", "/api/state")).body.state).toMatchObject({ mode: "auto", sleepAfterCurrent: true });
  });
});

describe("WebSocket videoExpanded (toque na TV)", () => {
  it("com allowTouchExpand=true atualiza videoExpanded, incrementa version e faz broadcast ao admin", async () => {
    ctx = await makeCtx();
    await listen();
    expect((await ctx.admin("PUT", "/api/settings", { allowTouchExpand: true })).status).toBe(200);
    const a = await connect(`/ws?role=admin&token=${ctx.token}`);
    const first = await a.next(isState);
    const p = await connect("/ws?role=player");
    p.send({ type: "videoExpanded", expanded: true });
    const m = await a.next((x) => x.type === "state" && x.state.videoExpanded === true);
    expect(m.state.version).toBeGreaterThan(first.state.version);
    p.send({ type: "videoExpanded", expanded: false });
    await a.next((x) => x.type === "state" && x.state.videoExpanded === false && x.state.version > m.state.version);
  });

  it("com allowTouchExpand=false é ignorado: sem mudança de estado nem broadcast", async () => {
    ctx = await makeCtx();
    await listen();
    const a = await connect(`/ws?role=admin&token=${ctx.token}`);
    await a.next(isState);
    const p = await connect("/ws?role=player");
    await a.next(status(true));
    const before = a.msgs.filter(isState).length;
    p.send({ type: "videoExpanded", expanded: true });
    await delay(150);
    expect(a.msgs.filter(isState).length).toBe(before);
    expect(a.msgs.filter(isState).every((x) => x.state.videoExpanded === false)).toBe(true);
  });

  it("expanded não booleano é ignorado mesmo com allowTouchExpand=true", async () => {
    ctx = await makeCtx();
    await listen();
    await ctx.admin("PUT", "/api/settings", { allowTouchExpand: true });
    const a = await connect(`/ws?role=admin&token=${ctx.token}`);
    await a.next(isState);
    const p = await connect("/ws?role=player");
    await a.next(status(true));
    const before = a.msgs.filter(isState).length;
    p.send({ type: "videoExpanded", expanded: "true" });
    p.send({ type: "videoExpanded" });
    await delay(150);
    expect(a.msgs.filter(isState).length).toBe(before);
  });
});

describe("/ws não cai no fallback SPA", () => {
  it("GET /ws sem upgrade não devolve index.html", async () => {
    ctx = await makeCtx();
    const res = await ctx.app.inject("/ws");
    expect(res.body).not.toContain("<html");
  });
});
