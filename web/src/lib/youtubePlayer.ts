/** Subconjunto da YouTube IFrame Player API usado pela TutoTV. */
export interface YTPlayerLike {
  loadVideoById(opts: { videoId: string; startSeconds: number }): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  mute(): void;
  unMute(): void;
  getCurrentTime(): number;
  getPlayerState(): number;
  destroy(): void;
}

export interface YTPlayerOptions {
  width: string;
  height: string;
  playerVars: Record<string, string | number>;
  events: {
    onReady?: () => void;
    onStateChange?: (e: { data: number }) => void;
    onError?: (e: { data: number }) => void;
  };
}

export interface YTNamespace {
  Player: new (el: HTMLElement, opts: YTPlayerOptions) => YTPlayerLike;
}

export const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2 } as const;
/** Códigos de onError que fazem o vídeo ser excluído localmente. */
export const YT_SKIP_ERRORS = [2, 5, 100, 101, 150];

export type YouTubeApiLoader = () => Promise<YTNamespace>;

const IFRAME_API_SRC = "https://www.youtube.com/iframe_api";

type YTWindow = Window & { YT?: Partial<YTNamespace>; onYouTubeIframeAPIReady?: () => void };

let pending: Promise<YTNamespace> | null = null;

const defaultLoader: YouTubeApiLoader = () => {
  const w = window as YTWindow;
  if (w.YT?.Player) return Promise.resolve(w.YT as YTNamespace);
  if (pending) return pending;
  pending = new Promise<YTNamespace>((resolve, reject) => {
    const previous = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(w.YT as YTNamespace);
    };
    const script = document.createElement("script");
    script.src = IFRAME_API_SRC;
    script.async = true;
    script.onerror = () => {
      pending = null;
      reject(new Error("Falha ao carregar a API do YouTube."));
    };
    document.head.appendChild(script);
  });
  return pending;
};

let loader: YouTubeApiLoader = defaultLoader;

/** Troca o loader (testes sem rede). Sem argumento restaura o padrão. */
export function setYouTubeApiLoader(custom?: YouTubeApiLoader) {
  loader = custom ?? defaultLoader;
}

export const loadYouTubeApi: YouTubeApiLoader = () => loader();

export function buildPlayerVars(): Record<string, string | number> {
  return {
    controls: 0,
    disablekb: 1,
    fs: 0,
    modestbranding: 1,
    rel: 0,
    playsinline: 1,
    iv_load_policy: 3,
    cc_load_policy: 0,
    origin: window.location.origin,
  };
}
