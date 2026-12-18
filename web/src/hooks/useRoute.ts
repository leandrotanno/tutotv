import { useCallback, useEffect, useState } from "react";
import { resolveRoute, toHref, type AppPath, type Route } from "../lib/routes";

/** /grade redireciona (replaceState) para /admin. */
function current(): Route {
  const r = resolveRoute(window.location.pathname);
  if (r === "/grade") {
    window.history.replaceState({}, "", toHref("/admin") + window.location.search + window.location.hash);
    return "/admin";
  }
  return r;
}

export function useRoute() {
  const [route, setRoute] = useState<Route>(current);

  useEffect(() => {
    const onPop = () => setRoute(current());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((path: AppPath) => {
    const href = toHref(path);
    if (window.location.pathname !== href) window.history.pushState({}, "", href);
    setRoute(current());
  }, []);

  return { route, navigate };
}
