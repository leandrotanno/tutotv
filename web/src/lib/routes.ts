export type AppPath = "/" | "/admin";
export type Route = AppPath | "/grade" | "unknown";

function normalizeBase(base: string): string {
  let b = base.startsWith("/") ? base : `/${base}`;
  if (!b.endsWith("/")) b += "/";
  return b;
}

/** Monta o href real de uma rota interna respeitando o BASE_URL. */
export function toHref(path: AppPath | "/grade", base: string = import.meta.env.BASE_URL): string {
  const b = normalizeBase(base);
  return path === "/" ? b : `${b}${path.slice(1)}`;
}

/** Converte window.location.pathname em rota da aplicação (sem o BASE_URL). */
export function resolveRoute(pathname: string, base: string = import.meta.env.BASE_URL): Route {
  const b = normalizeBase(base);
  const baseNoSlash = b.slice(0, -1);
  let rest: string;
  if (pathname === baseNoSlash || pathname === b) rest = "/";
  else if (pathname.startsWith(b)) rest = `/${pathname.slice(b.length)}`;
  else return "unknown";
  if (rest.length > 1 && rest.endsWith("/")) rest = rest.slice(0, -1);
  if (rest === "/" || rest === "/admin" || rest === "/grade") return rest;
  return "unknown";
}
