import { act, render, screen } from "@testing-library/react";
import App from "./App";
import { setYouTubeApiLoader } from "./lib/youtubePlayer";
import { FakeWebSocket, mkState, mkVideo, stubFetch } from "./test/fakes";

beforeEach(() => {
  localStorage.clear();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  setYouTubeApiLoader(() => new Promise(() => {}));
  stubFetch(() => ({ json: { serverTimeMs: Date.now(), state: mkState({ mode: "day", effectiveMode: "day" }), videos: [mkVideo(1)], nowPlaying: null } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  setYouTubeApiLoader();
  window.history.pushState({}, "", "/");
});

describe("rotas", () => {
  it("/ abre a TV (standby) sem link para /admin", async () => {
    window.history.pushState({}, "", "/");
    render(<App />);
    expect(await screen.findByRole("button", { name: "Ligar TV" })).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.querySelector('a[href*="admin"]')).toBeNull();
  });

  it("/admin abre o painel dos pais (login sem token)", () => {
    window.history.pushState({}, "", "/admin");
    render(<App />);
    expect(screen.getByRole("heading", { name: "Painel dos pais" })).toBeInTheDocument();
  });

  it("/grade redireciona para /admin com replaceState (sem nova entrada no histórico)", () => {
    window.history.pushState({}, "", "/grade");
    const len = window.history.length;
    const replace = vi.spyOn(window.history, "replaceState");
    render(<App />);
    expect(window.location.pathname).toBe("/admin");
    expect(replace).toHaveBeenCalled();
    expect(window.history.length).toBe(len);
    expect(screen.getByRole("heading", { name: "Painel dos pais" })).toBeInTheDocument();
    replace.mockRestore();
  });

  it("rota desconhecida mostra 'fora do ar' com volta para a TV", async () => {
    window.history.pushState({}, "", "/nada");
    render(<App />);
    expect(screen.getByText(/Canal fora do ar/)).toBeInTheDocument();
    await act(async () => screen.getByRole("link", { name: "Voltar para a TV" }).click());
    expect(window.location.pathname).toBe("/");
  });
});
