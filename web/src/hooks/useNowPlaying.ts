import { useCallback, useEffect, useRef, useState } from "react";
import { fetchNowPlaying, type NowPlayingData } from "../services/nowPlaying";

export type NowPlayingState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; data: NowPlayingData };

export function useNowPlaying() {
  const [state, setState] = useState<NowPlayingState>({ status: "loading" });
  const mounted = useRef(true);

  const load = useCallback(async (silent: boolean) => {
    if (!silent) setState({ status: "loading" });
    try {
      const data = await fetchNowPlaying();
      if (mounted.current) setState({ status: "success", data });
    } catch (e) {
      if (!silent && mounted.current) {
        setState({ status: "error", message: e instanceof Error ? e.message : "Sem sinal." });
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load(false);
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const retry = useCallback(() => void load(false), [load]);
  /** Revalida sem voltar ao estado de carregamento; mantém o estado atual se falhar. */
  const revalidate = useCallback(() => load(true), [load]);

  return { state, retry, revalidate };
}
