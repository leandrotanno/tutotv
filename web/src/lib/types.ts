export type Grid = "day" | "night" | "live";
export type Mode = "auto" | "day" | "night" | "live" | "sleep";
export type EffectiveMode = Exclude<Mode, "auto">;

export interface Video {
  id: number;
  youtubeId: string;
  grid: Grid;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  durationSeconds: number;
  isLive: boolean;
  embeddable: boolean;
  enabled: boolean;
  playlistId: string | null;
  playlistTitle: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicState {
  dayStart: string;
  nightStart: string;
  sleepStart: string;
  childName: string;
  mode: Mode;
  effectiveMode: EffectiveMode;
  scheduledMode: EffectiveMode;
  modeUntil: number | null;
  clockOffsetSec: number;
  muted: boolean;
  sleepAfterCurrent: boolean;
  simulatedOffsetMs: number | null;
  liveFallback: boolean;
  liveQuarantineUntil: Record<string, number>;
  version: number;
  timezone: string;
  showClock: boolean;
  allowTouchExpand: boolean;
  videoExpanded: boolean;
}

export interface NowPlayingStatus {
  youtubeId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  grid: Grid;
  isLive: boolean;
  offsetSeconds: number;
  durationSeconds: number;
  updatedAtMs: number;
}

export interface StateBundle {
  serverTimeMs?: number;
  state: PublicState;
  videos: Video[];
}

export interface ImportSummary {
  added: number;
  blocked: number;
  duplicates: number;
  movedToLive: number;
  ignoredMixes: number;
  errors: string[];
  notFound: string[];
  state: PublicState;
  videos: Video[];
}
