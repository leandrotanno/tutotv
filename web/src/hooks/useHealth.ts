import { useCallback, useEffect, useRef, useState } from "react";
import { checkHealth } from "../services/health";

export type HealthState = "loading" | "success" | "error";

export function useHealth() {
  const [state, setState] = useState<HealthState>("loading");
  const controller = useRef<AbortController | null>(null);

  const run = useCallback(() => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    setState("loading");
    checkHealth(c.signal).then(
      () => !c.signal.aborted && setState("success"),
      () => !c.signal.aborted && setState("error"),
    );
  }, []);

  useEffect(() => {
    run();
    return () => controller.current?.abort();
  }, [run]);

  return { state, retry: run };
}
