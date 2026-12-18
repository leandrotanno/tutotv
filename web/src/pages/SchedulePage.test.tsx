import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../App";
import type { ScheduleItem, ScheduleResponse } from "../services/schedule";

const mk = (id: number, title: string, d: number, position: number): ScheduleItem => ({
  id, youtubeId: `yt${id}`, title, durationSeconds: d,
  thumbnailUrl: `https://i.ytimg.com/vi/yt${id}/hqdefault.jpg`, position,
  createdAt: "2026-12-18T01:00:00.000Z", updatedAt: "2026-12-18T01:00:00.000Z",
});
const sched = (items: ScheduleItem[]): ScheduleResponse => ({
  items, totalDurationSeconds: items.reduce((a, i) => a + i.durationSeconds, 0),
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const A = mk(1, "Primeiro", 213, 0);
const B = mk(2, "Segundo", 3723, 1);
const C = mk(3, "Terceiro", 60, 2);

function setup(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init)));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const callsTo = (fn: ReturnType<typeof setup>, method: string, path: string) =>
  fn.mock.calls.filter(([u, i]) => u === path && (i?.method ?? "GET") === method);

const rows = () =>
  within(screen.getAllByRole("list").find((l) => l.tagName === "OL")!).getAllByRole("listitem");
const findRows = async () => {
  await screen.findByText(/vídeos? ·/);
  return rows();
};

beforeEach(() => window.history.pushState({}, "", "/grade"));
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, "", "/");
});

describe("navegação principal", () => {
  const nowPlayingEmpty = () =>
    json({ serverTimeMs: Date.now(), totalDurationSeconds: 0, items: [], nowPlaying: null });
  const route = (u: string) => (u === "/api/now-playing" ? nowPlayingEmpty() : json(sched([])));

  it("em /grade marca a rota ativa; Ao vivo leva para / sem MainNav", async () => {
    setup(route);
    render(<App />);
    const nav = screen.getByRole("navigation", { name: "Navegação principal" });
    const live = within(nav).getByRole("link", { name: "Ao vivo" });
    const grade = within(nav).getByRole("link", { name: "Grade" });
    expect(grade).toHaveAttribute("aria-current", "page");
    expect(live).not.toHaveAttribute("aria-current");
    expect(live).toHaveAttribute("href", "/");
    expect(await screen.findByText(/a grade está vazia/i)).toBeInTheDocument();

    await userEvent.click(live);
    expect(window.location.pathname).toBe("/");
    expect(await screen.findByText("Sem programação agora")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("link", { name: "Grade" })).toBeNull();
  });

  it("reage ao popstate", async () => {
    setup(route);
    render(<App />);
    expect(await screen.findByText(/a grade está vazia/i)).toBeInTheDocument();
    window.history.pushState({}, "", "/");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByText("Sem programação agora")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("mostra fallback em rota desconhecida", () => {
    window.history.pushState({}, "", "/nada");
    setup(() => json(sched([])));
    render(<App />);
    expect(screen.getByText(/não encontramos esta página/i)).toBeInTheDocument();
  });
});

describe("estados da grade", () => {
  it("carregando", () => {
    setup(() => new Promise<Response>(() => {}) as unknown as Response);
    render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent(/carregando/i);
  });

  it("vazio", async () => {
    setup(() => json(sched([])));
    render(<App />);
    expect(await screen.findByText(/a grade está vazia/i)).toBeInTheDocument();
  });

  it("erro com Tentar novamente refaz GET", async () => {
    let n = 0;
    const fn = setup(() => (n++ === 0 ? json({ error: "Falhou feio." }, 500) : json(sched([A]))));
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Falhou feio.");
    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("Primeiro")).toBeInTheDocument();
    expect(callsTo(fn, "GET", "/api/schedule")).toHaveLength(2);
  });

  it("sucesso mostra posição, thumbnail, título, duração e total", async () => {
    setup(() => json(sched([A, B])));
    render(<App />);
    const items = await findRows();
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("#1");
    expect(items[0]).toHaveTextContent("Primeiro");
    expect(items[0]).toHaveTextContent("03:33");
    expect(items[1]).toHaveTextContent("#2");
    expect(items[1]).toHaveTextContent("1:02:03");
    expect(screen.getByAltText(/Primeiro/)).toHaveAttribute("src", A.thumbnailUrl);
    expect(screen.getByText(/2 vídeos/)).toHaveTextContent("1:05:36");
  });
});

describe("importação", () => {
  it("envia url, limpa campo, atualiza lista e mostra resumo", async () => {
    let imported = false;
    let resolveImport!: (r: Response) => void;
    const fn = setup((u, i) => {
      if (u === "/api/schedule/import")
        return new Promise<Response>((r) => (resolveImport = r)) as unknown as Response;
      void i;
      return json(sched(imported ? [A, B] : [A]));
    });
    render(<App />);
    await screen.findByText("Primeiro");
    const input = screen.getByLabelText("Link do vídeo ou playlist do YouTube");
    await userEvent.type(input, "https://www.youtube.com/playlist?list=PL1");
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(screen.getByRole("button", { name: "Importando…" })).toBeDisabled();
    imported = true;
    resolveImport(
      json(
        {
          sourceType: "playlist", imported: [B], truncated: true, limit: 50,
          skipped: [{ youtubeId: "x", title: "Ruim", reason: "not_found", message: "Sumiu." }],
        },
        201,
      ),
    );
    expect(await screen.findByText("Segundo")).toBeInTheDocument();
    expect(input).toHaveValue("");
    const status = screen.getByText(/1 vídeo importado/).parentElement!;
    expect(status).toHaveTextContent(/primeiros 50/);
    expect(status).toHaveTextContent(/Ruim: Sumiu\./);
    const [, init] = callsTo(fn, "POST", "/api/schedule/import")[0];
    expect(JSON.parse(init!.body as string)).toEqual({ url: "https://www.youtube.com/playlist?list=PL1" });
  });

  it.each([
    ["400", () => json({ error: "Playlist não encontrada ou privada." }, 400), "Playlist não encontrada ou privada."],
    ["502", () => json({ error: "Não foi possível consultar o YouTube no momento." }, 502), /consultar o YouTube/],
    ["503", () => json({ error: "Chave da API ausente." }, 503), "Chave da API ausente."],
    ["rede", () => { throw new TypeError("x"); }, /falar com o servidor/],
  ])("erro %s mostra alerta e preserva o texto", async (_n, resp, expected) => {
    setup((u) => (u === "/api/schedule/import" ? resp() : json(sched([]))));
    render(<App />);
    await screen.findByText(/a grade está vazia/i);
    const input = screen.getByLabelText("Link do vídeo ou playlist do YouTube");
    await userEvent.type(input, "https://youtu.be/abc");
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
    expect(input).toHaveValue("https://youtu.be/abc");
    expect(screen.getByRole("button", { name: "Importar" })).toBeEnabled();
  });
});

describe("importação: casos extras", () => {
  it.each(["", "   "])("campo vazio (%j) mostra alerta e não chama a API", async (typed) => {
    const fn = setup(() => json(sched([])));
    render(<App />);
    await screen.findByText(/a grade está vazia/i);
    if (typed) await userEvent.type(screen.getByLabelText("Link do vídeo ou playlist do YouTube"), typed);
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Informe um link válido do YouTube.");
    expect(callsTo(fn, "POST", "/api/schedule/import")).toHaveLength(0);
  });

  it("recupera a lista do estado de erro após importar com sucesso", async () => {
    let gets = 0;
    setup((u) => {
      if (u === "/api/schedule/import")
        return json({ sourceType: "video", imported: [A], skipped: [], truncated: false, limit: 50 }, 201);
      return gets++ === 0 ? json({ error: "Falhou." }, 500) : json(sched([A]));
    });
    render(<App />);
    await screen.findByRole("button", { name: "Tentar novamente" });
    await userEvent.type(screen.getByLabelText("Link do vídeo ou playlist do YouTube"), "https://youtu.be/abc");
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(await screen.findByText("Primeiro")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar novamente" })).toBeNull();
  });

  it("400 com skipped mostra os motivos junto ao erro", async () => {
    setup((u) =>
      u === "/api/schedule/import"
        ? json(
            {
              error: "Nenhum vídeo da playlist pôde ser importado.",
              skipped: [{ youtubeId: "x", title: "Vídeo Ruim", reason: "not_embeddable", message: "Incorporação desativada." }],
            },
            400,
          )
        : json(sched([])),
    );
    render(<App />);
    await screen.findByText(/a grade está vazia/i);
    await userEvent.type(screen.getByLabelText("Link do vídeo ou playlist do YouTube"), "https://youtube.com/playlist?list=P");
    await userEvent.click(screen.getByRole("button", { name: "Importar" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Nenhum vídeo da playlist pôde ser importado.");
    expect(alert).toHaveTextContent("Vídeo Ruim: Incorporação desativada.");
  });
});

describe("reordenação", () => {
  it("desabilita Subir no primeiro e Descer no último", async () => {
    setup(() => json(sched([A, B, C])));
    render(<App />);
    await screen.findByText("Primeiro");
    const up = screen.getAllByRole("button", { name: "Subir" });
    const down = screen.getAllByRole("button", { name: "Descer" });
    expect(up[0]).toBeDisabled();
    expect(up[1]).toBeEnabled();
    expect(down[2]).toBeDisabled();
    expect(down[0]).toBeEnabled();
  });

  it("Descer envia PUT com todos os ids e atualiza a ordem", async () => {
    const fn = setup((u, i) =>
      u === "/api/schedule/reorder" ? json(sched([B, A, C])) : json(sched([A, B, C])),
    );
    render(<App />);
    await screen.findByText("Primeiro");
    await userEvent.click(screen.getAllByRole("button", { name: "Descer" })[0]);
    await waitFor(() =>
      expect(rows()[0]).toHaveTextContent("Segundo"),
    );
    const [, init] = callsTo(fn, "PUT", "/api/schedule/reorder")[0];
    expect(JSON.parse(init!.body as string)).toEqual({ ids: [2, 1, 3] });
  });

  it("Subir envia a nova ordem", async () => {
    const fn = setup((u) => (u === "/api/schedule/reorder" ? json(sched([A, C, B])) : json(sched([A, B, C]))));
    render(<App />);
    await screen.findByText("Primeiro");
    await userEvent.click(screen.getAllByRole("button", { name: "Subir" })[2]);
    await waitFor(() => expect(callsTo(fn, "PUT", "/api/schedule/reorder")).toHaveLength(1));
    expect(JSON.parse(callsTo(fn, "PUT", "/api/schedule/reorder")[0][1]!.body as string)).toEqual({ ids: [1, 3, 2] });
  });

  it("erro mostra alerta e mantém a ordem", async () => {
    setup((u) =>
      u === "/api/schedule/reorder" ? json({ error: "Lista inválida." }, 400) : json(sched([A, B])),
    );
    render(<App />);
    await screen.findByText("Primeiro");
    await userEvent.click(screen.getAllByRole("button", { name: "Descer" })[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Lista inválida.");
    expect(rows()[0]).toHaveTextContent("Primeiro");
  });
});

describe("remoção", () => {
  it("remove imediatamente sem confirm, com carregamento e feedback", async () => {
    const confirm = vi.spyOn(window, "confirm");
    let resolveDel!: (r: Response) => void;
    const fn = setup((u, i) =>
      i?.method === "DELETE"
        ? (new Promise<Response>((r) => (resolveDel = r)) as unknown as Response)
        : json(sched([A, B])),
    );
    render(<App />);
    await screen.findByText("Primeiro");
    await userEvent.click(screen.getAllByRole("button", { name: "Remover" })[0]);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Removendo…" })).toBeDisabled();
    resolveDel(json(sched([B])));
    expect(await screen.findByText(/"Primeiro" foi removido/)).toBeInTheDocument();
    expect(rows()).toHaveLength(1);
    expect(callsTo(fn, "DELETE", "/api/schedule/1")).toHaveLength(1);
  });

  it("erro mostra alerta e preserva a lista", async () => {
    setup((u, i) =>
      i?.method === "DELETE" ? json({ error: "Item não encontrado na grade." }, 404) : json(sched([A, B])),
    );
    render(<App />);
    await screen.findByText("Primeiro");
    await userEvent.click(screen.getAllByRole("button", { name: "Remover" })[1]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Item não encontrado na grade.");
    expect(rows()).toHaveLength(2);
  });
});
