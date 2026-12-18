import { getApiPrefix } from "./api";
import { buildWsUrl } from "../lib/useRealtime";

describe("prefixo de API/WS", () => {
  it("deriva de BASE_URL sem barra final", () => {
    expect(getApiPrefix(undefined, "/tutotv/")).toBe("/tutotv");
    expect(getApiPrefix(undefined, "/tutotv")).toBe("/tutotv");
    expect(getApiPrefix(undefined, "/")).toBe("");
  });
  it("VITE_API_BASE_URL tem prioridade", () => {
    expect(getApiPrefix("https://tv.exemplo.com/tutotv/", "/")).toBe("https://tv.exemplo.com/tutotv");
  });
  it("monta a URL do WebSocket com o subcaminho", () => {
    const host = window.location.host;
    expect(buildWsUrl("player", null, undefined, "/tutotv/")).toBe(`ws://${host}/tutotv/ws?role=player`);
    expect(buildWsUrl("admin", "a b", undefined, "/tutotv/")).toBe(`ws://${host}/tutotv/ws?role=admin&token=a%20b`);
    expect(buildWsUrl("player", null, undefined, "/")).toBe(`ws://${host}/ws?role=player`);
    expect(buildWsUrl("player", null, "https://tv.exemplo.com/tutotv", "/")).toBe("wss://tv.exemplo.com/tutotv/ws?role=player");
  });
});
