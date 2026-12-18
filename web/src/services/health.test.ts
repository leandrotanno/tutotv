import { checkHealth } from "./health";

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn().mockResolvedValue(
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("checkHealth", () => {
  it("chama GET /health e resolve com 200 ok", async () => {
    const fn = mockFetch(200, { status: "ok", database: "ok" });
    await expect(checkHealth()).resolves.toEqual({ status: "ok", database: "ok" });
    expect(fn).toHaveBeenCalledWith("/health", expect.objectContaining({ method: "GET" }));
  });

  it("rejeita com 503", async () => {
    mockFetch(503, { status: "error", database: "error" });
    await expect(checkHealth()).rejects.toThrow();
  });

  it("rejeita 200 com payload fora do contrato", async () => {
    mockFetch(200, { status: "error", database: "ok" });
    await expect(checkHealth()).rejects.toThrow();
    mockFetch(200, { status: "ok", database: "error" });
    await expect(checkHealth()).rejects.toThrow();
    mockFetch(200, { status: "ok" });
    await expect(checkHealth()).rejects.toThrow();
  });

  it("rejeita 200 com corpo que não é JSON", async () => {
    mockFetch(200, "<html></html>");
    await expect(checkHealth()).rejects.toThrow();
  });

  it("rejeita em falha de rede", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(checkHealth()).rejects.toThrow();
  });
});
