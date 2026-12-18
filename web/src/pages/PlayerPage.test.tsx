import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { PlayerPage, TV_SCREEN_BOUNDS } from "./PlayerPage";
import { setYouTubeApiLoader } from "../lib/youtubePlayer";
import { STATE_CACHE_KEY } from "../lib/useRealtime";
import type { PublicState, Video } from "../lib/types";
import { advance, aligned, FakePlayer, FakeWebSocket, mkState, mkVideo, stubFetch } from "../test/fakes";

const A = mkVideo(1);
const B = mkVideo(2, { title: "Vídeo 2" });
const N = mkVideo(3, { grid: "night", title: "Vídeo Noite", durationSeconds: 60 });
const L = mkVideo(4, { grid: "live", isLive: true, durationSeconds: 0, title: "Live 24h" });
// Dia 12:00 local; total 150 s; ciclo no segundo 40 => A com offset 40.
const T0 = aligned(12, 0, 150, 40);

let wakeRelease: ReturnType<typeof vi.fn>;
let fullscreenExit: ReturnType<typeof vi.fn>;

function api(videos: Video[], state: PublicState = mkState(), extra?: (req: { method: string; path: string; body: any }) => any) {
  return stubFetch((req) => {
    const custom = extra?.(req);
    if (custom) return custom;
    if (req.path === "/api/state") return { json: { serverTimeMs: Date.now(), state, videos, nowPlaying: null } };
    return { status: 404, json: { error: "Not Found" } };
  });
}

async function mountReady(videos: Video[] = [A, B], state?: PublicState, onOpenAdmin = vi.fn()) {
  api(videos, state);
  render(<PlayerPage onOpenAdmin={onOpenAdmin} />);
  await advance(0);
  const ws = FakeWebSocket.last;
  ws?.open();
  const player = FakePlayer.instances[0];
  player?.ready();
  return { player, ws, onOpenAdmin };
}
const powerOn = () => fireEvent.click(screen.getByRole("button", { name: "Ligar TV" }));
const pill = () => document.querySelector(".line-clamp-2")?.textContent;

beforeEach(() => {
  localStorage.clear();
  FakePlayer.instances = [];
  FakeWebSocket.instances = [];
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubGlobal("WebSocket", FakeWebSocket);
  setYouTubeApiLoader(() => Promise.resolve({ Player: FakePlayer }));
  wakeRelease = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "wakeLock", { value: { request: vi.fn(() => Promise.resolve({ release: wakeRelease })) }, configurable: true });
  fullscreenExit = vi.fn(() => Promise.resolve());
  document.documentElement.requestFullscreen = vi.fn(() => Promise.reject(new Error("negado"))) as never;
  (document as { exitFullscreen?: unknown }).exitFullscreen = fullscreenExit;
  Object.defineProperty(window.screen, "orientation", { value: { lock: vi.fn(() => Promise.reject(new Error("negado"))) }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setYouTubeApiLoader();
  delete (navigator as { wakeLock?: unknown }).wakeLock;
  delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
  delete (document as { exitFullscreen?: unknown }).exitFullscreen;
  delete (window.screen as { orientation?: unknown }).orientation;
});

describe("estados de /", () => {
  it("carregando: role=status", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<PlayerPage onOpenAdmin={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Sintonizando o sinal…");
  });

  it("vazio: 'Sem programação agora' sem botão ou link", async () => {
    await mountReady([]);
    expect(screen.getByText("Sem programação agora")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(FakePlayer.instances).toHaveLength(0);
  });

  it("erro sem cache: alerta e 'Tentar novamente' refaz GET /api/state", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockImplementation(async () =>
      new Response(JSON.stringify({ serverTimeMs: Date.now(), state: mkState(), videos: [A], nowPlaying: null }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fn);
    render(<PlayerPage onOpenAdmin={() => {}} />);
    await advance(0);
    expect(screen.getByRole("alert")).toHaveTextContent(/sem sinal/i);
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls[1][0]).toBe("/api/state");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Ligar TV" })).toBeInTheDocument();
  });

  it("offline com cache salvo mantém a TV funcionando", async () => {
    localStorage.setItem(STATE_CACHE_KEY, JSON.stringify({ state: mkState(), videos: [A, B], clockOffsetMs: 0 }));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    render(<PlayerPage onOpenAdmin={() => {}} />);
    await advance(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(pill()).toBe("Dia · Agora: Vídeo 1");
  });

  it("grava o último estado no cache offline ao receber estado", async () => {
    const { ws } = await mountReady();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, childName: "Ana" }), videos: [A, B] });
    const cached = JSON.parse(localStorage.getItem(STATE_CACHE_KEY)!);
    expect(cached.state.childName).toBe("Ana");
    expect(cached.videos).toHaveLength(2);
    expect(typeof cached.clockOffsetMs).toBe("number");
  });
});

describe("Standby", () => {
  it("tema Dia, pílula com canal, seletor curado só com canais tocáveis e botão 'Ligar TV'", async () => {
    await mountReady([A, B, N]);
    expect(screen.getByTestId("standby")).toHaveAttribute("data-theme", "day");
    expect(pill()).toBe("Dia · Agora: Vídeo 1");
    const picker = within(screen.getByTestId("channel-picker"));
    expect(picker.getAllByRole("button").map((b) => b.textContent)).toEqual(["Auto", "Dia", "Noite"]);
    expect(picker.getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Ligar TV" })).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/admin|pin|1234/i)).toBeNull();
  });

  it("tema Noite no turno da noite", async () => {
    vi.setSystemTime(aligned(19, 0, 60, 10));
    await mountReady([A, N]);
    expect(screen.getByTestId("standby")).toHaveAttribute("data-theme", "night");
    expect(pill()).toBe("Noite · Agora: Vídeo Noite");
  });

  it("mostra 'Lives 24h' quando há live tocável e escolher um canal troca a pílula", async () => {
    await mountReady([A, N, L]);
    const picker = within(screen.getByTestId("channel-picker"));
    expect(picker.getByRole("button", { name: "Lives 24h" })).toBeInTheDocument();
    fireEvent.click(picker.getByRole("button", { name: "Noite" }));
    expect(pill()).toBe("Noite · Agora: Vídeo Noite");
    fireEvent.click(picker.getByRole("button", { name: "Lives 24h" }));
    expect(pill()).toBe("Ao vivo · Agora: Live 24h");
  });

  it("comando manual dos pais (mode/modeUntil) volta a seleção para Auto", async () => {
    const { ws } = await mountReady([A, N]);
    fireEvent.click(within(screen.getByTestId("channel-picker")).getByRole("button", { name: "Noite" }));
    expect(pill()).toMatch(/^Noite/);
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, mode: "day", modeUntil: T0 + 3_600_000 }), videos: [A, N] });
    expect(pill()).toMatch(/^Dia/);
    expect(within(screen.getByTestId("channel-picker")).getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Player fullscreen", () => {
  it("Ligar TV carrega no offset do relógio, mostra touch-shield, cortina e OSD do canal", async () => {
    const { player } = await mountReady();
    powerOn();
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: "yt1", startSeconds: 40 });
    expect(screen.queryByRole("button", { name: "Ligar TV" })).toBeNull();
    expect(screen.getByTestId("touch-shield")).toBeInTheDocument();
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    const osd = screen.getByTestId("player-osd");
    expect(osd).toHaveAttribute("data-channel", "day");
    expect(osd).toHaveTextContent("Vídeo 1");
    expect(screen.getByTestId("osd-dot")).toHaveStyle({ backgroundColor: "#ffd23f" });
    expect(document.documentElement.requestFullscreen).toHaveBeenCalled();
    expect(navigator.wakeLock.request).toHaveBeenCalledWith("screen");
    await advance(3600);
    expect(screen.queryByTestId("player-osd")).toBeNull();
  });

  it("cortina de carregamento some 2,5 s depois de PLAYING e o OSD reaparece; ENDED mostra ended-curtain e avisa o servidor", async () => {
    const { player, ws } = await mountReady();
    powerOn();
    player.emitState(1);
    await advance(2499);
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    expect(screen.getByTestId("player-osd")).toBeInTheDocument();
    await advance(1);
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
    expect(screen.getByTestId("player-osd")).toHaveTextContent("Vídeo 1");
    await advance(3499);
    expect(screen.getByTestId("player-osd")).toBeInTheDocument();
    await advance(1);
    expect(screen.queryByTestId("player-osd")).toBeNull();
    player.emitState(0);
    expect(screen.getByTestId("ended-curtain")).toBeInTheDocument();
    expect(ws.messages("ended")).toEqual([{ type: "ended", youtubeId: "yt1" }]);
  });

  it("OSD da Noite é lavanda e o da live é rosa", async () => {
    const { player } = await mountReady([A, N, L]);
    powerOn();
    const picker = within(screen.getByTestId("channel-picker"));
    fireEvent.click(picker.getByRole("button", { name: "Noite" }));
    expect(player.loadVideoById).toHaveBeenLastCalledWith({ videoId: "yt3", startSeconds: expect.any(Number) });
    expect(screen.getByTestId("osd-dot")).toHaveStyle({ backgroundColor: "#b4befe" });
    fireEvent.click(picker.getByRole("button", { name: "Lives 24h" }));
    expect(screen.getByTestId("osd-dot")).toHaveStyle({ backgroundColor: "#ff3b6b" });
    expect(screen.getByTestId("player-osd")).toHaveAttribute("data-channel", "live");
  });

  it("seletor curado discreto fica acima do touch-shield e troca de canal; iframe segue sem pointer-events", async () => {
    const { player } = await mountReady([A, N]);
    powerOn();
    const picker = screen.getByTestId("channel-picker");
    expect(picker).toHaveClass("z-20");
    expect(screen.getByTestId("touch-shield")).toHaveClass("z-10");
    fireEvent.click(within(picker).getByRole("button", { name: "Noite" }));
    expect(player.loadVideoById).toHaveBeenLastCalledWith({ videoId: "yt3", startSeconds: expect.any(Number) });
    fireEvent.click(within(picker).getByRole("button", { name: "Auto" }));
    expect(player.loadVideoById).toHaveBeenLastCalledWith({ videoId: "yt1", startSeconds: 40 });
  });

  it("controla o mudo remotamente com mute()/unMute()", async () => {
    const { player, ws } = await mountReady();
    powerOn();
    expect(player.unMute).toHaveBeenCalled();
    player.mute.mockClear();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, muted: true }), videos: [A, B] });
    expect(player.mute).toHaveBeenCalled();
    player.unMute.mockClear();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 3, muted: false }), videos: [A, B] });
    expect(player.unMute).toHaveBeenCalled();
  });

  it("corrige drift só de vídeo gravado; live nunca recebe seekTo", async () => {
    const { player } = await mountReady([A, B, L], mkState({ mode: "live" }));
    powerOn();
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: "yt4", startSeconds: 0 });
    player.state = 1;
    player.time = 5000;
    await advance(3000);
    expect(player.seekTo).not.toHaveBeenCalled();
    expect(player.loadVideoById).toHaveBeenCalledTimes(1);
  });

  it("live em quarentena do servidor cai na grade gravada", async () => {
    const { player, ws } = await mountReady([A, B, L], mkState({ mode: "live" }));
    powerOn();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, mode: "live", liveQuarantineUntil: { yt4: Date.now() + 600_000 }, liveFallback: true }), videos: [A, B, L] });
    expect(player.loadVideoById).toHaveBeenLastCalledWith(expect.objectContaining({ videoId: "yt1" }));
  });

  it("drift de vídeo gravado dispara seekTo", async () => {
    const { player } = await mountReady();
    powerOn();
    player.state = 1;
    player.time = 100; // alvo ~ 41
    await advance(1000);
    expect(player.seekTo).toHaveBeenCalledWith(expect.any(Number), true);
  });

  it("envia status a cada 5 s com o que está passando", async () => {
    const { ws } = await mountReady();
    powerOn();
    ws.sent.length = 0;
    await advance(5000);
    const statuses = ws.messages("status") as Array<{ now: any }>;
    expect(statuses.length).toBeGreaterThanOrEqual(1);
    expect(statuses.at(-1)!.now).toMatchObject({ youtubeId: "yt1", grid: "day", isLive: false, durationSeconds: 100 });
    expect(statuses.at(-1)!.now.offsetSeconds).toBeGreaterThanOrEqual(40);
  });

  it("antes de ligar a TV o status é null", async () => {
    const { ws } = await mountReady();
    ws.sent.length = 0;
    await advance(5000);
    expect((ws.messages("status")[0] as { now: unknown }).now).toBeNull();
  });

  it("envia embedError (100/101/150) e pula o vídeo localmente", async () => {
    const { player, ws } = await mountReady();
    powerOn();
    player.emitError(150);
    expect(ws.messages("embedError")).toEqual([{ type: "embedError", youtubeId: "yt1", code: 150 }]);
    expect(player.loadVideoById).toHaveBeenLastCalledWith(expect.objectContaining({ videoId: "yt2" }));
  });

  it("erro em live aplica quarentena local e cai na grade", async () => {
    const { player, ws } = await mountReady([A, B, L], mkState({ mode: "live" }));
    powerOn();
    player.emitError(101);
    expect(ws.messages("embedError")[0]).toMatchObject({ youtubeId: "yt4", code: 101 });
    expect(player.loadVideoById).toHaveBeenLastCalledWith(expect.objectContaining({ videoId: "yt1" }));
  });

  it("reconecta o WebSocket com backoff exponencial (1 s, 2 s, ...)", async () => {
    const { ws } = await mountReady();
    expect(ws.url).toMatch(/\/ws\?role=player$/);
    ws.serverClose(1006);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await advance(1000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    FakeWebSocket.last.serverClose(1006);
    await advance(1999);
    expect(FakeWebSocket.instances).toHaveLength(2);
    await advance(1);
    expect(FakeWebSocket.instances).toHaveLength(3);
  });
});

describe("Tela de Dormir", () => {
  it("em sleep: mensagens, sem seletor de canal, sem Ligar TV e sem link", async () => {
    vi.setSystemTime(aligned(22, 0, 150, 0));
    await mountReady([A, B, N, L]);
    expect(screen.getByText("A TutoTV foi dormir")).toBeInTheDocument();
    expect(screen.getByText("Boa noite, Augusto")).toBeInTheDocument();
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("modo manual 'Dormir' com a TV ligada pausa o player, solta o Wake Lock e esconde o seletor", async () => {
    const { player, ws } = await mountReady([A, B, N]);
    powerOn();
    await advance(0);
    expect(screen.getByTestId("channel-picker")).toBeInTheDocument();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, mode: "sleep", modeUntil: Date.now() + 3_600_000, childName: "Ana" }), videos: [A, B, N] });
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(wakeRelease).toHaveBeenCalled();
    expect(screen.getByText("Boa noite, Ana")).toBeInTheDocument();
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    expect(screen.queryByTestId("player-osd")).toBeNull();
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
  });

  it("ao acordar volta a tocar sem novo toque", async () => {
    const { player, ws } = await mountReady();
    powerOn();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, mode: "sleep", modeUntil: null }), videos: [A, B] });
    player.loadVideoById.mockClear();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 3 }), videos: [A, B] });
    expect(player.loadVideoById).toHaveBeenCalledWith(expect.objectContaining({ videoId: "yt1" }));
    expect(screen.getByTestId("channel-picker")).toBeInTheDocument();
  });

  it("o acesso oculto continua disponível na Tela de Dormir", async () => {
    vi.setSystemTime(aligned(22, 0, 150, 0));
    await mountReady();
    fireEvent.pointerDown(screen.getByTestId("hidden-parent-hotspot"));
    await advance(3000);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("acesso oculto dos pais + PinModal", () => {
  const hold = async () => {
    fireEvent.pointerDown(screen.getByTestId("hidden-parent-hotspot"));
    await advance(3000);
  };
  const typePin = async (pin: string) => {
    for (const d of pin) fireEvent.click(screen.getByRole("button", { name: d }));
    await advance(0);
  };

  it("segurar 3 s abre o modal sem dica de PIN; menos que isso não abre", async () => {
    await mountReady();
    fireEvent.pointerDown(screen.getByTestId("hidden-parent-hotspot"));
    await advance(1400);
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    await advance(200);
    expect(screen.getByTestId("hidden-parent-ring")).toBeInTheDocument();
    fireEvent.pointerUp(screen.getByTestId("hidden-parent-hotspot"));
    await advance(5000);
    expect(screen.queryByRole("dialog")).toBeNull();
    await hold();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Digite o PIN" })).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/padrão|padrao|dica|default/i);
  });

  it("PIN errado mostra erro e mantém o modal; PIN certo guarda o token, sai do fullscreen e abre /admin", async () => {
    const posts: string[] = [];
    api([A, B], mkState(), (req) => {
      if (req.method === "POST" && req.path === "/api/auth") {
        posts.push(req.body.pin);
        return req.body.pin === "4321" ? { json: { token: "tok-123" } } : { status: 401, json: { error: "PIN inválido." } };
      }
    });
    const onOpenAdmin = vi.fn();
    render(<PlayerPage onOpenAdmin={onOpenAdmin} />);
    await advance(0);
    await hold();
    await typePin("1111");
    expect(screen.getByRole("alert")).toHaveTextContent("PIN incorreto");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onOpenAdmin).not.toHaveBeenCalled();
    expect(localStorage.getItem("tutotv:token")).toBeNull();
    await typePin("4321");
    expect(posts).toEqual(["1111", "4321"]);
    expect(localStorage.getItem("tutotv:token")).toBe("tok-123");
    expect(fullscreenExit).toHaveBeenCalled();
    expect(onOpenAdmin).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Cancelar fecha o modal", async () => {
    await mountReady();
    await hold();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Modo Quarto com TV de Tubo ↔ Tela Cheia", () => {
  const screenEl = () => screen.getByTestId("tv-screen");
  const roomSrc = () => screen.getByTestId("room-bg").getAttribute("src");

  it("abre por padrão no Modo Quarto usando TV_SCREEN_BOUNDS e bg-room-day.gif de dia", async () => {
    await mountReady();
    powerOn();
    expect(screenEl()).toHaveStyle({ top: TV_SCREEN_BOUNDS.top, left: TV_SCREEN_BOUNDS.left, width: TV_SCREEN_BOUNDS.width, height: TV_SCREEN_BOUNDS.height });
    expect(screenEl()).toHaveClass("absolute", "overflow-hidden", "rounded-[2.5%]");
    expect(screenEl()).not.toHaveClass("fixed");
    expect(screen.getByTestId("room")).toHaveClass("aspect-video");
    expect(roomSrc()).toMatch(/bg-room-day\.gif$/);
    expect(screen.getByTestId("crt-overlay")).toHaveClass("pointer-events-none");
  });

  it("usa bg-room-night.gif à noite", async () => {
    vi.setSystemTime(aligned(19, 0, 60, 10));
    await mountReady([A, N]);
    powerOn();
    expect(roomSrc()).toMatch(/bg-room-night\.gif$/);
  });

  it("se o .gif falhar, remove a imagem e mantém o cenário CSS", async () => {
    await mountReady();
    powerOn();
    fireEvent.error(screen.getByTestId("room-bg"));
    expect(screen.queryByTestId("room-bg")).toBeNull();
    expect(screen.getByTestId("room-fallback")).toBeInTheDocument();
  });

  it("expandir via WS usa o mesmo container, sem recriar o player nem recarregar o vídeo", async () => {
    const { player, ws } = await mountReady();
    powerOn();
    const before = screenEl();
    const loads = player.loadVideoById.mock.calls.length;
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, videoExpanded: true }), videos: [A, B] });
    expect(screenEl()).toBe(before);
    expect(screenEl()).toHaveClass("fixed", "inset-0", "w-screen", "h-screen", "rounded-none", "z-30", "transition-all", "duration-300");
    expect(FakePlayer.instances).toHaveLength(1);
    expect(player.destroy).not.toHaveBeenCalled();
    expect(player.loadVideoById).toHaveBeenCalledTimes(loads);
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 3, videoExpanded: false }), videos: [A, B] });
    expect(screenEl()).toBe(before);
    expect(screenEl()).toHaveClass("absolute");
    expect(player.destroy).not.toHaveBeenCalled();
    expect(player.loadVideoById).toHaveBeenCalledTimes(loads);
  });

  it("seletor de canal: no Standby e no Quarto sim; em Tela Cheia não", async () => {
    const { ws } = await mountReady();
    expect(screen.getByTestId("channel-picker")).toBeInTheDocument();
    powerOn();
    expect(screen.getByTestId("channel-picker")).toBeInTheDocument();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, videoExpanded: true }), videos: [A, B] });
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 3, videoExpanded: false }), videos: [A, B] });
    expect(screen.getByTestId("channel-picker")).toBeInTheDocument();
  });

  it("allowTouchExpand=false: sem botão discreto e o toque não expande", async () => {
    await mountReady();
    powerOn();
    expect(screen.queryByTestId("expand-toggle")).toBeNull();
    fireEvent.click(screen.getByTestId("touch-shield"));
    expect(screenEl()).not.toHaveClass("fixed");
  });

  it("allowTouchExpand=true: botão discreto e toque alternam Tela Cheia sem recarregar o vídeo", async () => {
    const { player, ws } = await mountReady([A, B], mkState({ allowTouchExpand: true }));
    powerOn();
    const loads = player.loadVideoById.mock.calls.length;
    fireEvent.click(screen.getByTestId("touch-shield"));
    expect(ws.messages("videoExpanded").at(-1)).toMatchObject({ expanded: true });
    expect(screenEl()).toHaveClass("fixed", "inset-0", "w-screen", "h-screen");
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Voltar para o Modo TV" }));
    expect(screenEl()).not.toHaveClass("fixed");
    expect(ws.messages("videoExpanded").at(-1)).toMatchObject({ expanded: false });
    fireEvent.click(screen.getByRole("button", { name: "Expandir para Tela Cheia" }));
    expect(screenEl()).toHaveClass("fixed");
    expect(ws.messages("videoExpanded")).toEqual([
      { type: "videoExpanded", expanded: true },
      { type: "videoExpanded", expanded: false },
      { type: "videoExpanded", expanded: true },
    ]);
    expect(FakePlayer.instances).toHaveLength(1);
    expect(player.loadVideoById).toHaveBeenCalledTimes(loads);
  });

  it("acesso oculto e PIN ficam acima da Tela Cheia", async () => {
    await mountReady([A, B], mkState({ videoExpanded: true }));
    powerOn();
    expect(screenEl()).toHaveClass("z-30");
    expect(screen.getByTestId("hidden-parent-hotspot")).toHaveClass("z-50");
  });

  it("Dormir: SleepScreen dentro da tela da TV, quarto noturno, sem Tela Cheia nem seletor", async () => {
    vi.setSystemTime(aligned(22, 0, 150, 0));
    await mountReady([A, B], mkState({ videoExpanded: true }));
    expect(screenEl()).toContainElement(screen.getByTestId("sleep-screen"));
    expect(screenEl()).not.toHaveClass("fixed");
    expect(screen.getByTestId("room")).toHaveAttribute("data-theme", "night");
    expect(roomSrc()).toMatch(/bg-room-night\.gif$/);
    expect(screen.queryByTestId("channel-picker")).toBeNull();
  });
});

describe("Relógio HH:MM", () => {
  // T0 = 12:00 em America/Sao_Paulo
  it("mostra a hora efetiva em 24 h dentro da tela da TV", async () => {
    await mountReady();
    powerOn();
    const clock = screen.getByTestId("video-clock");
    expect(clock).toHaveTextContent("12:00");
    expect(screen.getByTestId("tv-screen")).toContainElement(clock);
    expect(clock).toHaveClass("pointer-events-none", "font-mono", "top-2", "right-2");
    expect(clock).not.toHaveClass("opacity-45");
  });

  it("soma simulatedOffsetMs (ex.: +3 h30 -> 15:30)", async () => {
    await mountReady([A, B], mkState({ simulatedOffsetMs: 3.5 * 3_600_000 }));
    powerOn();
    expect(screen.getByTestId("video-clock")).toHaveTextContent("15:30");
  });

  it("no sleep fica visível com opacity-45", async () => {
    vi.setSystemTime(aligned(22, 0, 150, 0));
    await mountReady();
    expect(screen.getByTestId("video-clock")).toHaveClass("opacity-45");
    expect(screen.getByTestId("video-clock")).toHaveTextContent("22:00");
  });

  it("showClock=false não renderiza", async () => {
    await mountReady([A, B], mkState({ showClock: false }));
    powerOn();
    expect(screen.queryByTestId("video-clock")).toBeNull();
  });
});
