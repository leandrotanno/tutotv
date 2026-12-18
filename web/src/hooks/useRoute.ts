import { useCallback, useEffect, useState } from "react";
import { resolveRoute, toHref, type Route } from "../lib/routes";

export function useRoute() {
  const [route, setRoute] = useState<Route>(() => resolveRoute(window.location.pathname));

  useEffect(() => {
    const onPop = () => setRoute(resolveRoute(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((path: "/" | "/grade") => {
    const href = toHref(path);
    if (window.location.pathname !== href) window.history.pushState({}, "", href);
    setRoute(resolveRoute(window.location.pathname));
  }, []);

  return { route, navigate };
}
