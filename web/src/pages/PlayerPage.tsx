import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { HiddenParentHotspot } from "../components/HiddenParentHotspot";
import { PlayerOsd } from "../components/PlayerOsd";
import { useNowPlaying } from "../hooks/useNowPlaying";
import { computeLinearTarget } from "../lib/linear";
import {
  buildPlayerVars,
  loadYouTubeApi,
  YT_SKIP_ERRORS,
  YT_STATE,
  type YTPlayerLike,
} from "../lib/youtubePlayer";

const OSD_MS = 3500;
const DRIFT_SECONDS = 5;
const CURTAIN_AFTER_PLAYING_MS = 1000;

interface Props {
  onOpenGrade: () => void;
}

interface WakeLockLike {
  release(): Promise<void>;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 px-4 py-8 text-center">
      <h1 className="tv-logo">TutoTV</h1>
      {children}
    </main>
  );
}

export function PlayerPage({ onOpenGrade }: Props) {
  const { state, retry, revalidate } = useNowPlaying();
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const [on, setOn] = useState(false);
  const [ended, setEnded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [osdTitle, setOsdTitle] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const data = state.status === "success" ? state.data : null;
  const items = data?.items;
  const clockOffsetMs = data?.clockOffsetMs ?? 0;
  const target = data ? computeLinearTarget(data.items, Date.now() + clockOffsetMs, excluded) : null;
  const playable = target !== null;

  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayerLike | null>(null);
  const readyRef = useRef(false);
  const slotRef = useRef<string | null>(null);
  const currentIdRef = useRef<string | null>(null);
  const onRef = useRef(false);
  const endedRef = useRef(false);
  const osdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const curtainTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingRef = useRef(false);
  const wakeLockRef = useRef<WakeLockLike | null>(null);
  const itemsRef = useRef(items);
  const offsetRef = useRef(clockOffsetMs);
  const excludedRef = useRef(excluded);
  itemsRef.current = items;
  offsetRef.current = clockOffsetMs;
  excludedRef.current = excluded;

  const showOsd = useCallback((title: string) => {
    setOsdTitle(title);
    if (osdTimer.current) clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => setOsdTitle(null), OSD_MS);
  }, []);

  const clearCurtainTimer = useCallback(() => {
    if (curtainTimer.current) clearTimeout(curtainTimer.current);
    curtainTimer.current = null;
  }, []);

  const releaseWakeLock = useCallback(() => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    try {
      void lock?.release().catch(() => {});
    } catch {
      /* ignora */
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    try {
      const wl = navigator.wakeLock;
      if (!wl?.request) return;
      releaseWakeLock();
      wakeLockRef.current = await wl.request("screen");
    } catch {
      /* Wake Lock indisponível ou negado */
    }
  }, [releaseWakeLock]);

  /** Alinha o player ao relógio linear. */
  const sync = useCallback(() => {
    const player = playerRef.current;
    if (!onRef.current || !player || !readyRef.current || !itemsRef.current) return;
    const nowMs = Date.now() + offsetRef.current;
    const t = computeLinearTarget(itemsRef.current, nowMs, excludedRef.current);
    if (!t) return;
    const slot = `${t.index}:${t.item.youtubeId}:${Math.floor(nowMs / 1000) - t.offsetSeconds}`;
    try {
      if (slot !== slotRef.current) {
        slotRef.current = slot;
        currentIdRef.current = t.item.youtubeId;
        player.loadVideoById({ videoId: t.item.youtubeId, startSeconds: t.offsetSeconds });
        clearCurtainTimer();
        loadingRef.current = true;
        setLoading(true);
        endedRef.current = false;
        setEnded(false);
        showOsd(t.item.title);
        return;
      }
      const playerState = player.getPlayerState();
      // Só corrige drift com o vídeo tocando: em UNSTARTED/BUFFERING getCurrentTime() retorna 0.
      if (
        !endedRef.current &&
        playerState === YT_STATE.PLAYING &&
        Math.abs(player.getCurrentTime() - t.offsetSeconds) > DRIFT_SECONDS
      ) {
        player.seekTo(t.offsetSeconds, true);
      }
      if (playerState === YT_STATE.PAUSED) player.playVideo();
    } catch {
      /* player ainda não pronto: tenta no próximo ciclo */
    }
  }, [showOsd, clearCurtainTimer]);

  // Pré-monta o YT.Player (sem vídeo) assim que há o que tocar.
  useEffect(() => {
    if (!playable) return;
    const host = containerRef.current;
    if (!host) return;
    let cancelled = false;
    let player: YTPlayerLike | null = null;
    const mount = document.createElement("div");
    host.appendChild(mount);
    loadYouTubeApi()
      .then((YT) => {
        if (cancelled) return;
        player = new YT.Player(mount, {
          width: "100%",
          height: "100%",
          playerVars: buildPlayerVars(),
          events: {
            onReady: () => {
              if (cancelled) return;
              readyRef.current = true;
              sync();
            },
            onStateChange: (e) => {
              if (e.data === YT_STATE.ENDED && onRef.current) {
                endedRef.current = true;
                setEnded(true);
                clearCurtainTimer();
                loadingRef.current = false;
                setLoading(false);
              } else if (e.data === YT_STATE.PLAYING && loadingRef.current && !curtainTimer.current) {
                curtainTimer.current = setTimeout(() => {
                  curtainTimer.current = null;
                  loadingRef.current = false;
                  setLoading(false);
                }, CURTAIN_AFTER_PLAYING_MS);
              }
            },
            onError: (e) => {
              if (!YT_SKIP_ERRORS.includes(e.data)) return;
              const id = currentIdRef.current;
              if (!id) return;
              const next = new Set(excludedRef.current).add(id);
              excludedRef.current = next;
              setExcluded(next);
              sync();
            },
          },
        });
        playerRef.current = player;
      })
      .catch(() => {
        /* sem API do YouTube: a TV fica em standby */
      });
    return () => {
      cancelled = true;
      readyRef.current = false;
      slotRef.current = null;
      playerRef.current = null;
      try {
        player?.destroy();
      } catch {
        /* ignora */
      }
      mount.remove();
    };
  }, [playable, sync, clearCurtainTimer]);

  // Ciclo de 1 s: atualiza a pílula e ressincroniza o player.
  useEffect(() => {
    if (!data) return;
    const id = setInterval(() => {
      setTick((n) => n + 1);
      sync();
    }, 1000);
    return () => clearInterval(id);
  }, [data, sync]);

  // Dados novos (revalidação) ou exclusões: ressincroniza na hora.
  useEffect(() => {
    sync();
  }, [data, excluded, sync]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      void revalidate();
      sync();
      if (onRef.current) void requestWakeLock();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [revalidate, sync, requestWakeLock]);

  useEffect(
    () => () => {
      if (osdTimer.current) clearTimeout(osdTimer.current);
      clearCurtainTimer();
      releaseWakeLock();
    },
    [releaseWakeLock, clearCurtainTimer],
  );

  const turnOn = () => {
    onRef.current = true;
    // Sincronamente dentro do gesto do usuário (exigência de autoplay).
    sync();
    try {
      void document.documentElement.requestFullscreen?.({ navigationUI: "hide" })?.catch(() => {});
    } catch {
      /* ignora */
    }
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (o: string) => Promise<void>;
      };
      void orientation?.lock?.("landscape")?.catch(() => {});
    } catch {
      /* ignora */
    }
    void requestWakeLock();
    setOn(true);
  };

  let content: ReactNode;
  if (state.status === "loading") {
    content = (
      <Shell>
        <p role="status" className="tv-heading">
          Sintonizando o sinal…
        </p>
      </Shell>
    );
  } else if (state.status === "error") {
    content = (
      <Shell>
        <section className="tv-panel tv-panel-error max-w-md">
          <p role="alert" className="text-lg font-bold">
            Sem sinal. {state.message}
          </p>
          <button type="button" className="tv-button mt-4 min-h-12" onClick={retry}>
            Tentar novamente
          </button>
        </section>
      </Shell>
    );
  } else if (!target) {
    content = (
      <Shell>
        <section className="tv-panel max-w-md">
          <h2 className="tv-heading">Sem programação agora</h2>
        </section>
      </Shell>
    );
  } else {
    content = (
      <>
        <div className="fixed inset-0 h-dvh w-screen overflow-hidden bg-black">
          <div ref={containerRef} className="tv-player absolute inset-0" />
          {on && loading && !ended && <div data-testid="loading-curtain" className="absolute inset-0 z-[5] bg-black" />}
          {on && ended && <div data-testid="ended-curtain" className="absolute inset-0 z-[5] bg-black" />}
          {on && (
            <div
              data-testid="touch-shield"
              aria-hidden="true"
              className="absolute inset-0 z-10"
              onPointerDown={(e) => e.preventDefault()}
              onClick={(e) => e.preventDefault()}
              onContextMenu={(e) => e.preventDefault()}
            />
          )}
          {on && osdTitle && <PlayerOsd title={osdTitle} />}
        </div>
        {!on && (
          <main className="fixed inset-0 z-20 flex min-h-screen flex-col items-center justify-center gap-6 bg-[var(--color-tv-night)] px-4 py-8 text-center">
            <h1 className="tv-logo">TutoTV</h1>
            <p className="max-w-full rounded-full border-4 border-[var(--color-tv-cyan)] bg-[var(--color-tv-panel)] px-5 py-2 text-lg font-bold">
              <span className="line-clamp-2 break-words">Agora: {target.item.title}</span>
            </p>
            <button type="button" className="tv-power" onClick={turnOn}>
              Ligar TV
            </button>
          </main>
        )}
      </>
    );
  }

  return (
    <>
      {content}
      <HiddenParentHotspot onUnlock={onOpenGrade} />
    </>
  );
}
