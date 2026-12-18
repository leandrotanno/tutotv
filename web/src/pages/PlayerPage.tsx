import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { HiddenParentHotspot } from "../components/HiddenParentHotspot";
import { PlayerOsd } from "../components/PlayerOsd";
import { SleepScreen } from "../components/SleepScreen";
import { VideoClock } from "../components/VideoClock";
import { resolvePlayback, scheduledModeAt } from "../lib/linear";
import type { NowPlayingStatus } from "../lib/types";
import { useRealtime } from "../lib/useRealtime";
import {
  applyHighQuality,
  buildPlayerVars,
  loadYouTubeApi,
  PLAYER_LOGICAL_HEIGHT,
  PLAYER_LOGICAL_WIDTH,
  tryUnloadCaptions,
  YT_SKIP_ERRORS,
  YT_STATE,
  type YTPlayerLike,
} from "../lib/youtubePlayer";

/**
 * Posição e tamanho da tela da TV de tubo dentro do cenário 16:9 (bg-room-day.png / bg-room-night.png),
 * em porcentagem do cenário. Ajuste estes valores para calibrar o vídeo sobre a TV da imagem.
 */
export const TV_SCREEN_BOUNDS = { top: "28.6%", left: "38.9%", width: "22.2%", height: "29.7%" };

/** Zoom máximo da câmera (desktop/paisagem); em telas estreitas o zoom diminui para a TV inteira caber. */
export const ROOM_ZOOM_MAX = 2.2;
/** Fração máxima da viewport que a tela da TV ocupa quando enquadrada. */
const TV_FILL = 0.9;
const pct = (v: string) => parseFloat(v);
const TV_CX = pct(TV_SCREEN_BOUNDS.left) + pct(TV_SCREEN_BOUNDS.width) / 2;
const TV_CY = pct(TV_SCREEN_BOUNDS.top) + pct(TV_SCREEN_BOUNDS.height) / 2;
const ZOOM_ORIGIN = `${TV_CX}% ${TV_CY}%`;

/**
 * Câmera responsiva: o quarto cobre a viewport (cover) e a câmera aproxima na TV com um zoom que
 * mantém a tela da TV inteira visível, centralizando-a na viewport sem deixar faixas vazias nas bordas.
 */
export function computeCamera(vw: number, vh: number) {
  const roomW = Math.max(vw, (vh * 16) / 9);
  const roomH = (roomW * 9) / 16;
  const tvW = (roomW * pct(TV_SCREEN_BOUNDS.width)) / 100;
  const tvH = (roomH * pct(TV_SCREEN_BOUNDS.height)) / 100;
  const zoom = Math.max(1, Math.min(ROOM_ZOOM_MAX, (vw * TV_FILL) / tvW, (vh * TV_FILL) / tvH));
  const ox = (roomW * TV_CX) / 100;
  const oy = (roomH * TV_CY) / 100;
  // viewport (centrada no quarto) em coordenadas do quarto
  const vpL = (roomW - vw) / 2;
  const vpT = (roomH - vh) / 2;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  // translação desejada: centro da TV -> centro da viewport; limitada para o quarto ampliado ainda cobrir a viewport
  const tx = clamp(roomW / 2 - ox, vpL + vw - ox - zoom * (roomW - ox), vpL - ox + zoom * ox);
  const ty = clamp(roomH / 2 - oy, vpT + vh - oy - zoom * (roomH - oy), vpT - oy + zoom * oy);
  return { zoom, tx, ty };
}

/** Escala do iframe lógico 1920x1080 dentro da tela da TV (fallback sem medição: jsdom/sem ResizeObserver). */
function estimateFit(expanded: boolean): number {
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  if (expanded) return Math.min(vw / PLAYER_LOGICAL_WIDTH, vh / PLAYER_LOGICAL_HEIGHT);
  const roomW = Math.max(vw, (vh * 16) / 9);
  const w = (roomW * pct(TV_SCREEN_BOUNDS.width)) / 100;
  const h = ((roomW * 9) / 16 * pct(TV_SCREEN_BOUNDS.height)) / 100;
  return Math.min(w / PLAYER_LOGICAL_WIDTH, h / PLAYER_LOGICAL_HEIGHT);
}

const OSD_MS = 3500;
const DRIFT_SECONDS = 5;
const CURTAIN_AFTER_PLAYING_MS = 700;
const STANDBY_FADE_MS = 700;
const STATUS_MS = 5000;
const LIVE_QUARANTINE_MS = 10 * 60 * 1000;
const REPORTED_ERRORS = [100, 101, 150];

interface Props {
  onOpenAdmin: () => void;
}

interface WakeLockLike {
  release(): Promise<void>;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="fixed inset-0 z-20 flex flex-col items-center justify-center gap-5 bg-[var(--color-tv-night)] px-4 py-8 text-center">
      <h1 className="tv-logo">TutoTV</h1>
      {children}
    </main>
  );
}

const PILL_LABEL = { day: "Dia", night: "Noite", live: "Ao vivo" } as const;

/** Cenário de fallback (CSS) enquanto a imagem (.png) do quarto não existe ou falha ao carregar. */
function RoomFallback({ night }: { night: boolean }) {
  const b = TV_SCREEN_BOUNDS;
  return (
    <div
      aria-hidden="true"
      data-testid="room-fallback"
      className={`absolute inset-0 overflow-hidden ${
        night ? "bg-gradient-to-b from-[#1b1530] to-[#2a1f45]" : "bg-gradient-to-b from-[#ffe9b8] to-[#f5c98a]"
      }`}
    >
      <div className={`absolute inset-x-0 bottom-0 h-[22%] ${night ? "bg-[#3a2a22]" : "bg-[#b97a4b]"}`} />
      <div
        className="absolute rounded-[4%] bg-gradient-to-b from-[#4a4458] to-[#2a2634] shadow-[0_1.5vmin_3vmin_rgba(0,0,0,0.45),inset_0_0_2vmin_rgba(0,0,0,0.6)]"
        style={{
          top: `calc(${b.top} - 3%)`,
          left: `calc(${b.left} - 3%)`,
          width: `calc(${b.width} + 6%)`,
          height: `calc(${b.height} + 6%)`,
        }}
      />
    </div>
  );
}

export function PlayerPage({ onOpenAdmin }: Props) {
  const rt = useRealtime({ role: "player" });
  const { state, videos, clockOffsetMs, status, send } = rt;

  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const [quarantine, setQuarantine] = useState<Record<string, number>>({});
  const [on, setOn] = useState(false);
  const [ended, setEnded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [osd, setOsd] = useState<{ title: string; channel: "day" | "night" | "live" } | null>(null);
  const [standbyFading, setStandbyFading] = useState(false);
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth || 1280, h: window.innerHeight || 720 }));
  const [fit, setFit] = useState(() => estimateFit(false));
  const [isVideoExpanded, setIsVideoExpanded] = useState(false);
  const [roomImgFailed, setRoomImgFailed] = useState<Record<string, boolean>>({});
  const [, setTick] = useState(0);

  const input = state
    ? { state, videos, realNowMs: Date.now(), serverOffsetMs: clockOffsetMs, choice: "auto" as const, excluded, localQuarantine: quarantine }
    : null;
  const pb = input ? resolvePlayback(input) : null;
  const target = pb?.target ?? null;
  const sleeping = pb?.effectiveMode === "sleep";
  const anyPlayable = videos.some((v) => v.enabled && v.embeddable && (v.isLive || v.durationSeconds > 0));
  const mountPlayer = status === "ready" && anyPlayable;
  const zoomed = on && !sleeping;
  const expanded = zoomed && isVideoExpanded;
  const camera = computeCamera(viewport.w, viewport.h);

  const containerRef = useRef<HTMLDivElement>(null);
  const tvRef = useRef<HTMLDivElement>(null);
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playerRef = useRef<YTPlayerLike | null>(null);
  const readyRef = useRef(false);
  const slotRef = useRef<string | null>(null);
  const currentIdRef = useRef<string | null>(null);
  const currentChannelRef = useRef<"day" | "night" | "live">("day");
  const onRef = useRef(false);
  const sleepingRef = useRef(false);
  const endedRef = useRef(false);
  const osdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const curtainTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingRef = useRef(false);
  const wakeLockRef = useRef<WakeLockLike | null>(null);
  const inputRef = useRef(input);
  const quarantineRef = useRef(quarantine);
  const excludedRef = useRef(excluded);
  const sendRef = useRef(send);
  inputRef.current = input;
  quarantineRef.current = quarantine;
  excludedRef.current = excluded;
  sendRef.current = send;

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth || 1280, h: window.innerHeight || 720 });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Enquadra o iframe lógico (1920x1080) dentro da tela da TV via transform: scale.
  useEffect(() => {
    const el = tvRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setFit(w > 0 && h > 0 ? Math.min(w / PLAYER_LOGICAL_WIDTH, h / PLAYER_LOGICAL_HEIGHT) : estimateFit(expanded));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mountPlayer, expanded]);

  // Tela Cheia ↔ Modo Quarto: o servidor manda; o toque local (se permitido) vale até o próximo valor do servidor.
  const serverExpanded = state ? Boolean(state.videoExpanded) : null;
  useEffect(() => {
    if (serverExpanded !== null) setIsVideoExpanded(serverExpanded);
  }, [serverExpanded, state?.version]);

  const lastOsdRef = useRef<{ title: string; channel: "day" | "night" | "live" } | null>(null);
  const showOsd = useCallback((title: string, channel: "day" | "night" | "live") => {
    lastOsdRef.current = { title, channel };
    setOsd({ title, channel });
    if (osdTimer.current) clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => setOsd(null), OSD_MS);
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

  const applyMute = useCallback(() => {
    const player = playerRef.current;
    const s = inputRef.current?.state;
    if (!player || !readyRef.current || !s) return;
    try {
      if (s.muted) player.mute();
      else player.unMute();
    } catch {
      /* player ainda não pronto */
    }
  }, []);

  const sendStatus = useCallback(() => {
    const cur = inputRef.current;
    let now: NowPlayingStatus | null = null;
    if (cur && onRef.current && !sleepingRef.current) {
      const pbNow = resolvePlayback({ ...cur, realNowMs: Date.now(), excluded: excludedRef.current, localQuarantine: quarantineRef.current });
      const t = pbNow.target;
      if (t && pbNow.channel) {
        now = {
          youtubeId: t.item.youtubeId,
          title: t.item.title,
          channelTitle: t.item.channelTitle,
          thumbnailUrl: t.item.thumbnailUrl,
          grid: pbNow.channel,
          isLive: t.item.isLive || pbNow.channel === "live",
          offsetSeconds: pbNow.channel === "live" ? 0 : t.offsetSeconds,
          durationSeconds: t.item.durationSeconds,
          updatedAtMs: Date.now() + cur.serverOffsetMs,
        };
      }
    }
    sendRef.current({ type: "status", now });
  }, []);

  /** Alinha o player ao relógio linear (live sem seekTo). */
  const sync = useCallback(() => {
    const player = playerRef.current;
    const cur = inputRef.current;
    if (!onRef.current || !player || !readyRef.current || !cur) return;
    const pbNow = resolvePlayback({ ...cur, realNowMs: Date.now(), excluded: excludedRef.current, localQuarantine: quarantineRef.current });
    try {
      if (pbNow.effectiveMode === "sleep") {
        if (!sleepingRef.current) {
          sleepingRef.current = true;
          slotRef.current = null;
          player.pauseVideo();
          releaseWakeLock();
          clearCurtainTimer();
          sendStatus();
        }
        return;
      }
      if (sleepingRef.current) {
        sleepingRef.current = false;
        void requestWakeLock();
      }
      const t = pbNow.target;
      if (!t || !pbNow.channel) return;
      const isLive = pbNow.channel === "live";
      const epochSec = Math.floor(pbNow.effectiveNowMs / 1000) + cur.state.clockOffsetSec;
      const slot = isLive
        ? `live:${t.item.youtubeId}`
        : `${pbNow.channel}:${t.item.youtubeId}:${epochSec - t.offsetSeconds}`;
      if (slot !== slotRef.current) {
        slotRef.current = slot;
        currentIdRef.current = t.item.youtubeId;
        currentChannelRef.current = pbNow.channel;
        player.loadVideoById({ videoId: t.item.youtubeId, startSeconds: isLive ? 0 : t.offsetSeconds });
        applyMute();
        clearCurtainTimer();
        loadingRef.current = true;
        setLoading(true);
        endedRef.current = false;
        setEnded(false);
        showOsd(t.item.title, pbNow.channel);
        sendStatus();
        return;
      }
      const playerState = player.getPlayerState();
      // Só corrige drift com o vídeo gravado tocando; live nunca recebe seekTo.
      if (
        !isLive &&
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
  }, [showOsd, clearCurtainTimer, releaseWakeLock, requestWakeLock, applyMute, sendStatus]);

  // Pré-monta o YT.Player (sem vídeo) assim que há o que tocar.
  useEffect(() => {
    if (!mountPlayer) return;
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
          width: String(PLAYER_LOGICAL_WIDTH),
          height: String(PLAYER_LOGICAL_HEIGHT),
          playerVars: buildPlayerVars(),
          events: {
            onReady: () => {
              if (cancelled) return;
              readyRef.current = true;
              applyHighQuality(playerRef.current ?? player);
              tryUnloadCaptions(playerRef.current ?? player);
              applyMute();
              sync();
            },
            onApiChange: () => tryUnloadCaptions(playerRef.current ?? player),
            onStateChange: (e) => {
              if (e.data === YT_STATE.BUFFERING || e.data === YT_STATE.PLAYING) applyHighQuality(playerRef.current ?? player);
              if (e.data === YT_STATE.ENDED && onRef.current && !sleepingRef.current) {
                endedRef.current = true;
                setEnded(true);
                clearCurtainTimer();
                loadingRef.current = false;
                setLoading(false);
                const id = currentIdRef.current;
                if (id) sendRef.current({ type: "ended", youtubeId: id });
              } else if (e.data === YT_STATE.PLAYING && loadingRef.current && !curtainTimer.current) {
                curtainTimer.current = setTimeout(() => {
                  curtainTimer.current = null;
                  loadingRef.current = false;
                  setLoading(false);
                  // reexibe o OSD ao abrir a cortina, para o título ficar visível logo após
                  if (lastOsdRef.current) showOsd(lastOsdRef.current.title, lastOsdRef.current.channel);
                }, CURTAIN_AFTER_PLAYING_MS);
              }
            },
            onError: (e) => {
              const id = currentIdRef.current;
              if (!id) return;
              if (REPORTED_ERRORS.includes(e.data)) {
                sendRef.current({ type: "embedError", youtubeId: id, code: e.data });
              }
              if (!YT_SKIP_ERRORS.includes(e.data)) return;
              if (currentChannelRef.current === "live") {
                const until = Date.now() + (inputRef.current?.serverOffsetMs ?? 0) + (inputRef.current?.state.simulatedOffsetMs ?? 0) + LIVE_QUARANTINE_MS;
                const next = { ...quarantineRef.current, [id]: until };
                quarantineRef.current = next;
                setQuarantine(next);
              } else {
                const next = new Set(excludedRef.current).add(id);
                excludedRef.current = next;
                setExcluded(next);
              }
              slotRef.current = null;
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
  }, [mountPlayer, sync, clearCurtainTimer, applyMute]);

  // Ciclo de 1 s: atualiza a pílula e ressincroniza o player.
  useEffect(() => {
    if (!state) return;
    const id = setInterval(() => {
      setTick((n) => n + 1);
      sync();
    }, 1000);
    return () => clearInterval(id);
  }, [!!state, sync]); // eslint-disable-line react-hooks/exhaustive-deps

  // Estado novo, exclusões ou escolha de canal: ressincroniza na hora.
  useEffect(() => {
    sync();
  }, [state, videos, excluded, quarantine, sync]);

  useEffect(() => {
    applyMute();
  }, [state?.muted, applyMute]);

  // Status do player a cada 5 s e ao (re)conectar o WebSocket.
  useEffect(() => {
    if (status !== "ready") return;
    const id = setInterval(sendStatus, STATUS_MS);
    return () => clearInterval(id);
  }, [status, sendStatus]);
  useEffect(() => {
    if (rt.connected) sendStatus();
  }, [rt.connected, sendStatus]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      sync();
      if (onRef.current && !sleepingRef.current) void requestWakeLock();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [sync, requestWakeLock]);

  useEffect(
    () => () => {
      if (osdTimer.current) clearTimeout(osdTimer.current);
      if (fadeTimer.current) clearTimeout(fadeTimer.current);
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
    setStandbyFading(true);
    if (fadeTimer.current) clearTimeout(fadeTimer.current);
    fadeTimer.current = setTimeout(() => setStandbyFading(false), STANDBY_FADE_MS);
    setOn(true);
  };

  // O botão redondo de 3 s já sai do fullscreen; aqui só navega (sem PIN na TV).
  const leaveToAdmin = () => onOpenAdmin();

  let hotspotTheme: "day" | "night" = "night";
  let content: ReactNode;
  if (status === "loading") {
    content = (
      <Shell>
        <p role="status" className="tv-heading">
          Sintonizando o sinal…
        </p>
      </Shell>
    );
  } else if (status === "error" || !state || !pb) {
    content = (
      <Shell>
        <section className="tv-panel tv-panel-error max-w-md">
          <p role="alert" className="text-lg font-bold">
            Sem sinal. {rt.error}
          </p>
          <button type="button" className="tv-button mt-4 min-h-12" onClick={rt.retry}>
            Tentar novamente
          </button>
        </section>
      </Shell>
    );
  } else {
    const channel = pb.channel;
    const theme =
      channel === "night" || (channel !== "day" && scheduledModeAt(pb.effectiveNowMs, state, state.timezone) === "night")
        ? "night"
        : "day";
    hotspotTheme = sleeping ? "night" : theme;
    let overlay: ReactNode = null;
    if (sleeping) {
      overlay = null; // a SleepScreen cobre a tela inteira (ver abaixo)
    } else if (!target || !channel) {
      overlay = (
        <Shell>
          <section className="tv-panel max-w-md">
            <h2 className="tv-heading">Sem programação agora</h2>
          </section>
        </Shell>
      );
    } else if (!on || standbyFading) {
      const night = theme === "night";
      overlay = (
        <main
          data-testid="standby"
          data-theme={theme}
          aria-hidden={on ? true : undefined}
          className={`fixed inset-0 z-20 flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-8 text-center transition-opacity duration-700 ease-out motion-reduce:transition-none ${
            on ? "pointer-events-none opacity-0" : "opacity-100"
          } ${night ? "bg-[#1f1530] text-[#ffe8c7]" : "bg-[#fbf1c7] text-[#3c3836]"}`}
        >
          <h1 className="tv-logo">TutoTV</h1>
          <p
            className={`max-w-full rounded-full border-4 px-5 py-2 text-lg font-bold ${
              night
                ? "border-[var(--color-tv-cyan)] bg-[var(--color-tv-panel)] text-[var(--color-tv-cream)]"
                : "border-[#d79921] bg-[#f2e5bc] text-[#3c3836]"
            }`}
          >
            <span className="line-clamp-2 break-words">
              {PILL_LABEL[channel]} · Agora: {target.item.title}
            </span>
          </p>
          <button type="button" className="tv-power" tabIndex={on ? -1 : undefined} onClick={turnOn}>
            Ligar TV
          </button>
        </main>
      );
    }
    const allowTouch = Boolean(state.allowTouchExpand);
    const showClock = state.showClock !== false;
    const roomNight = sleeping || theme === "night";
    const roomImg = roomNight ? "bg-room-night.png" : "bg-room-day.png";
    const toggleExpand = () => {
      const next = !isVideoExpanded;
      setIsVideoExpanded(next);
      send({ type: "videoExpanded", expanded: next });
    };
    const bounds = TV_SCREEN_BOUNDS;
    content = (
      <>
        {mountPlayer && (
          <div data-testid="room-stage" className="fixed inset-0 flex h-dvh w-screen items-center justify-center overflow-hidden bg-[#11111b]">
            {/* Cenário "cover": preenche a tela sem faixas laterais; o excesso é cortado pelo palco. */}
            <div data-testid="room" data-theme={roomNight ? "night" : "day"} className="relative aspect-video w-[max(100vw,calc(100dvh*16/9))] shrink-0 overflow-hidden">
              {/* Câmera: cenário + tv-screen no mesmo container transformável (zoom contínuo na TV). */}
              <div
                data-testid="room-camera"
                data-zoomed={zoomed}
                className={expanded ? "absolute inset-0" : "room-camera absolute inset-0"}
                style={{
                  transformOrigin: ZOOM_ORIGIN,
                  transform: zoomed && !expanded ? `translate(${camera.tx}px, ${camera.ty}px) scale(${camera.zoom})` : "none",
                  // Em Tela Cheia o container não pode manter transform (o `fixed` do tv-screen dependeria dele).
                  transition: expanded ? "none" : undefined,
                }}
              >
                <RoomFallback night={roomNight} />
                {!roomImgFailed[roomImg] && (
                  <img
                    key={roomImg}
                    data-testid="room-bg"
                    src={`${import.meta.env.BASE_URL}${roomImg}`}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="absolute inset-0 h-full w-full select-none object-cover"
                    onError={() => setRoomImgFailed((f) => ({ ...f, [roomImg]: true }))}
                  />
                )}
                {/* Mesmo elemento nos dois modos: só as classes mudam, então o YT.Player não é remontado. */}
                <div
                  ref={tvRef}
                  data-testid="tv-screen"
                  data-expanded={expanded}
                  style={expanded ? undefined : { top: bounds.top, left: bounds.left, width: bounds.width, height: bounds.height }}
                  className={`overflow-hidden bg-black transition-all duration-300 motion-reduce:transition-none ${
                    expanded ? "fixed inset-0 z-30 h-screen w-screen rounded-none" : "absolute rounded-[2.5%]"
                  }`}
                >
                  {/* iframe em 1920x1080 lógicos, reduzido por scale para caber na tela da TV. */}
                  <div
                    ref={containerRef}
                    data-testid="tv-player"
                    className="tv-player absolute left-1/2 top-1/2"
                    style={{
                      width: PLAYER_LOGICAL_WIDTH,
                      height: PLAYER_LOGICAL_HEIGHT,
                      transform: `translate(-50%, -50%) scale(${fit})`,
                      transformOrigin: "center center",
                    }}
                  />
                  {on && loading && !ended && !sleeping && (
                    <div data-testid="loading-curtain" className="absolute inset-0 z-[5] bg-black" />
                  )}
                  {on && ended && !sleeping && <div data-testid="ended-curtain" className="absolute inset-0 z-[5] bg-black" />}
                  {on && (
                    <div
                      data-testid="touch-shield"
                      aria-hidden="true"
                      className="absolute inset-0 z-10"
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.preventDefault();
                        if (allowTouch && !sleeping) toggleExpand();
                      }}
                      onContextMenu={(e) => e.preventDefault()}
                    />
                  )}
                  <div
                    aria-hidden="true"
                    data-testid="crt-overlay"
                    className="pointer-events-none absolute inset-0 z-[12] rounded-[inherit]"
                    style={{ boxShadow: "inset 0 0 6vmin 1vmin rgba(0,0,0,0.55), inset 0 0 1.5vmin rgba(255,255,255,0.08)" }}
                  />
                  {/* Camada de HUD: compensa o zoom da câmera para OSD/relógio/botão manterem tamanho de tela. */}
                  <div
                    data-testid="tv-hud"
                    className="pointer-events-none absolute left-0 top-0 z-20"
                    style={
                      zoomed && !expanded
                        ? { width: `${camera.zoom * 100}%`, height: `${camera.zoom * 100}%`, transform: `scale(${1 / camera.zoom})`, transformOrigin: "0 0" }
                        : { width: "100%", height: "100%" }
                    }
                  >
                      {on && !sleeping && osd && <PlayerOsd title={osd.title} channel={osd.channel} theme={theme} />}
                      {showClock && on && !sleeping && (
                        <VideoClock nowMs={Date.now() + clockOffsetMs + (state.simulatedOffsetMs ?? 0)} timezone={state.timezone} theme={theme} />
                      )}
                      {allowTouch && on && !sleeping && (
                        <button
                          type="button"
                          data-testid="expand-toggle"
                          aria-label={expanded ? "Voltar para o Modo TV" : "Expandir para Tela Cheia"}
                          onClick={toggleExpand}
                          className="pointer-events-auto absolute bottom-2 right-2 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-black/40 text-lg text-white/70 backdrop-blur-sm hover:bg-black/60 hover:text-white focus-visible:text-white"
                        >
                          <span aria-hidden="true">{expanded ? "⤡" : "⤢"}</span>
                        </button>
                      )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
        {sleeping && (
          <SleepScreen
            showClock={showClock}
            nowMs={Date.now() + clockOffsetMs + (state.simulatedOffsetMs ?? 0)}
            timezone={state.timezone}
          />
        )}
        {overlay}
      </>
    );
  }

  return (
    <>
      {content}
      <HiddenParentHotspot theme={hotspotTheme} onUnlock={leaveToAdmin} />
    </>
  );
}
