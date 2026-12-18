import { act, fireEvent, render, screen } from "@testing-library/react";
import App from "./App";
import { setYouTubeApiLoader } from "./lib/youtubePlayer";

const item = {
  id: 1, youtubeId: "yt1", title: "Desenho 1", durationSeconds: 100, thumbnailUrl: "https://i.ytimg.com/vi/yt1/hqdefault.jpg", position: 0,
  createdAt: "", updatedAt: "",
};
const nowPlaying = (items: unknown[]) =>
  new Response(
    JSON.stringify({ serverTimeMs: Date.now(), totalDurationSeconds: items.length ? 100 : 0, items, nowPlaying: null }),
    { status: 200 },
  );
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  localStorage.clear();
  window.history.pushState({}, "", "/");
  setYouTubeApiLoader(() => new Promise(() => {}));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setYouTubeApiLoader();
  window.history.pushState({}, "", "/");
});

describe("App em /", () => {
  it("carregando: role=status e sem MainNav", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent("Sintonizando o sinal…");
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("vazio: 'Sem programação agora' sem link ou botão para Grade/Pais", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(nowPlaying([]))));
    render(<App />);
    expect(await screen.findByText("Sem programação agora")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByText(/pais|grade/i)).toBeNull();
  });

  it("erro sem cache: alerta e Tentar novamente refaz GET /api/now-playing", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockImplementation(() => Promise.resolve(nowPlaying([item])));
    vi.stubGlobal("fetch", fn);
    render(<App />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByRole("button", { name: "Ligar TV" })).toBeInTheDocument();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls.every(([u]) => u === "/api/now-playing")).toBe(true);
  });

  it("standby: pílula e único botão, sem link visível para /grade", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(nowPlaying([item]))));
    render(<App />);
    expect(await screen.findByText("Agora: Desenho 1")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("banner")).toBeNull();
  });

  it("segurar 3s no canto superior esquerdo navega para /grade com cabeçalho e MainNav", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(nowPlaying([item]))));
    render(<App />);
    await advance(0);
    fireEvent.pointerDown(screen.getByTestId("hidden-parent-hotspot"));
    await advance(3000);
    expect(window.location.pathname).toBe("/grade");
    expect(screen.getByRole("navigation", { name: "Navegação principal" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "TutoTV" })).toBeInTheDocument();
    expect(screen.queryByTestId("hidden-parent-hotspot")).toBeNull();
  });
});
