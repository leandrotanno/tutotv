import { formatDuration } from "./format";
import { resolveRoute, toHref } from "./routes";

describe("rotas com BASE_URL", () => {
  it("monta hrefs na raiz e em subpath", () => {
    expect(toHref("/", "/")).toBe("/");
    expect(toHref("/admin", "/")).toBe("/admin");
    expect(toHref("/", "/tv/")).toBe("/tv/");
    expect(toHref("/admin", "/tv/")).toBe("/tv/admin");
    expect(toHref("/admin", "/tv")).toBe("/tv/admin");
  });
  it("resolve rotas removendo o base", () => {
    expect(resolveRoute("/", "/")).toBe("/");
    expect(resolveRoute("/admin", "/")).toBe("/admin");
    expect(resolveRoute("/admin/", "/")).toBe("/admin");
    expect(resolveRoute("/grade", "/")).toBe("/grade");
    expect(resolveRoute("/tv", "/tv/")).toBe("/");
    expect(resolveRoute("/tv/admin", "/tv/")).toBe("/admin");
    expect(resolveRoute("/tv/grade", "/tv/")).toBe("/grade");
    expect(resolveRoute("/admin", "/tv/")).toBe("unknown");
    expect(resolveRoute("/outra", "/")).toBe("unknown");
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "00:00"], [5, "00:05"], [213, "03:33"], [3599, "59:59"],
    [3600, "1:00:00"], [3723, "1:02:03"], [36000, "10:00:00"],
  ])("%i s -> %s", (s, out) => expect(formatDuration(s)).toBe(out));
});
