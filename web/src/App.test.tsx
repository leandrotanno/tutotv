import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";

const ok = () =>
  new Response(JSON.stringify({ status: "ok", database: "ok" }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe("App (tela inicial)", () => {
  it("mostra indicador de sintonização enquanto /health está pendente", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<App />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/sintonizando/i);
    expect(screen.queryByRole("button", { name: /tentar novamente/i })).toBeNull();
  });

  it("mostra sinal no ar e estado vazio da grade em caso de sucesso", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok()));
    render(<App />);
    expect(await screen.findByText(/no ar/i)).toBeInTheDocument();
    expect(screen.getByText(/ainda não há canais na grade/i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["falha de rede", () => vi.fn().mockRejectedValue(new TypeError("x"))],
    ["status 503", () => vi.fn().mockResolvedValue(new Response("{}", { status: 503 }))],
    [
      "payload inválido",
      () =>
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ status: "error", database: "ok" }), { status: 200 }),
        ),
    ],
  ])("mostra erro e botão Tentar novamente: %s", async (_n, make) => {
    vi.stubGlobal("fetch", make());
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/sem sinal/i);
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeEnabled();
    expect(screen.queryByText(/ainda não há canais/i)).toBeNull();
  });

  it("recupera do erro ao clicar em Tentar novamente", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText(/ainda não há canais na grade/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
