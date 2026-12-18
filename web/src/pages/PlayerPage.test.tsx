import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { computeCamera, PlayerPage, ROOM_ZOOM_MAX, TV_SCREEN_BOUNDS } from "./PlayerPage";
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
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    // só resta o botão redondo discreto dos pais
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("data-testid"))).toEqual(["hidden-parent-hotspot"]);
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
  it("tema Dia (Gruvbox Light), pílula com canal, sem seletor de canal e botão 'Ligar TV'", async () => {
    await mountReady([A, B, N]);
    const standby = screen.getByTestId("standby");
    expect(standby).toHaveAttribute("data-theme", "day");
    expect(standby).toHaveClass("bg-[#fbf1c7]", "text-[#3c3836]");
    expect(pill()).toBe("Dia · Agora: Vídeo 1");
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    expect(screen.queryByRole("group", { name: "Canal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Auto" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ligar TV" })).toBeInTheDocument();
    expect(screen.getByTestId("hidden-parent-hotspot")).toHaveAttribute("data-theme", "day");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/admin|pin|1234/i)).toBeNull();
  });

  it("tema Noite no turno da noite", async () => {
    vi.setSystemTime(aligned(19, 0, 60, 10));
    await mountReady([A, N]);
    expect(screen.getByTestId("standby")).toHaveAttribute("data-theme", "night");
    expect(screen.getByTestId("standby")).toHaveClass("bg-[#1f1530]");
    expect(pill()).toBe("Noite · Agora: Vídeo Noite");
    expect(screen.getByTestId("hidden-parent-hotspot")).toHaveAttribute("data-theme", "night");
  });

  it("o modo vem só do servidor: comando dos pais troca a pílula (sem seletor local)", async () => {
    const { ws } = await mountReady([A, N, L]);
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, mode: "night", modeUntil: T0 + 3_600_000 }), videos: [A, N, L] });
    expect(pill()).toBe("Noite · Agora: Vídeo Noite");
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 3, mode: "live", modeUntil: T0 + 3_600_000 }), videos: [A, N, L] });
    expect(pill()).toBe("Ao vivo · Agora: Live 24h");
    expect(screen.queryByTestId("channel-picker")).toBeNull();
  });

  it("Ligar TV desvanece o Standby (sem botão) e remove-o após a transição", async () => {
    await mountReady();
    powerOn();
    expect(screen.queryByRole("button", { name: "Ligar TV" })).toBeNull();
    expect(screen.getByTestId("standby")).toHaveClass("opacity-0", "pointer-events-none", "transition-opacity");
    await advance(700);
    expect(screen.queryByTestId("standby")).toBeNull();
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
    expect(osd).toHaveAttribute("data-theme", "day");
    expect(osd).toHaveClass("bg-[#fbf1c7]/90", "text-[#3c3836]");
    expect(screen.getByTestId("osd-dot")).toHaveStyle({ backgroundColor: "#b57614" });
    expect(document.documentElement.requestFullscreen).toHaveBeenCalled();
    expect(navigator.wakeLock.request).toHaveBeenCalledWith("screen");
    await advance(3600);
    expect(screen.queryByTestId("player-osd")).toBeNull();
  });

  it("cortina de carregamento some 700 ms depois de PLAYING e o OSD reaparece; ENDED mostra ended-curtain e avisa o servidor", async () => {
    const { player, ws } = await mountReady();
    powerOn();
    player.emitState(1);
    await advance(699);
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

  it("OSD da Noite é lavanda e o da live (tema Dia) é vermelho Gruvbox, vindos do modo do servidor", async () => {
    const { player, ws } = await mountReady([A, N, L]);
    powerOn();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, mode: "night", modeUntil: T0 + 3_600_000 }), videos: [A, N, L] });
    expect(player.loadVideoById).toHaveBeenLastCalledWith({ videoId: "yt3", startSeconds: expect.any(Number) });
    expect(screen.getByTestId("osd-dot")).toHaveStyle({ backgroundColor: "#b4befe" });
    expect(screen.getByTestId("player-osd")).toHaveAttribute("data-theme", "night");
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 3, mode: "live", modeUntil: T0 + 3_600_000 }), videos: [A, N, L] });
    expect(screen.getByTestId("osd-dot")).toHaveStyle({ backgroundColor: "#cc241d" }); // live às 12h: tema Dia (Gruvbox)
    expect(screen.getByTestId("player-osd")).toHaveAttribute("data-channel", "live");
  });

  it("sem seletor de canal com o vídeo tocando; touch-shield segue ativo e o botão dos pais fica acima", async () => {
    await mountReady([A, N]);
    powerOn();
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    expect(screen.queryByRole("button", { name: "Auto" })).toBeNull();
    expect(screen.getByTestId("touch-shield")).toHaveClass("z-10");
    expect(screen.getByTestId("hidden-parent-hotspot")).toHaveClass("z-50", "bottom-3", "left-3");
    expect(screen.getByTestId("hidden-parent-hotspot")).toHaveAttribute("data-theme", "day");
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
  it("em sleep: imagem sleeping.jpeg em tela cheia, sem texto duplicado, sem Ligar TV e sem seletor", async () => {
    vi.setSystemTime(aligned(22, 0, 150, 0));
    await mountReady([A, B, N, L]);
    const sleep = screen.getByTestId("sleep-screen");
    expect(sleep).toHaveClass("fixed", "inset-0", "bg-[#050814]");
    const img = sleep.querySelector("img")!;
    expect(img.getAttribute("src")).toMatch(/sleeping\.jpeg$/);
    expect(img).toHaveClass("object-contain", "landscape:object-cover");
    expect(screen.queryByText("A TutoTV foi dormir")).toBeNull();
    expect(screen.queryByText(/Boa noite/)).toBeNull();
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ligar TV" })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("modo manual 'Dormir' com a TV ligada pausa o player, solta o Wake Lock e cobre a tela", async () => {
    const { player, ws } = await mountReady([A, B, N]);
    powerOn();
    await advance(0);
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, mode: "sleep", modeUntil: Date.now() + 3_600_000, childName: "Ana" }), videos: [A, B, N] });
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(wakeRelease).toHaveBeenCalled();
    expect(screen.getByTestId("sleep-screen")).toBeInTheDocument();
    expect(screen.queryByText(/Boa noite/)).toBeNull();
    expect(screen.queryByTestId("player-osd")).toBeNull();
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
    expect(screen.getByTestId("hidden-parent-hotspot")).toHaveAttribute("data-theme", "night");
  });

  it("ao acordar volta a tocar sem novo toque", async () => {
    const { player, ws } = await mountReady();
    powerOn();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, mode: "sleep", modeUntil: null }), videos: [A, B] });
    player.loadVideoById.mockClear();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 3 }), videos: [A, B] });
    expect(player.loadVideoById).toHaveBeenCalledWith(expect.objectContaining({ videoId: "yt1" }));
    expect(screen.queryByTestId("sleep-screen")).toBeNull();
  });

  it("relógio discreto na Tela de Dormir só com showClock", async () => {
    vi.setSystemTime(aligned(22, 0, 150, 0));
    await mountReady([A, B], mkState({ showClock: true }));
    expect(screen.getByTestId("sleep-screen")).toContainElement(screen.getByTestId("video-clock"));
  });

  it("o botão redondo de 3 s funciona na Tela de Dormir: sai do fullscreen e vai direto ao /admin", async () => {
    vi.setSystemTime(aligned(22, 0, 150, 0));
    const { onOpenAdmin } = await mountReady();
    fireEvent.pointerDown(screen.getByTestId("hidden-parent-hotspot"));
    await advance(3000);
    expect(fullscreenExit).toHaveBeenCalled();
    expect(onOpenAdmin).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("acesso dos pais pelo botão redondo (sem PIN na TV)", () => {
  const spot = () => screen.getByTestId("hidden-parent-hotspot");

  it("soltar antes de 3 s cancela o progresso sem navegar nem tocar no vídeo", async () => {
    const { player, onOpenAdmin } = await mountReady();
    powerOn();
    const loads = player.loadVideoById.mock.calls.length;
    fireEvent.pointerDown(spot());
    await advance(100);
    expect(screen.getByTestId("hidden-parent-ring")).toBeInTheDocument();
    await advance(2000);
    fireEvent.pointerUp(spot());
    expect(screen.queryByTestId("hidden-parent-ring")).toBeNull();
    await advance(5000);
    expect(onOpenAdmin).not.toHaveBeenCalled();
    expect(player.loadVideoById).toHaveBeenCalledTimes(loads);
    expect(player.pauseVideo).not.toHaveBeenCalled();
  });

  it("completar 3 s sai do fullscreen e abre /admin direto, sem modal de PIN", async () => {
    const { onOpenAdmin } = await mountReady();
    powerOn();
    fireEvent.pointerDown(spot());
    await advance(3000);
    expect(fullscreenExit).toHaveBeenCalled();
    expect(onOpenAdmin).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Digite o PIN")).toBeNull();
  });
});

describe("Modo Quarto com TV de Tubo ↔ Tela Cheia", () => {
  const screenEl = () => screen.getByTestId("tv-screen");
  const roomSrc = () => screen.getByTestId("room-bg").getAttribute("src");

  it("abre por padrão no Modo Quarto usando TV_SCREEN_BOUNDS e bg-room-day.png de dia", async () => {
    await mountReady();
    powerOn();
    expect(screenEl()).toHaveStyle({ top: TV_SCREEN_BOUNDS.top, left: TV_SCREEN_BOUNDS.left, width: TV_SCREEN_BOUNDS.width, height: TV_SCREEN_BOUNDS.height });
    expect(screenEl()).toHaveClass("absolute", "overflow-hidden", "rounded-[2.5%]");
    expect(screenEl()).not.toHaveClass("fixed");
    expect(screen.getByTestId("room")).toHaveClass("aspect-video");
    expect(TV_SCREEN_BOUNDS).toEqual({ top: "28.6%", left: "38.9%", width: "22.2%", height: "29.7%" });
    expect(roomSrc()).toMatch(/bg-room-day\.png$/);
    expect(screen.getByTestId("crt-overlay")).toHaveClass("pointer-events-none");
  });

  it("usa bg-room-night.png à noite", async () => {
    vi.setSystemTime(aligned(19, 0, 60, 10));
    await mountReady([A, N]);
    powerOn();
    expect(roomSrc()).toMatch(/bg-room-night\.png$/);
  });

  it("se a imagem falhar, remove a imagem e mantém o cenário CSS", async () => {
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

  it("cenário e tv-screen compartilham a câmera: zoom contínuo ao ligar, parado na moldura da TV", async () => {
    await mountReady();
    const cam = () => screen.getByTestId("room-camera");
    expect(cam()).toHaveAttribute("data-zoomed", "false");
    expect(cam().style.transform).toBe("none");
    expect(cam()).toContainElement(screen.getByTestId("room-bg"));
    expect(cam()).toContainElement(screenEl());
    expect(cam().style.transformOrigin).toBe("50% 43.45%");
    powerOn();
    expect(cam()).toHaveAttribute("data-zoomed", "true");
    expect(cam().style.transform).toMatch(/^translate\(.*\) scale\(/);
    expect(cam()).toHaveClass("room-camera");
    expect(screenEl()).not.toHaveClass("fixed");
  });

  it("Tela Cheia mantém o mesmo tv-screen fixo (sem transform no ancestral) e voltar reaproxima a câmera", async () => {
    const { ws } = await mountReady();
    powerOn();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, videoExpanded: true }), videos: [A, B] });
    expect(screen.getByTestId("room-camera").style.transform).toBe("none");
    expect(screenEl()).toHaveClass("fixed", "inset-0");
    // will-change: transform (classe room-camera) também cria containing block para `fixed`.
    expect(screen.getByTestId("room-camera")).not.toHaveClass("room-camera");
    expect(screen.getByTestId("room-camera").style.transform).toBe("none");
    expect(screen.getByTestId("room-camera").style.willChange).toBe("");
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 3, videoExpanded: false }), videos: [A, B] });
    expect(screen.getByTestId("room-camera").style.transform).toMatch(/^translate\(.*\) scale\(/);
  });

  it("sem seletor de canal em nenhum modo (Standby, Quarto, Tela Cheia, Sem programação)", async () => {
    const { ws } = await mountReady();
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    powerOn();
    expect(screen.queryByTestId("channel-picker")).toBeNull();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, videoExpanded: true }), videos: [A, B] });
    expect(screen.queryByTestId("channel-picker")).toBeNull();
  });

  it("iframe lógico 1920x1080 reduzido por scale dentro do tv-screen, sem encolher width/height", async () => {
    const { player } = await mountReady();
    expect(player.opts.width).toBe("1920");
    expect(player.opts.height).toBe("1080");
    const host = screen.getByTestId("tv-player");
    expect(screenEl()).toContainElement(host);
    expect(host.style.width).toBe("1920px");
    expect(host.style.height).toBe("1080px");
    expect(host.style.transform).toMatch(/translate\(-50%, -50%\) scale\(0\.\d+\)/);
    expect(player.opts.playerVars.cc_load_policy).toBe(0);
  });

  it("pede qualidade alta (highres/hd1080) em onReady e BUFFERING/PLAYING, e descarrega legendas em onReady/onApiChange", async () => {
    const { player } = await mountReady();
    expect(player.setPlaybackQualityRange).toHaveBeenCalledWith("hd1080", "highres");
    expect(player.setPlaybackQuality).toHaveBeenCalledWith("highres");
    expect(player.unloadModule).toHaveBeenCalledWith("captions");
    player.setPlaybackQualityRange.mockClear();
    player.setPlaybackQuality.mockClear();
    player.unloadModule.mockClear();
    powerOn();
    player.emitState(3);
    expect(player.setPlaybackQualityRange).toHaveBeenCalledTimes(1);
    player.emitState(1);
    expect(player.setPlaybackQualityRange).toHaveBeenCalledTimes(2);
    expect(player.setPlaybackQuality).toHaveBeenCalledTimes(2);
    player.emitState(2);
    expect(player.setPlaybackQualityRange).toHaveBeenCalledTimes(2);
    player.apiChange();
    expect(player.unloadModule).toHaveBeenCalledWith("captions");
  });

  it("falhas nas chamadas de qualidade/legendas são ignoradas silenciosamente", async () => {
    api([A, B]);
    render(<PlayerPage onOpenAdmin={() => {}} />);
    await advance(0);
    FakeWebSocket.last.open();
    const player = FakePlayer.instances[0];
    const boom = () => { throw new Error("indisponível"); };
    player.setPlaybackQualityRange.mockImplementation(boom);
    player.setPlaybackQuality.mockImplementation(boom);
    player.unloadModule.mockImplementation(boom);
    expect(() => { player.ready(); player.emitState(3); player.apiChange(); }).not.toThrow();
    powerOn();
    expect(player.loadVideoById).toHaveBeenCalled();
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

  it("Dormir: SleepScreen cobre a tela inteira, sem Tela Cheia da TV nem seletor", async () => {
    vi.setSystemTime(aligned(22, 0, 150, 0));
    await mountReady([A, B], mkState({ videoExpanded: true }));
    expect(screen.getByTestId("sleep-screen")).toHaveClass("fixed", "inset-0");
    const sleepImg = screen.getByTestId("sleep-screen").querySelector("img")!;
    expect(sleepImg).toHaveClass("object-contain", "landscape:object-cover");
    expect(sleepImg).not.toHaveClass("object-cover");
    expect(screenEl()).not.toHaveClass("fixed");
    expect(screen.getByTestId("room")).toHaveAttribute("data-theme", "night");
    expect(roomSrc()).toMatch(/bg-room-night\.png$/);
    expect(screen.queryByTestId("channel-picker")).toBeNull();
  });
});

describe("câmera responsiva", () => {
  const tvBox = (vw: number, vh: number) => {
    const c = computeCamera(vw, vh);
    const roomW = Math.max(vw, (vh * 16) / 9);
    const roomH = (roomW * 9) / 16;
    const w = (roomW * 0.222) * c.zoom;
    const h = (roomH * 0.297) * c.zoom;
    const cx = roomW * 0.5, cy = roomH * 0.4345;
    // posição final do centro da TV na viewport
    const px = (roomW - vw) / -2 + cx + c.tx;
    const py = (roomH - vh) / -2 + cy + c.ty;
    return { c, w, h, px, py };
  };

  it.each([
    [1920, 1080], [2560, 1080], [1366, 768], [1280, 720], [844, 390], [640, 360],
    [390, 844], [360, 640], [360, 780],
  ])("viewport %ix%i: TV inteira visível, centralizada e sem faixas vazias", (vw, vh) => {
    const { c, w, h, px, py } = tvBox(vw, vh);
    expect(c.zoom).toBeGreaterThanOrEqual(1);
    expect(c.zoom).toBeLessThanOrEqual(ROOM_ZOOM_MAX);
    expect(w).toBeLessThanOrEqual(vw * 0.9 + 0.5);
    expect(h).toBeLessThanOrEqual(vh * 0.9 + 0.5);
    expect(px - w / 2).toBeGreaterThanOrEqual(-0.5);
    expect(px + w / 2).toBeLessThanOrEqual(vw + 0.5);
    expect(py - h / 2).toBeGreaterThanOrEqual(-0.5);
    expect(py + h / 2).toBeLessThanOrEqual(vh + 0.5);
    // o quarto ampliado ainda cobre a viewport (sem faixas)
    const roomW = Math.max(vw, (vh * 16) / 9);
    const roomH = (roomW * 9) / 16;
    const ox = roomW * 0.5, oy = roomH * 0.4345;
    const left = (roomW - vw) / -2 + ox + c.tx - c.zoom * ox;
    const top = (roomH - vh) / -2 + oy + c.ty - c.zoom * oy;
    expect(left).toBeLessThanOrEqual(0.5);
    expect(left + c.zoom * roomW).toBeGreaterThanOrEqual(vw - 0.5);
    expect(top).toBeLessThanOrEqual(0.5);
    expect(top + c.zoom * roomH).toBeGreaterThanOrEqual(vh - 0.5);
  });

  it("desktop widescreen usa o zoom máximo; celular retrato reduz o zoom", () => {
    expect(computeCamera(1920, 1080).zoom).toBe(ROOM_ZOOM_MAX);
    expect(computeCamera(390, 844).zoom).toBeLessThan(1.5);
  });

  it("aplica o zoom da viewport, atualiza no resize e compensa a escala do HUD (OSD/relógio)", async () => {
    const setSize = (w: number, h: number) => {
      Object.defineProperty(window, "innerWidth", { value: w, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: h, configurable: true });
    };
    setSize(1280, 720);
    await mountReady();
    powerOn();
    const cam = () => screen.getByTestId("room-camera");
    expect(cam().style.transform).toContain(`scale(${ROOM_ZOOM_MAX})`);
    const hud = screen.getByTestId("tv-hud");
    expect(parseFloat(hud.style.transform.replace("scale(", ""))).toBeCloseTo(1 / ROOM_ZOOM_MAX, 4);
    expect(parseFloat(hud.style.width)).toBeCloseTo(ROOM_ZOOM_MAX * 100, 3);
    expect(screen.getByTestId("tv-screen")).toContainElement(hud);
    act(() => { setSize(390, 844); window.dispatchEvent(new Event("resize")); });
    const z = computeCamera(390, 844).zoom;
    expect(parseFloat(cam().style.transform.split("scale(")[1])).toBeCloseTo(z, 4);
    expect(parseFloat(screen.getByTestId("tv-hud").style.transform.replace("scale(", ""))).toBeCloseTo(1 / z, 4);
    setSize(1024, 768);
  });

  it("em Tela Cheia o HUD não é compensado", async () => {
    const { ws } = await mountReady();
    powerOn();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 2, videoExpanded: true }), videos: [A, B] });
    expect(screen.getByTestId("tv-hud").style.transform).toBe("");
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

  it("tema Dia usa Gruvbox Light", async () => {
    await mountReady();
    powerOn();
    expect(screen.getByTestId("video-clock")).toHaveClass("bg-[#fbf1c7]/85", "text-[#504945]");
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
