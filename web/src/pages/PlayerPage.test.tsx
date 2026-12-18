import { act, fireEvent, render, screen } from "@testing-library/react";
import { PlayerPage } from "./PlayerPage";
import { CACHE_KEY } from "../services/nowPlaying";
import { setYouTubeApiLoader, type YTPlayerOptions } from "../lib/youtubePlayer";
import type { ScheduleItem } from "../services/schedule";

const mk = (id: number, d: number): ScheduleItem => ({
  id, youtubeId: `yt${id}`, title: `Vídeo ${id}`, durationSeconds: d, thumbnailUrl: "", position: id,
  createdAt: "", updatedAt: "",
});
const A = mk(1, 100);
const B = mk(2, 50);
// total 150; T0 cai no segundo 40 do ciclo => A com offset 40
const T0 = 15_000_040_000;

class FakePlayer {
  static instances: FakePlayer[] = [];
  state = -1;
  time = 0;
  loadVideoById = vi.fn();
  seekTo = vi.fn();
  playVideo = vi.fn();
  destroy = vi.fn();
  getCurrentTime = vi.fn(() => this.time);
  getPlayerState = vi.fn(() => this.state);
  constructor(public el: HTMLElement, public opts: YTPlayerOptions) {
    FakePlayer.instances.push(this);
  }
  ready() { act(() => this.opts.events.onReady?.()); }
  emitState(data: number) { act(() => this.opts.events.onStateChange?.({ data })); }
  emitError(data: number) { act(() => this.opts.events.onError?.({ data })); }
}

const body = (items: ScheduleItem[]) => ({
  serverTimeMs: Date.now(),
  totalDurationSeconds: items.reduce((a, i) => a + i.durationSeconds, 0),
  items,
  nowPlaying: null,
});
const stubFetch = (items: ScheduleItem[]) => {
  const fn = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body(items)), { status: 200 })));
  vi.stubGlobal("fetch", fn);
  return fn;
};
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

let wakeRequest: ReturnType<typeof vi.fn>;
let wakeRelease: ReturnType<typeof vi.fn>;
let fullscreen: ReturnType<typeof vi.fn>;
let lock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  FakePlayer.instances = [];
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  setYouTubeApiLoader(() => Promise.resolve({ Player: FakePlayer }));
  wakeRelease = vi.fn(() => Promise.resolve());
  wakeRequest = vi.fn(() => Promise.resolve({ release: wakeRelease }));
  Object.defineProperty(navigator, "wakeLock", { value: { request: wakeRequest }, configurable: true });
  fullscreen = vi.fn(() => Promise.reject(new Error("negado")));
  lock = vi.fn(() => Promise.reject(new Error("negado")));
  document.documentElement.requestFullscreen = fullscreen as never;
  Object.defineProperty(window.screen, "orientation", { value: { lock }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setYouTubeApiLoader();
  delete (navigator as { wakeLock?: unknown }).wakeLock;
  delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
  delete (window.screen as { orientation?: unknown }).orientation;
});

/** Renderiza, espera o fetch e devolve o player pré-montado já "ready". */
async function mountReady(items: ScheduleItem[] = [A, B], onOpenGrade = vi.fn()) {
  stubFetch(items);
  const view = render(<PlayerPage onOpenGrade={onOpenGrade} />);
  await advance(0);
  const player = FakePlayer.instances[0];
  player.ready();
  return { player, onOpenGrade, view };
}
const powerOn = () => fireEvent.click(screen.getByRole("button", { name: "Ligar TV" }));

describe("estados de /", () => {
  it("carregando: role=status", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<PlayerPage onOpenGrade={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Sintonizando o sinal…");
  });

  it("vazio: 'Sem programação agora' sem botão ou link de Grade/Pais", async () => {
    stubFetch([]);
    render(<PlayerPage onOpenGrade={() => {}} />);
    await advance(0);
    expect(screen.getByText("Sem programação agora")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/pais|grade/i)).toBeNull();
    expect(FakePlayer.instances).toHaveLength(0);
  });

  it("erro sem cache: role=alert e Tentar novamente refaz GET /api/now-playing", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body([A])), { status: 200 })));
    vi.stubGlobal("fetch", fn);
    render(<PlayerPage onOpenGrade={() => {}} />);
    await advance(0);
    expect(screen.getByRole("alert")).toHaveTextContent(/sem sinal/i);
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls[1][0]).toBe("/api/now-playing");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Ligar TV" })).toBeInTheDocument();
  });

  it("erro de rede com cache válido mantém a TV funcionando (standby)", async () => {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ items: [A, B], totalDurationSeconds: 150, clockOffsetMs: 0, savedAtMs: 1 }),
    );
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    render(<PlayerPage onOpenGrade={() => {}} />);
    await advance(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Agora: Vídeo 1")).toBeInTheDocument();
  });

  it("standby: pílula 'Agora: <título>' atualizada pelo relógio e único botão 'Ligar TV'", async () => {
    await mountReady();
    expect(screen.getByText("Agora: Vídeo 1")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/pais|grade/i)).toBeNull();
    expect(screen.queryByTestId("touch-shield")).toBeNull();
    await advance(60_000); // A termina no segundo 100 do ciclo
    expect(screen.getByText("Agora: Vídeo 2")).toBeInTheDocument();
  });
});

describe("player", () => {
  it("pré-monta o player sem vídeo, com parâmetros do contrato e camada 100vw×100vh", async () => {
    const { player } = await mountReady();
    expect(player.loadVideoById).not.toHaveBeenCalled();
    expect(player.opts.playerVars).toEqual({
      controls: 0, disablekb: 1, fs: 0, modestbranding: 1, rel: 0, playsinline: 1,
      iv_load_policy: 3, cc_load_policy: 0, origin: window.location.origin,
    });
    const layer = player.el.closest(".fixed")!;
    expect(layer).toHaveClass("inset-0", "h-dvh", "w-screen", "bg-black", "overflow-hidden");
    expect(player.el.closest(".tv-player")).not.toBeNull();
  });

  it("Ligar TV: loadVideoById síncrono, fullscreen/orientação/Wake Lock, touch-shield e OSD de 3,5s", async () => {
    const { player } = await mountReady();
    fireEvent.click(screen.getByRole("button", { name: "Ligar TV" }));
    // síncrono dentro do gesto: nenhuma espera entre o clique e a chamada
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: "yt1", startSeconds: 40 });
    expect(fullscreen).toHaveBeenCalledWith({ navigationUI: "hide" });
    expect(lock).toHaveBeenCalledWith("landscape");
    await advance(0);
    expect(wakeRequest).toHaveBeenCalledWith("screen");
    expect(screen.queryByRole("button", { name: "Ligar TV" })).toBeNull();
    expect(screen.getByTestId("touch-shield")).toHaveClass("absolute", "inset-0", "z-10");
    const osd = screen.getByTestId("player-osd");
    expect(osd).toHaveTextContent("Ao vivo");
    expect(osd).toHaveTextContent("Vídeo 1");
    await advance(3499);
    expect(screen.getByTestId("player-osd")).toBeInTheDocument();
    await advance(1);
    expect(screen.queryByTestId("player-osd")).toBeNull();
  });

  it("Ligar TV antes do onReady carrega o vídeo assim que o player ficar pronto", async () => {
    stubFetch([A, B]);
    render(<PlayerPage onOpenGrade={() => {}} />);
    await advance(0);
    const player = FakePlayer.instances[0];
    powerOn();
    expect(player.loadVideoById).not.toHaveBeenCalled();
    player.ready();
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: "yt1", startSeconds: 40 });
  });

  it("falhas de fullscreen/orientation/Wake Lock não quebram nada", async () => {
    wakeRequest.mockRejectedValue(new Error("negado"));
    const { player } = await mountReady();
    powerOn();
    await advance(0);
    expect(player.loadVideoById).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("touch-shield")).toBeInTheDocument();
  });

  it("ENDED: cortina preta cobre o player, sem seek, até a virada para o próximo vídeo", async () => {
    const { player } = await mountReady();
    powerOn();
    player.loadVideoById.mockClear();
    player.time = 100; // longe do offset para provar que não há seek durante a cortina
    player.emitState(0);
    expect(screen.getByTestId("ended-curtain")).toHaveClass("absolute", "inset-0", "bg-black");
    await advance(30_000);
    expect(screen.getByTestId("ended-curtain")).toBeInTheDocument();
    expect(player.seekTo).not.toHaveBeenCalled();
    expect(player.loadVideoById).not.toHaveBeenCalled();
    await advance(30_000); // relógio chega ao segundo 100 => vídeo 2
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: "yt2", startSeconds: 0 });
    expect(screen.queryByTestId("ended-curtain")).toBeNull();
    expect(screen.getByTestId("player-osd")).toHaveTextContent("Vídeo 2");
  });

  it("cortina de carregamento: cobre ao ligar e sai 1000 ms após PLAYING", async () => {
    const { player } = await mountReady();
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
    powerOn();
    expect(screen.getByTestId("loading-curtain")).toHaveClass("absolute", "inset-0", "z-[5]", "bg-black");
    await advance(5000); // sem PLAYING a cortina permanece
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    player.emitState(1);
    await advance(999);
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    await advance(1);
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
    expect(screen.queryByTestId("ended-curtain")).toBeNull();
  });

  it("cortina de carregamento: OSD fica acima da cortina", async () => {
    await mountReady();
    powerOn();
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    expect(screen.getByTestId("player-osd")).toHaveClass("z-20");
  });

  it("cortina de carregamento: reaparece na troca de vídeo até PLAYING + 1000 ms", async () => {
    const { player } = await mountReady();
    powerOn();
    player.emitState(1);
    await advance(1000);
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
    await advance(59_000); // virada para o vídeo 2
    expect(player.loadVideoById).toHaveBeenLastCalledWith({ videoId: "yt2", startSeconds: 0 });
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    player.emitState(1);
    await advance(999);
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    await advance(1);
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
  });

  it("cortina de carregamento: troca de vídeo antes dos 1000 ms cancela o timer anterior", async () => {
    const { player } = await mountReady();
    powerOn();
    await advance(59_500);
    player.emitState(1); // timer de 1000 ms começa em 59,5 s
    await advance(500); // virada em 60 s: novo loadVideoById antes de o timer disparar
    expect(player.loadVideoById).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    await advance(600); // passou de 60,5 s: o timer antigo teria derrubado a cortina
    expect(screen.getByTestId("loading-curtain")).toBeInTheDocument();
    player.emitState(1);
    await advance(1000);
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
  });

  it("cortina de carregamento: ENDED antes dos 1000 ms cancela o timer e troca para ended-curtain", async () => {
    const { player } = await mountReady();
    powerOn();
    player.emitState(1);
    await advance(500);
    player.emitState(0);
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
    expect(screen.getByTestId("ended-curtain")).toBeInTheDocument();
    await advance(1000);
    expect(screen.getByTestId("ended-curtain")).toBeInTheDocument();
    expect(screen.queryByTestId("loading-curtain")).toBeNull();
  });

  it("grade de um só vídeo: recarrega na virada do ciclo mesmo com o mesmo youtubeId", async () => {
    const { player } = await mountReady([mk(1, 100)]);
    powerOn(); // ciclo 40
    player.emitState(0);
    player.loadVideoById.mockClear();
    await advance(60_000);
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: "yt1", startSeconds: 0 });
    expect(screen.queryByTestId("ended-curtain")).toBeNull();
  });

  it.each([100, 101, 150, 2, 5])("onError %i exclui o vídeo local e carrega o próximo elegível", async (code) => {
    const { player } = await mountReady();
    powerOn();
    player.loadVideoById.mockClear();
    player.emitError(code);
    // sobra só B (50s): ciclo 15_000_040 % 50 = 40
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: "yt2", startSeconds: 40 });
    expect(screen.getByTestId("player-osd")).toHaveTextContent("Vídeo 2");
  });

  it("onError em todos os vídeos mostra 'Sem programação agora'", async () => {
    const { player } = await mountReady();
    powerOn();
    player.emitError(150);
    player.emitError(101);
    expect(screen.getByText("Sem programação agora")).toBeInTheDocument();
    expect(player.destroy).toHaveBeenCalled();
    expect(screen.queryByTestId("touch-shield")).toBeNull();
  });

  it("onError com código não listado é ignorado", async () => {
    const { player } = await mountReady();
    powerOn();
    player.loadVideoById.mockClear();
    player.emitError(999);
    expect(player.loadVideoById).not.toHaveBeenCalled();
  });

  it("drift > 5s no ciclo de 1s chama seekTo; até 5s não", async () => {
    const { player } = await mountReady();
    powerOn();
    player.state = 1;
    player.time = 45; // offset 40
    await advance(1000); // offset agora 41 -> diff 4
    expect(player.seekTo).not.toHaveBeenCalled();
    player.time = 60;
    await advance(1000); // offset 42 -> diff 18
    expect(player.seekTo).toHaveBeenCalledWith(42, true);
  });

  it.each([-1, 3])("drift com player em estado %i (unstarted/buffering) não dispara seekTo", async (state) => {
    const { player } = await mountReady();
    powerOn();
    player.state = state;
    player.time = 0; // getCurrentTime() retorna 0 enquanto carrega
    await advance(3000);
    expect(player.seekTo).not.toHaveBeenCalled();
  });

  it("player pausado é retomado no ciclo de 1s", async () => {
    const { player } = await mountReady();
    powerOn();
    player.time = 40;
    player.state = 2;
    await advance(1000);
    expect(player.playVideo).toHaveBeenCalled();
  });

  it("visibilitychange para visible revalida, ressincroniza e pede Wake Lock de novo", async () => {
    const fn = stubFetch([A, B]);
    render(<PlayerPage onOpenGrade={() => {}} />);
    await advance(0);
    const player = FakePlayer.instances[0];
    player.ready();
    powerOn();
    await advance(0);
    expect(wakeRequest).toHaveBeenCalledTimes(1);
    const calls = fn.mock.calls.length;
    player.state = 1;
    player.time = 0; // dessincronizado enquanto a aba estava oculta
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fn.mock.calls.length).toBe(calls + 1);
    expect(player.seekTo).toHaveBeenCalledWith(40, true);
    expect(wakeRequest).toHaveBeenCalledTimes(2);
  });

  it("visibilitychange offline mantém o estado atual (sem alerta)", async () => {
    const { player } = await mountReady();
    powerOn();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("touch-shield")).toBeInTheDocument();
    expect(player.destroy).not.toHaveBeenCalled();
  });

  it("desmontar libera o Wake Lock e destrói o player", async () => {
    const { player, view } = await mountReady();
    powerOn();
    await advance(0);
    view.unmount();
    expect(wakeRelease).toHaveBeenCalled();
    expect(player.destroy).toHaveBeenCalled();
  });
});

describe("acesso oculto dentro de /", () => {
  it.each(["carregando", "vazio", "standby"])("segurar 3s no canto chama onOpenGrade (%s)", async (estado) => {
    const onOpenGrade = vi.fn();
    if (estado === "carregando") {
      vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
      render(<PlayerPage onOpenGrade={onOpenGrade} />);
    } else {
      stubFetch(estado === "vazio" ? [] : [A]);
      render(<PlayerPage onOpenGrade={onOpenGrade} />);
      await advance(0);
    }
    fireEvent.pointerDown(screen.getByTestId("hidden-parent-hotspot"));
    await advance(3000);
    expect(onOpenGrade).toHaveBeenCalledTimes(1);
  });

  it("com a TV ligada, o hotspot fica acima do touch-shield", async () => {
    await mountReady();
    powerOn();
    expect(screen.getByTestId("hidden-parent-hotspot")).toHaveClass("z-30");
    expect(screen.getByTestId("touch-shield")).toHaveClass("z-10");
  });
});
