import { act } from "@testing-library/react";
import type { NowPlayingStatus, PublicState, Video } from "../lib/types";
import type { YTPlayerOptions } from "../lib/youtubePlayer";

export const mkVideo = (id: number, over: Partial<Video> = {}): Video => ({
  id,
  youtubeId: `yt${id}`,
  grid: "day",
  title: `Vídeo ${id}`,
  channelTitle: `Canal ${id}`,
  thumbnailUrl: `https://i.ytimg.com/vi/yt${id}/mqdefault.jpg`,
  durationSeconds: 100,
  isLive: false,
  embeddable: true,
  enabled: true,
  playlistId: null,
  playlistTitle: null,
  position: id,
  createdAt: "2026-12-18T01:00:00.000Z",
  updatedAt: "2026-12-18T01:00:00.000Z",
  ...over,
});

export const mkState = (over: Partial<PublicState> = {}): PublicState => ({
  dayStart: "07:00",
  nightStart: "18:30",
  sleepStart: "20:30",
  childName: "Augusto",
  mode: "auto",
  effectiveMode: "day",
  scheduledMode: "day",
  modeUntil: null,
  clockOffsetSec: 0,
  muted: false,
  sleepAfterCurrent: false,
  simulatedOffsetMs: null,
  liveFallback: false,
  liveQuarantineUntil: {},
  version: 1,
  timezone: "America/Sao_Paulo",
  showClock: true,
  allowTouchExpand: false,
  videoExpanded: false,
  ...over,
});

/** Instante local (America/Sao_Paulo, UTC-3) no dia 2026-12-18 cujo ciclo de `total` s cai em `offset`. */
export function aligned(hour: number, minute: number, total: number, offset: number): number {
  const base = Date.UTC(2026, 11, 18, hour + 3, minute, 0);
  const sec = base / 1000;
  return base + (((offset - (sec % total)) % total) + total) % total * 1000;
}

export class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static get last() {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  }
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    act(() => this.onopen?.());
  }
  serverSend(msg: unknown) {
    act(() => this.onmessage?.({ data: JSON.stringify(msg) }));
  }
  serverClose(code: number) {
    this.readyState = 3;
    act(() => this.onclose?.({ code }));
  }
  messages(type: string) {
    return this.sent.filter((m) => m.type === type);
  }
}

export class FakePlayer {
  static instances: FakePlayer[] = [];
  state = -1;
  time = 0;
  loadVideoById = vi.fn();
  seekTo = vi.fn();
  playVideo = vi.fn();
  pauseVideo = vi.fn();
  mute = vi.fn();
  unMute = vi.fn();
  destroy = vi.fn();
  setPlaybackQualityRange = vi.fn();
  setPlaybackQuality = vi.fn();
  unloadModule = vi.fn();
  getCurrentTime = vi.fn(() => this.time);
  getPlayerState = vi.fn(() => this.state);
  constructor(public el: HTMLElement, public opts: YTPlayerOptions) {
    FakePlayer.instances.push(this);
  }
  ready() { act(() => this.opts.events.onReady?.()); }
  emitState(data: number) { act(() => this.opts.events.onStateChange?.({ data })); }
  apiChange() { act(() => this.opts.events.onApiChange?.()); }
  emitError(data: number) { act(() => this.opts.events.onError?.({ data })); }
}

export const nowStatus = (over: Partial<NowPlayingStatus> = {}): NowPlayingStatus => ({
  youtubeId: "yt1",
  title: "Vídeo 1",
  channelTitle: "Canal 1",
  thumbnailUrl: "https://i.ytimg.com/vi/yt1/mqdefault.jpg",
  grid: "day",
  isLive: false,
  offsetSeconds: 40,
  durationSeconds: 100,
  updatedAtMs: Date.now(),
  ...over,
});

export type Handler = (req: { method: string; path: string; body: any; auth: string | null }) => { status?: number; json: unknown } | Promise<{ status?: number; json: unknown }>;

/** fetch roteado por "MÉTODO /caminho". */
export function stubFetch(handler: Handler) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const r = await handler({
      method: init?.method ?? "GET",
      path: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.Authorization ?? null,
    });
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
