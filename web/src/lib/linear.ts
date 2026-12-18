import type { EffectiveMode, Grid, Mode, PublicState, Video } from "./types";

export interface LinearTarget {
  item: Video;
  index: number;
  offsetSeconds: number;
  remainingSeconds: number;
}

/** Canal escolhido localmente na TV ("auto" segue o modo efetivo do servidor). */
export type ChannelChoice = "auto" | "day" | "night" | "live";

const DEFAULT_TZ = "America/Sao_Paulo";

export function isPlayableRecorded(v: Video): boolean {
  return v.enabled && v.embeddable && !v.isLive && v.durationSeconds > 0;
}

export function playableOf(videos: readonly Video[], grid: "day" | "night"): Video[] {
  return videos
    .filter((v) => v.grid === grid && isPlayableRecorded(v))
    .sort((a, b) => a.position - b.position || a.id - b.id);
}

/** Posição ancorada no epoch (mesma regra do back-end). */
export function computeLinearTarget(
  items: readonly Video[],
  effectiveNowMs: number,
  excludedYoutubeIds: Iterable<string> = [],
  clockOffsetSec = 0,
): LinearTarget | null {
  const excluded = new Set(excludedYoutubeIds);
  const list = excluded.size === 0 ? items : items.filter((i) => !excluded.has(i.youtubeId));
  if (list.length === 0) return null;
  const total = list.reduce((sum, i) => sum + i.durationSeconds, 0);
  if (!(total > 0)) return null;
  const epochSeconds = Math.floor(effectiveNowMs / 1000) + clockOffsetSec;
  const cycleSecond = ((epochSeconds % total) + total) % total;
  let elapsed = 0;
  for (let index = 0; index < list.length; index++) {
    const item = list[index];
    if (cycleSecond < elapsed + item.durationSeconds) {
      const offsetSeconds = cycleSecond - elapsed;
      return { item, index, offsetSeconds, remainingSeconds: item.durationSeconds - offsetSeconds };
    }
    elapsed += item.durationSeconds;
  }
  return null;
}

function parseHm(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Minutos desde 00:00 no fuso informado. */
export function minutesOfDay(ms: number, timeZone: string = DEFAULT_TZ): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(ms));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

type Schedule = Pick<PublicState, "dayStart" | "nightStart" | "sleepStart">;

function inRange(now: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** Turno da grade horária: day [dayStart, nightStart), night [nightStart, sleepStart), sleep no resto. */
export function scheduledModeAt(effectiveNowMs: number, s: Schedule, timeZone: string = DEFAULT_TZ): EffectiveMode {
  const now = minutesOfDay(effectiveNowMs, timeZone);
  const day = parseHm(s.dayStart);
  const night = parseHm(s.nightStart);
  const sleep = parseHm(s.sleepStart);
  if (inRange(now, day, night)) return "day";
  if (inRange(now, night, sleep)) return "night";
  return "sleep";
}

export function effectiveModeAt(
  state: Pick<PublicState, "mode" | "modeUntil" | "dayStart" | "nightStart" | "sleepStart" | "timezone">,
  effectiveNowMs: number,
): EffectiveMode {
  const manual: Mode = state.mode;
  if (manual !== "auto" && (state.modeUntil === null || effectiveNowMs < state.modeUntil)) return manual;
  return scheduledModeAt(effectiveNowMs, state, state.timezone);
}

export function effectiveNow(realNowMs: number, serverOffsetMs: number, state: Pick<PublicState, "simulatedOffsetMs">) {
  return realNowMs + serverOffsetMs + (state.simulatedOffsetMs ?? 0);
}

export function firstLive(
  videos: readonly Video[],
  quarantine: Record<string, number>,
  effectiveNowMs: number,
  excluded: ReadonlySet<string> = new Set(),
): Video | null {
  const lives = videos
    .filter((v) => v.grid === "live" && v.enabled && v.embeddable && !excluded.has(v.youtubeId))
    .sort((a, b) => a.position - b.position || a.id - b.id);
  return lives.find((v) => !(quarantine[v.youtubeId] > effectiveNowMs)) ?? null;
}

export interface Playback {
  effectiveMode: EffectiveMode;
  /** Canal efetivamente tocando (null em sleep). */
  channel: Grid | null;
  target: LinearTarget | null;
  /** Live indisponível: tocando a grade gravada. */
  liveFallback: boolean;
  effectiveNowMs: number;
}

export interface PlaybackInput {
  state: PublicState;
  videos: readonly Video[];
  realNowMs: number;
  serverOffsetMs: number;
  choice?: ChannelChoice;
  excluded?: ReadonlySet<string>;
  /** Quarentena local (youtubeId -> instante efetivo até quando evitar). */
  localQuarantine?: Record<string, number>;
}

export function resolvePlayback(input: PlaybackInput): Playback {
  const { state, videos, realNowMs, serverOffsetMs } = input;
  const choice = input.choice ?? "auto";
  const excluded = input.excluded ?? new Set<string>();
  const effectiveNowMs = effectiveNow(realNowMs, serverOffsetMs, state);
  const effectiveMode = effectiveModeAt(state, effectiveNowMs);
  if (effectiveMode === "sleep") {
    return { effectiveMode, channel: null, target: null, liveFallback: false, effectiveNowMs };
  }
  const scheduled = scheduledModeAt(effectiveNowMs, state, state.timezone);
  const wanted: EffectiveMode = choice === "auto" ? effectiveMode : choice;
  const recordedFallback: "day" | "night" = scheduled === "night" ? "night" : "day";
  const recorded = (grid: "day" | "night") =>
    computeLinearTarget(playableOf(videos, grid), effectiveNowMs, excluded, state.clockOffsetSec);

  if (wanted === "live") {
    const quarantine = { ...state.liveQuarantineUntil, ...(input.localQuarantine ?? {}) };
    const live = firstLive(videos, quarantine, effectiveNowMs, excluded);
    if (live) {
      return {
        effectiveMode,
        channel: "live",
        target: { item: live, index: 0, offsetSeconds: 0, remainingSeconds: 0 },
        liveFallback: false,
        effectiveNowMs,
      };
    }
    return {
      effectiveMode,
      channel: recordedFallback,
      target: recorded(recordedFallback),
      liveFallback: true,
      effectiveNowMs,
    };
  }
  const grid = wanted === "night" ? "night" : "day";
  return { effectiveMode, channel: grid, target: recorded(grid), liveFallback: false, effectiveNowMs };
}

/** Canais curados com algo tocável agora (para o seletor). */
export function availableChannels(
  state: PublicState,
  videos: readonly Video[],
  effectiveNowMs: number,
): Array<"day" | "night" | "live"> {
  const out: Array<"day" | "night" | "live"> = [];
  if (playableOf(videos, "day").length) out.push("day");
  if (playableOf(videos, "night").length) out.push("night");
  if (firstLive(videos, state.liveQuarantineUntil, effectiveNowMs)) out.push("live");
  return out;
}
