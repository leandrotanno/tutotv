export type Mode = "auto" | "day" | "night" | "live" | "sleep";
export type Shift = "day" | "night" | "sleep";
export type Grid = "day" | "night" | "live";

export const DEFAULT_TIMEZONE = "America/Sao_Paulo";
export const LIVE_QUARANTINE_MS = 10 * 60 * 1000;

export interface LinearItem {
  durationSeconds: number;
}

export interface LinearTarget {
  index: number;
  offsetSeconds: number;
  remainingSeconds: number;
}

/**
 * Motor linear puro ancorado no epoch (UTC). Ver CONTRACT.md.
 * `clockOffsetSec` desloca o relógio (Pular). Retorna null se a lista estiver
 * vazia ou a soma das durações for <= 0.
 */
export function computeLinearTarget(
  items: readonly LinearItem[],
  nowMs: number,
  clockOffsetSec = 0,
): LinearTarget | null {
  const total = items.reduce((sum, i) => sum + i.durationSeconds, 0);
  if (items.length === 0 || !(total > 0)) return null;
  const epochSeconds = Math.floor(nowMs / 1000) + clockOffsetSec;
  const cycleSecond = ((epochSeconds % total) + total) % total;
  let elapsed = 0;
  for (let index = 0; index < items.length; index++) {
    const d = items[index].durationSeconds;
    if (cycleSecond < elapsed + d) {
      const offsetSeconds = cycleSecond - elapsed;
      return { index, offsetSeconds, remainingSeconds: d - offsetSeconds };
    }
    elapsed += d;
  }
  return null;
}

// ---------- Fuso horário ----------

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(ms: number, tz: string): LocalParts {
  let fmt = formatters.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(tz, fmt);
  }
  const out: Record<string, number> = {};
  for (const p of fmt.formatToParts(new Date(ms))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour % 24,
    minute: out.minute,
    second: out.second,
  };
}

/** Deslocamento (local - UTC) do fuso no instante `ms`, em ms. */
function tzOffsetMs(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** Converte data/hora de parede no fuso `tz` para epoch ms. */
export function localToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  tz: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = guess - tzOffsetMs(guess, tz);
  return guess - tzOffsetMs(first, tz);
}

/** "HH:MM" (00:00..23:59) -> minutos desde a meia-noite; null se inválido. */
export function parseHm(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function minuteOfDay(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  return p.hour * 60 + p.minute;
}

/** Primeiro instante estritamente futuro cuja hora local é `minutes` (HH:MM). */
export function nextOccurrenceMs(nowMs: number, minutes: number, tz: string): number {
  const p = localParts(nowMs, tz);
  for (let delta = 0; delta <= 3; delta++) {
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day + delta));
    const t = localToUtcMs(
      d.getUTCFullYear(),
      d.getUTCMonth() + 1,
      d.getUTCDate(),
      Math.floor(minutes / 60),
      minutes % 60,
      0,
      tz,
    );
    if (t > nowMs) return t;
  }
  return nowMs + 24 * 3600 * 1000;
}

// ---------- Turnos e modo efetivo ----------

export interface ShiftConfig {
  dayStart: string;
  nightStart: string;
  sleepStart: string;
}

export interface ModeConfig extends ShiftConfig {
  mode: Mode;
  modeUntil: number | null;
}

function within(m: number, from: number, to: number): boolean {
  if (from === to) return false;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/** Turno da grade horária (dia/noite/dormir), com suporte a virada de meia-noite. */
export function scheduledShift(effectiveNowMs: number, cfg: ShiftConfig, tz: string): Shift {
  const m = minuteOfDay(effectiveNowMs, tz);
  const day = parseHm(cfg.dayStart) ?? 420;
  const night = parseHm(cfg.nightStart) ?? 1110;
  const sleep = parseHm(cfg.sleepStart) ?? 1230;
  if (within(m, day, night)) return "day";
  if (within(m, night, sleep)) return "night";
  return "sleep";
}

export interface ResolvedMode {
  scheduledMode: Shift;
  effectiveMode: Shift | "live";
  /** Modo manual ainda vigente ('auto' quando não há ou expirou). */
  mode: Mode;
  modeUntil: number | null;
}

export function resolveMode(cfg: ModeConfig, effectiveNowMs: number, tz: string): ResolvedMode {
  const scheduledMode = scheduledShift(effectiveNowMs, cfg, tz);
  const manual = cfg.mode !== "auto" && (cfg.modeUntil === null || effectiveNowMs < cfg.modeUntil);
  if (manual && cfg.mode !== "auto") {
    return { scheduledMode, effectiveMode: cfg.mode, mode: cfg.mode, modeUntil: cfg.modeUntil };
  }
  return { scheduledMode, effectiveMode: scheduledMode, mode: "auto", modeUntil: null };
}

/** Expiração automática do modo manual (null para 'auto'). */
export function computeModeUntil(mode: Mode, effectiveNowMs: number, cfg: ShiftConfig, tz: string): number | null {
  if (mode === "auto") return null;
  const day = parseHm(cfg.dayStart) ?? 420;
  if (mode === "sleep") return nextOccurrenceMs(effectiveNowMs, day, tz);
  const starts = [cfg.dayStart, cfg.nightStart, cfg.sleepStart].map((v) => parseHm(v) ?? day);
  return Math.min(...starts.map((s) => nextOccurrenceMs(effectiveNowMs, s, tz)));
}

// ---------- Grades tocáveis, lives e fallback ----------

export interface GridVideo {
  id: number;
  youtubeId: string;
  grid: Grid;
  durationSeconds: number;
  isLive: boolean;
  embeddable: boolean;
  enabled: boolean;
  position: number;
}

export function playableItems<T extends GridVideo>(videos: readonly T[], grid: "day" | "night"): T[] {
  return videos
    .filter((v) => v.grid === grid && v.enabled && v.embeddable && !v.isLive && v.durationSeconds > 0)
    .sort((a, b) => a.position - b.position || a.id - b.id);
}

export function availableLives<T extends GridVideo>(
  videos: readonly T[],
  quarantine: Readonly<Record<string, number>>,
  effectiveNowMs: number,
): T[] {
  return videos
    .filter((v) => v.grid === "live" && v.enabled && v.embeddable)
    .filter((v) => {
      const until = quarantine[v.youtubeId];
      return until === undefined || until <= effectiveNowMs;
    })
    .sort((a, b) => a.position - b.position || a.id - b.id);
}

export interface NowTarget<T> {
  item: T;
  index: number;
  offsetSeconds: number;
  remainingSeconds: number;
}

export interface EffectivePlayback<T> {
  /** Grade efetiva em reprodução (null no modo dormir). */
  grid: Grid | null;
  items: T[];
  totalDurationSeconds: number;
  nowPlaying: NowTarget<T> | null;
  liveFallback: boolean;
}

export function resolvePlayback<T extends GridVideo>(
  videos: readonly T[],
  resolved: Pick<ResolvedMode, "scheduledMode" | "effectiveMode">,
  effectiveNowMs: number,
  clockOffsetSec: number,
  quarantine: Readonly<Record<string, number>>,
): EffectivePlayback<T> {
  const recorded = (grid: "day" | "night", liveFallback: boolean): EffectivePlayback<T> => {
    const items = playableItems(videos, grid);
    const total = items.reduce((s, i) => s + i.durationSeconds, 0);
    const t = computeLinearTarget(items, effectiveNowMs, clockOffsetSec);
    return {
      grid,
      items,
      totalDurationSeconds: total,
      nowPlaying: t ? { item: items[t.index], ...t } : null,
      liveFallback,
    };
  };

  const mode = resolved.effectiveMode;
  if (mode === "sleep") {
    return { grid: null, items: [], totalDurationSeconds: 0, nowPlaying: null, liveFallback: false };
  }
  if (mode === "live") {
    const lives = availableLives(videos, quarantine, effectiveNowMs);
    if (lives.length > 0) {
      return {
        grid: "live",
        items: lives,
        totalDurationSeconds: 0,
        nowPlaying: { item: lives[0], index: 0, offsetSeconds: 0, remainingSeconds: 0 },
        liveFallback: false,
      };
    }
    return recorded(resolved.scheduledMode === "night" ? "night" : "day", true);
  }
  return recorded(mode, false);
}
