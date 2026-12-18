import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminPage } from "./AdminPage";
import type { PublicState, Video } from "../lib/types";
import { FakeWebSocket, mkState, mkVideo, nowStatus, stubFetch, type Handler } from "../test/fakes";

type Req = Parameters<Handler>[0];

let state: PublicState;
let videos: Video[];
let calls: Req[];
let override: ((req: Req) => ReturnType<Handler> | undefined) | null;

const bundle = () => ({ serverTimeMs: Date.now(), state, videos });

function server() {
  return stubFetch((req) => {
    calls.push(req);
    const o = override?.(req);
    if (o) return o;
    const { method, path, body } = req;
    if (method === "GET" && path === "/api/state") return { json: { ...bundle(), nowPlaying: null } };
    if (method === "POST" && path === "/api/auth") return body.pin === "1234" ? { json: { token: "tok" } } : { status: 401, json: { error: "PIN inválido." } };
    if (req.auth !== "Bearer tok") return { status: 401, json: { error: "Não autorizado." } };
    state = { ...state, version: state.version + 1 };
    if (method === "POST" && path === "/api/control") {
      state = { ...state, ...body, ...(body.mode ? { mode: body.mode, modeUntil: body.mode === "auto" ? null : Date.UTC(2026, 11, 18, 21, 30) } : {}) };
      return { json: bundle() };
    }
    if (method === "POST" && path === "/api/control/skip") return { json: bundle() };
    if (method === "POST" && path === "/api/import") {
      return { status: 201, json: { added: 2, blocked: 1, duplicates: 3, movedToLive: 4, ignoredMixes: 5, errors: ["Link de canal /live não tem ID fixo, cole o link do vídeo da live."], notFound: ["abcdefghijk"], ...bundle() } };
    }
    if (method === "PATCH" && path.startsWith("/api/videos/")) {
      const id = Number(path.split("/").pop());
      videos = videos.map((v) => (v.id === id ? { ...v, enabled: body.enabled } : v));
      return { json: { video: videos.find((v) => v.id === id), ...bundle() } };
    }
    if (method === "PUT" && path === "/api/videos/reorder") {
      videos = videos.map((v) => (v.grid === body.grid ? { ...v, position: body.ids.indexOf(v.id) } : v));
      return { json: bundle() };
    }
    if (method === "DELETE" && path.startsWith("/api/videos/")) {
      videos = videos.filter((v) => v.id !== Number(path.split("/").pop()));
      return { json: bundle() };
    }
    if (method === "PUT" && path === "/api/settings") {
      const { simulatedTimeIso, ...rest } = body;
      state = { ...state, ...rest, ...(simulatedTimeIso !== undefined ? { simulatedOffsetMs: simulatedTimeIso === null ? null : 3_600_000 } : {}) };
      return { json: bundle() };
    }
    if (method === "PUT" && path === "/api/pin") return body.current === "1234" ? { json: { ok: true } } : { status: 401, json: { error: "PIN atual incorreto." } };
    return { status: 404, json: { error: "Not Found" } };
  });
}
const last = (method: string, path: string) => [...calls].reverse().find((c) => c.method === method && c.path === path);

async function openPanel() {
  localStorage.setItem("tutotv:token", "tok");
  render(<AdminPage onOpenTv={onOpenTv} />);
  await screen.findByRole("tablist");
  const ws = FakeWebSocket.last;
  ws.open();
  return ws;
}
let onOpenTv: () => void;
const tab = (name: string) => userEvent.click(screen.getByRole("tab", { name }));

beforeEach(() => {
  localStorage.clear();
  FakeWebSocket.instances = [];
  calls = [];
  override = null;
  onOpenTv = vi.fn();
  state = mkState();
  videos = [
    mkVideo(1, { title: "Dia A", durationSeconds: 100 }),
    mkVideo(2, { title: "Dia B", durationSeconds: 200 }),
    mkVideo(3, { title: "Dia Bloqueado", embeddable: false, enabled: false }),
    mkVideo(4, { grid: "night", title: "Noite A", durationSeconds: 60 }),
    mkVideo(5, { grid: "live", isLive: true, durationSeconds: 0, title: "Live A" }),
  ];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  server();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("login", () => {
  it("sem token mostra o PinPad, valida em POST /api/auth, guarda o token e abre o painel", async () => {
    const user = userEvent.setup();
    render(<AdminPage onOpenTv={onOpenTv} />);
    expect(screen.getByRole("heading", { name: "Painel dos pais" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    for (const d of "1234") await user.click(screen.getByRole("button", { name: d }));
    expect(await screen.findByRole("tablist")).toBeInTheDocument();
    expect(last("POST", "/api/auth")!.body).toEqual({ pin: "1234" });
    expect(localStorage.getItem("tutotv:token")).toBe("tok");
  });

  it("PIN errado mostra erro, limpa os dígitos e não grava token", async () => {
    const user = userEvent.setup();
    render(<AdminPage onOpenTv={onOpenTv} />);
    for (const d of "9999") await user.click(screen.getByRole("button", { name: d }));
    expect(await screen.findByText("PIN incorreto. Tente de novo.")).toBeInTheDocument();
    expect(screen.getAllByTestId("pin-dot").every((d) => d.dataset.filled === "false")).toBe(true);
    expect(localStorage.getItem("tutotv:token")).toBeNull();
  });

  it("WebSocket do admin usa o token e fechar com 4401 limpa o token e volta ao login", async () => {
    const ws = await openPanel();
    expect(ws.url).toMatch(/\/ws\?role=admin&token=tok$/);
    ws.serverClose(4401);
    expect(await screen.findByRole("heading", { name: "Painel dos pais" })).toBeInTheDocument();
    expect(localStorage.getItem("tutotv:token")).toBeNull();
  });

  it("401 numa ação limpa o token e volta ao login", async () => {
    await openPanel();
    override = (r) => (r.path === "/api/control" ? { status: 401, json: { error: "Sessão expirada." } } : undefined);
    await userEvent.click(screen.getByRole("button", { name: "Mudo" }));
    expect(await screen.findByRole("heading", { name: "Painel dos pais" })).toBeInTheDocument();
    expect(localStorage.getItem("tutotv:token")).toBeNull();
  });

  it("Sair limpa o token", async () => {
    await openPanel();
    await userEvent.click(screen.getByRole("button", { name: "Sair" }));
    expect(screen.getByRole("heading", { name: "Painel dos pais" })).toBeInTheDocument();
    expect(localStorage.getItem("tutotv:token")).toBeNull();
  });
});

describe("cabeçalho e estados", () => {
  it("indicador Tablet online/offline segue as mensagens de status do WS", async () => {
    const ws = await openPanel();
    expect(screen.getByText("Tablet offline")).toBeInTheDocument();
    ws.serverSend({ type: "status", online: true, now: null });
    expect(screen.getByText("Tablet online")).toBeInTheDocument();
    ws.serverSend({ type: "status", online: false, now: null });
    expect(screen.getByText("Tablet offline")).toBeInTheDocument();
  });

  it("'Abrir TV' é um link para / e navega sem recarregar", async () => {
    await openPanel();
    const link = screen.getByRole("link", { name: "Abrir TV" });
    expect(link).toHaveAttribute("href", "/");
    await userEvent.click(link);
    expect(onOpenTv).toHaveBeenCalled();
  });

  it("carregando, erro com 'Tentar novamente' e sucesso", async () => {
    let fail = true;
    override = (r) => (r.path === "/api/state" && fail ? { status: 500, json: { error: "Servidor fora do ar." } } : undefined);
    localStorage.setItem("tutotv:token", "tok");
    render(<AdminPage onOpenTv={onOpenTv} />);
    expect(screen.getByText("Carregando o painel…")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Servidor fora do ar.");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByRole("tablist")).toBeInTheDocument();
  });

  it("aba vazia mostra mensagem de vazio", async () => {
    videos = [];
    await openPanel();
    expect(screen.getByText(/Nenhum vídeo aqui ainda/)).toBeInTheDocument();
  });
});

describe("controle remoto", () => {
  it("mostra o que está passando: thumbnail, título, canal, modo e barra de progresso", async () => {
    const ws = await openPanel();
    ws.serverSend({ type: "status", online: true, now: nowStatus({ offsetSeconds: 50, durationSeconds: 100 }) });
    const box = within(screen.getByTestId("now-playing"));
    expect(box.getByRole("img")).toHaveAttribute("src", expect.stringContaining("yt1"));
    expect(box.getByText("Vídeo 1")).toBeInTheDocument();
    expect(box.getByText("Canal 1")).toBeInTheDocument();
    expect(box.getByText("Modo: Dia")).toBeInTheDocument();
    expect(box.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    expect(box.queryByText("AO VIVO")).toBeNull();
  });

  it("live no ar mostra 'AO VIVO'; live fora mostra 'live caiu'", async () => {
    state = mkState({ mode: "live", effectiveMode: "live" });
    const ws = await openPanel();
    ws.serverSend({ type: "status", online: true, now: nowStatus({ grid: "live", isLive: true, title: "Live A", durationSeconds: 0 }) });
    expect(screen.getByText("AO VIVO")).toBeInTheDocument();
    expect(screen.queryByText("live caiu")).toBeNull();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 9, mode: "live", effectiveMode: "live", liveFallback: true }), videos });
    ws.serverSend({ type: "status", online: true, now: nowStatus({ grid: "day" }) });
    expect(screen.getByText("live caiu")).toBeInTheDocument();
  });

  it("tablet offline: avisa que não há nada passando", async () => {
    await openPanel();
    expect(screen.getByText("Tablet desligado ou sem conexão")).toBeInTheDocument();
  });

  it("modo manual dispara POST /api/control e mostra 'Manual até HH:MM, depois volta ao Auto'", async () => {
    await openPanel();
    const group = within(screen.getByRole("group", { name: "Modo da TV" }));
    expect(group.getAllByRole("button").map((b) => b.textContent)).toEqual(["Auto", "Dia", "Noite", "Live", "Dormir"]);
    expect(screen.queryByText(/Manual até/)).toBeNull();
    await userEvent.click(group.getByRole("button", { name: "Noite" }));
    expect(last("POST", "/api/control")!.body).toEqual({ mode: "night" });
    expect(await screen.findByText("Manual até 18:30, depois volta ao Auto")).toBeInTheDocument();
    expect(group.getByRole("button", { name: "Noite" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(group.getByRole("button", { name: "Auto" }));
    expect(last("POST", "/api/control")!.body).toEqual({ mode: "auto" });
    await waitFor(() => expect(screen.queryByText(/Manual até/)).toBeNull());
  });

  it("Mudo e Desligar ao fim alternam via POST /api/control", async () => {
    await openPanel();
    expect(screen.getByRole("button", { name: "Mudo" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Mudo" }));
    expect(last("POST", "/api/control")!.body).toEqual({ muted: true });
    await waitFor(() => expect(screen.getByRole("button", { name: "Mudo (ligado)" })).toHaveAttribute("aria-pressed", "true"));
    await userEvent.click(screen.getByRole("button", { name: "Mudo (ligado)" }));
    expect(last("POST", "/api/control")!.body).toEqual({ muted: false });
    await waitFor(() => expect(screen.getByRole("button", { name: "Mudo" })).toHaveAttribute("aria-pressed", "false"));
    expect(screen.getByRole("button", { name: "Desligar ao fim" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Desligar ao fim" }));
    expect(last("POST", "/api/control")!.body).toEqual({ sleepAfterCurrent: true });
    await waitFor(() => expect(screen.getByRole("button", { name: "Desligar ao fim (ativo)" })).toHaveAttribute("aria-pressed", "true"));
  });

  it("Pular dispara POST /api/control/skip e trata 409 com aviso", async () => {
    await openPanel();
    await userEvent.click(screen.getByRole("button", { name: "Pular" }));
    expect(await screen.findByText("Vídeo pulado.")).toBeInTheDocument();
    override = (r) => (r.path === "/api/control/skip" ? { status: 409, json: { error: "Conflito." } } : undefined);
    await userEvent.click(screen.getByRole("button", { name: "Pular" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não dá para pular agora");
  });

  it("estado novo vindo do WS (outro celular) atualiza a tela", async () => {
    const ws = await openPanel();
    ws.serverSend({ type: "state", serverTimeMs: Date.now(), state: mkState({ version: 5, muted: true }), videos });
    expect(screen.getByRole("button", { name: "Mudo (ligado)" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("abas de grade", () => {
  it("tem as 4 abas e Dia lista os vídeos com contagem e duração do loop", async () => {
    await openPanel();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Dia", "Noite", "Lives 24h", "Horários"]);
    expect(screen.getByTestId("loop-info")).toHaveTextContent("2 vídeos no loop · 05:00");
    expect(screen.getByText("Dia A")).toBeInTheDocument();
    expect(screen.queryByText("Noite A")).toBeNull();
    await tab("Noite");
    expect(screen.getByText("Noite A")).toBeInTheDocument();
    await tab("Lives 24h");
    expect(screen.getByText("Live A")).toBeInTheDocument();
    expect(screen.getByTestId("loop-info")).toHaveTextContent("1 live ativa");
  });

  describe("playlists agrupadas", () => {
    beforeEach(() => {
      videos = [
        mkVideo(1, { title: "Avulso 1", durationSeconds: 100 }),
        mkVideo(2, { title: "Lista A1", durationSeconds: 200, playlistId: "PL1", playlistTitle: "Desenhos do Augusto" }),
        mkVideo(3, { title: "Lista A2", durationSeconds: 300, playlistId: "PL1", playlistTitle: "Desenhos do Augusto" }),
        mkVideo(4, { title: "Avulso 2", durationSeconds: 60 }),
      ];
    });

    it("avulsos ficam soltos e a playlist vira um bloco recolhido com título, contagem, duração e seta", async () => {
      await openPanel();
      expect(screen.getByTestId("video-1")).toBeInTheDocument();
      expect(screen.getByTestId("video-4")).toBeInTheDocument();
      const group = screen.getByTestId("playlist-PL1");
      const toggle = within(group).getByRole("button", { name: /Desenhos do Augusto/ });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveTextContent("2 vídeos · 08:20");
      expect(toggle).toHaveTextContent("▶");
      expect(screen.queryByTestId("video-2")).toBeNull();
      expect(screen.queryByText("Lista A1")).toBeNull();
    });

    it("ao abrir lista os vídeos com Subir/Descer/Ativo/Remover funcionando e fecha de novo", async () => {
      await openPanel();
      const toggle = within(screen.getByTestId("playlist-PL1")).getByRole("button", { name: /Desenhos do Augusto/ });
      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      const row = within(screen.getByTestId("video-2"));
      expect(screen.getByTestId("video-3")).toBeInTheDocument();
      expect(row.getByRole("button", { name: "Subir" })).toBeEnabled();
      expect(row.getByRole("button", { name: "Descer" })).toBeEnabled();
      expect(row.getByRole("switch", { name: "Desativar" })).toHaveTextContent("Ativo");
      expect(row.getByRole("button", { name: "Remover" })).toBeInTheDocument();
      await userEvent.click(row.getByRole("button", { name: "Descer" }));
      expect(last("PUT", "/api/videos/reorder")!.body).toEqual({ grid: "day", ids: [1, 3, 2, 4] });
      await userEvent.click(within(screen.getByTestId("video-3")).getByRole("switch", { name: "Desativar" }));
      expect(last("PATCH", "/api/videos/3")!.body).toEqual({ enabled: false });
      await userEvent.click(toggle);
      expect(screen.queryByTestId("video-3")).toBeNull();
    });
  });

  it("importa vários links via POST /api/import e mostra o resumo completo", async () => {
    await openPanel();
    const box = screen.getByRole("textbox");
    await userEvent.type(box, "https://youtu.be/aaaaaaaaaaa bbbbbbbbbbb");
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(last("POST", "/api/import")!.body).toEqual({ text: "https://youtu.be/aaaaaaaaaaa bbbbbbbbbbb", grid: "day" });
    const sum = within(await screen.findByRole("region", { name: "Resumo da importação" }));
    for (const t of ["Adicionados: 2", "Bloqueados: 1", "Duplicados: 3", "Movidos para Lives: 4", "Mixes ignorados: 5", "Não encontrados: abcdefghijk"]) {
      expect(sum.getAllByText(t).length).toBeGreaterThan(0);
    }
    expect(sum.getByText(/Link de canal \/live não tem ID fixo/)).toBeInTheDocument();
    expect(box).toHaveValue("");
  });

  it("importar na aba Noite envia grid=night; Importar fica desabilitado sem texto", async () => {
    await openPanel();
    await tab("Noite");
    expect(screen.getByRole("button", { name: "Importar" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox"), "ccccccccccc");
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(last("POST", "/api/import")!.body.grid).toBe("night");
  });

  it("erro de importação mostra alerta e mantém o texto", async () => {
    await openPanel();
    override = (r) => (r.path === "/api/import" ? { status: 503, json: { error: "YOUTUBE_API_KEY não configurada." } } : undefined);
    await userEvent.type(screen.getByRole("textbox"), "ddddddddddd");
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("YOUTUBE_API_KEY não configurada.");
    expect(screen.getByRole("textbox")).toHaveValue("ddddddddddd");
  });

  it("Subir/Descer reordenam via PUT /api/videos/reorder com todos os ids da grade", async () => {
    await openPanel();
    const row = within(screen.getByTestId("video-1"));
    expect(row.getByRole("button", { name: "Subir" })).toBeDisabled();
    await userEvent.click(row.getByRole("button", { name: "Descer" }));
    expect(last("PUT", "/api/videos/reorder")!.body).toEqual({ grid: "day", ids: [2, 1, 3] });
    await waitFor(() => {
      const titles = screen.getAllByTestId(/^video-/).map((li) => within(li).getByText(/Dia/).textContent);
      expect(titles).toEqual(["Dia B", "Dia A", "Dia Bloqueado"]);
    });
  });

  it("chave Ativar/Desativar usa PATCH /api/videos/:id", async () => {
    await openPanel();
    await userEvent.click(within(screen.getByTestId("video-1")).getByRole("switch", { name: "Desativar" }));
    expect(last("PATCH", "/api/videos/1")!.body).toEqual({ enabled: false });
    await waitFor(() => expect(within(screen.getByTestId("video-1")).getByRole("switch", { name: "Ativar" })).toBeInTheDocument());
    expect(screen.getByTestId("loop-info")).toHaveTextContent("1 vídeo no loop · 03:20");
  });

  it("vídeo bloqueado mostra 'Bloqueado' e a chave fica desativada", async () => {
    await openPanel();
    const row = within(screen.getByTestId("video-3"));
    expect(row.getByText("Bloqueado")).toBeInTheDocument();
    expect(row.getByRole("switch")).toBeDisabled();
    expect(within(screen.getByTestId("video-1")).queryByText("Bloqueado")).toBeNull();
  });

  it("Remover pede confirmação inline (sem window.confirm); Cancelar mantém; confirmar chama DELETE", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    await openPanel();
    const row = () => within(screen.getByTestId("video-2"));
    await userEvent.click(row().getByRole("button", { name: "Remover" }));
    expect(row().getByText("Remover este vídeo da grade?")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(row().getByRole("button", { name: "Cancelar" }));
    expect(row().queryByText("Remover este vídeo da grade?")).toBeNull();
    await userEvent.click(row().getByRole("button", { name: "Remover" }));
    await userEvent.click(row().getByRole("button", { name: "Sim, remover" }));
    expect(last("DELETE", "/api/videos/2")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("video-2")).toBeNull());
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

describe("aba Horários", () => {
  it("salva horários e nome via PUT /api/settings", async () => {
    await openPanel();
    await tab("Horários");
    fireEvent.change(screen.getByLabelText("Início do Dia"), { target: { value: "06:30" } });
    fireEvent.change(screen.getByLabelText("Início da Noite"), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText("Hora de dormir"), { target: { value: "20:00" } });
    fireEvent.change(screen.getByLabelText("Nome da criança"), { target: { value: "Ana" } });
    await userEvent.click(screen.getByRole("button", { name: "Salvar horários" }));
    expect(last("PUT", "/api/settings")!.body).toEqual({ dayStart: "06:30", nightStart: "18:00", sleepStart: "20:00", childName: "Ana" });
    expect(await screen.findByText("Horários salvos.")).toBeInTheDocument();
  });

  it("não deixa salvar com nome vazio", async () => {
    await openPanel();
    await tab("Horários");
    fireEvent.change(screen.getByLabelText("Nome da criança"), { target: { value: "  " } });
    expect(screen.getByRole("button", { name: "Salvar horários" })).toBeDisabled();
  });

  it("simulador: ativa com data/hora, mostra aviso e volta ao horário real", async () => {
    await openPanel();
    await tab("Horários");
    expect(screen.getByRole("button", { name: "Voltar ao horário real" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ativar simulador" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Data e hora simuladas"), { target: { value: "2026-12-18T21:00" } });
    await userEvent.click(screen.getByRole("button", { name: "Ativar simulador" }));
    expect(last("PUT", "/api/settings")!.body).toEqual({ simulatedTimeIso: new Date("2026-12-18T21:00").toISOString() });
    expect(await screen.findByText(/Simulador ativo/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Voltar ao horário real" }));
    expect(last("PUT", "/api/settings")!.body).toEqual({ simulatedTimeIso: null });
    await waitFor(() => expect(screen.queryByText(/Simulador ativo/)).toBeNull());
  });

  it("troca de PIN: valida 4 dígitos, chama PUT /api/pin e limpa os campos", async () => {
    await openPanel();
    await tab("Horários");
    await userEvent.type(screen.getByLabelText("PIN atual"), "12");
    await userEvent.click(screen.getByRole("button", { name: "Trocar PIN" }));
    expect(screen.getByRole("alert")).toHaveTextContent("O PIN tem 4 dígitos.");
    expect(last("PUT", "/api/pin")).toBeUndefined();
    await userEvent.type(screen.getByLabelText("PIN atual"), "34");
    await userEvent.type(screen.getByLabelText("Novo PIN"), "9876");
    await userEvent.click(screen.getByRole("button", { name: "Trocar PIN" }));
    expect(last("PUT", "/api/pin")!.body).toEqual({ current: "1234", next: "9876" });
    expect(await screen.findByText("PIN alterado.")).toBeInTheDocument();
    expect(screen.getByLabelText("PIN atual")).toHaveValue("");
  });

  it("PIN atual errado mostra o erro do servidor", async () => {
    await openPanel();
    await tab("Horários");
    await userEvent.type(screen.getByLabelText("PIN atual"), "0000");
    await userEvent.type(screen.getByLabelText("Novo PIN"), "9876");
    await userEvent.click(screen.getByRole("button", { name: "Trocar PIN" }));
    expect(await screen.findByText("PIN atual incorreto.")).toBeInTheDocument();
    expect(localStorage.getItem("tutotv:token")).toBe("tok");
  });
});

it("toast some sozinho", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Mudo" }));
    expect(await screen.findByText("TV no mudo.")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(screen.queryByText("TV no mudo.")).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

describe("Run 4: Modo TV / Tela Cheia e toggles", () => {
  it("'Modo TV / Tela Cheia' envia POST /api/control { videoExpanded } e reflete o estado", async () => {
    await openPanel();
    const btn = () => screen.getByRole("button", { name: "Modo TV / Tela Cheia" });
    expect(btn()).toHaveAttribute("aria-pressed", "false");
    expect(btn()).toHaveTextContent("Modo TV (Quarto)");
    await userEvent.click(btn());
    expect(last("POST", "/api/control")!.body).toEqual({ videoExpanded: true });
    await waitFor(() => expect(btn()).toHaveAttribute("aria-pressed", "true"));
    expect(btn()).toHaveTextContent("Tela Cheia (ativo)");
    await userEvent.click(btn());
    expect(last("POST", "/api/control")!.body).toEqual({ videoExpanded: false });
  });

  it("toggles de Horários enviam PUT /api/settings { showClock } e { allowTouchExpand }", async () => {
    await openPanel();
    await tab("Horários");
    const clock = screen.getByRole("switch", { name: "Exibir relógio na tela" });
    const touch = screen.getByRole("switch", { name: "Permitir toque para Tela Cheia" });
    expect(clock).toHaveAttribute("aria-checked", "true");
    expect(touch).toHaveAttribute("aria-checked", "false");
    await userEvent.click(clock);
    expect(last("PUT", "/api/settings")!.body).toEqual({ showClock: false });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Exibir relógio na tela" })).toHaveAttribute("aria-checked", "false"));
    await userEvent.click(touch);
    expect(last("PUT", "/api/settings")!.body).toEqual({ allowTouchExpand: true });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Permitir toque para Tela Cheia" })).toHaveAttribute("aria-checked", "true"));
  });
});
