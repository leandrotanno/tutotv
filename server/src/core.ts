import type Database from "better-sqlite3";
import {
  computeModeUntil,
  LIVE_QUARANTINE_MS,
  nextOccurrenceMs,
  parseHm,
  resolveMode,
  resolvePlayback,
  type EffectivePlayback,
  type Grid,
  type Mode,
  type ResolvedMode,
  type Shift,
} from "./linear.js";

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
  position: number;
  playlistId: string | null;
  playlistTitle: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SettingsRow {
  day_start: string;
  night_start: string;
  sleep_start: string;
  child_name: string;
  pin_hash: string | null;
  mode: Mode;
  mode_until: number | null;
  clock_offset_sec: number;
  muted: number;
  sleep_after_current: number;
  simulated_offset_ms: number | null;
  version: number;
  show_clock: number;
  allow_touch_expand: number;
  video_expanded: number;
}

export interface PublicState {
  dayStart: string;
  nightStart: string;
  sleepStart: string;
  childName: string;
  mode: Mode;
  effectiveMode: Shift | "live";
  scheduledMode: Shift;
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

interface VideoRow {
  id: number;
  youtube_id: string;
  grid: Grid;
  title: string;
  channel_title: string;
  duration_seconds: number;
  thumbnail_url: string;
  is_live: number;
  embeddable: number;
  enabled: number;
  position: number;
  playlist_id: string | null;
  playlist_title: string | null;
  created_at: string;
  updated_at: string;
}

export const toVideo = (r: VideoRow): Video => ({
  id: r.id,
  youtubeId: r.youtube_id,
  grid: r.grid,
  title: r.title,
  channelTitle: r.channel_title,
  thumbnailUrl: r.thumbnail_url,
  durationSeconds: r.duration_seconds,
  isLive: r.is_live === 1,
  embeddable: r.embeddable === 1,
  enabled: r.enabled === 1,
  position: r.position,
  playlistId: r.playlist_id ?? null,
  playlistTitle: r.playlist_title ?? null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const SETTING_COLUMNS = new Set([
  "day_start",
  "night_start",
  "sleep_start",
  "child_name",
  "pin_hash",
  "mode",
  "mode_until",
  "clock_offset_sec",
  "muted",
  "sleep_after_current",
  "simulated_offset_ms",
  "show_clock",
  "allow_touch_expand",
  "video_expanded",
]);

export class ConflictError extends Error {}

/** Estado do servidor: banco, relógio efetivo, quarentena de lives e notificação de mudanças. */
export class Core {
  /** youtubeId -> epoch ms (tempo efetivo) até quando a live fica em quarentena. */
  private quarantine = new Map<string, number>();
  private listeners = new Set<() => void>();

  constructor(
    readonly db: Database.Database,
    readonly now: () => number,
    readonly timezone: string,
  ) {}

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  settings(): SettingsRow {
    return this.db.prepare("SELECT * FROM settings WHERE id = 1").get() as SettingsRow;
  }

  effectiveNow(s: SettingsRow = this.settings()): number {
    return this.now() + (s.simulated_offset_ms ?? 0);
  }

  listVideos(): Video[] {
    const order = "CASE grid WHEN 'day' THEN 0 WHEN 'night' THEN 1 ELSE 2 END, position ASC, id ASC";
    return (this.db.prepare(`SELECT * FROM schedule_items ORDER BY ${order}`).all() as VideoRow[]).map(toVideo);
  }

  getVideo(id: number): Video | null {
    const row = this.db.prepare("SELECT * FROM schedule_items WHERE id = ?").get(id) as VideoRow | undefined;
    return row ? toVideo(row) : null;
  }

  liveQuarantine(effNow: number): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, until] of this.quarantine) {
      if (until > effNow) out[id] = until;
      else this.quarantine.delete(id);
    }
    return out;
  }

  quarantineLive(youtubeId: string): void {
    this.quarantine.set(youtubeId, this.effectiveNow() + LIVE_QUARANTINE_MS);
  }

  resolve(s: SettingsRow = this.settings()): { effNow: number; resolved: ResolvedMode } {
    const effNow = this.effectiveNow(s);
    const resolved = resolveMode(
      {
        dayStart: s.day_start,
        nightStart: s.night_start,
        sleepStart: s.sleep_start,
        mode: s.mode,
        modeUntil: s.mode_until,
      },
      effNow,
      this.timezone,
    );
    return { effNow, resolved };
  }

  playback(videos: Video[], s: SettingsRow = this.settings()): EffectivePlayback<Video> & { resolved: ResolvedMode } {
    const { effNow, resolved } = this.resolve(s);
    const pb = resolvePlayback(videos, resolved, effNow, s.clock_offset_sec, this.liveQuarantine(effNow));
    return { ...pb, resolved };
  }

  snapshot() {
    const s = this.settings();
    const videos = this.listVideos();
    const pb = this.playback(videos, s);
    const effNow = this.effectiveNow(s);
    const state: PublicState = {
      dayStart: s.day_start,
      nightStart: s.night_start,
      sleepStart: s.sleep_start,
      childName: s.child_name,
      mode: pb.resolved.mode,
      effectiveMode: pb.resolved.effectiveMode,
      scheduledMode: pb.resolved.scheduledMode,
      modeUntil: pb.resolved.modeUntil,
      clockOffsetSec: s.clock_offset_sec,
      muted: s.muted === 1,
      sleepAfterCurrent: s.sleep_after_current === 1,
      simulatedOffsetMs: s.simulated_offset_ms,
      liveFallback: pb.liveFallback,
      liveQuarantineUntil: this.liveQuarantine(effNow),
      version: s.version,
      timezone: this.timezone,
      showClock: s.show_clock === 1,
      allowTouchExpand: s.allow_touch_expand === 1,
      videoExpanded: s.video_expanded === 1,
    };
    return { serverTimeMs: this.now(), state, videos, playback: pb };
  }

  /** Executa a mutação numa transação, incrementa `version` e notifica (broadcast). */
  mutate<T>(fn: () => T): T {
    const result = this.db.transaction(() => {
      const r = fn();
      this.db.prepare("UPDATE settings SET version = version + 1 WHERE id = 1").run();
      return r;
    })();
    this.notify();
    return result;
  }

  notify(): void {
    for (const fn of this.listeners) fn();
  }

  updateSettings(patch: Partial<Record<string, string | number | null>>): void {
    const keys = Object.keys(patch).filter((k) => SETTING_COLUMNS.has(k));
    if (keys.length === 0) return;
    this.db
      .prepare(`UPDATE settings SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = 1`)
      .run(...keys.map((k) => patch[k] ?? null));
  }

  setControl(input: { mode?: Mode; muted?: boolean; sleepAfterCurrent?: boolean; videoExpanded?: boolean }): void {
    this.mutate(() => {
      const s = this.settings();
      const patch: Record<string, string | number | null> = {};
      if (input.mode !== undefined) {
        patch.mode = input.mode;
        patch.mode_until = computeModeUntil(
          input.mode,
          this.effectiveNow(s),
          { dayStart: s.day_start, nightStart: s.night_start, sleepStart: s.sleep_start },
          this.timezone,
        );
      }
      if (input.muted !== undefined) patch.muted = input.muted ? 1 : 0;
      if (input.sleepAfterCurrent !== undefined) patch.sleep_after_current = input.sleepAfterCurrent ? 1 : 0;
      if (input.videoExpanded !== undefined) patch.video_expanded = input.videoExpanded ? 1 : 0;
      this.updateSettings(patch);
    });
  }

  /** Soma (restante + 1) ao clock_offset_sec. Lança ConflictError em live/sleep/grade vazia. */
  skip(): void {
    const videos = this.listVideos();
    const pb = this.playback(videos);
    const mode = pb.resolved.effectiveMode;
    if ((mode !== "day" && mode !== "night") || !pb.nowPlaying) {
      throw new ConflictError("Não é possível pular agora: sem vídeo gravado em reprodução.");
    }
    const inc = pb.nowPlaying.remainingSeconds + 1;
    this.mutate(() => {
      this.db.prepare("UPDATE settings SET clock_offset_sec = clock_offset_sec + ? WHERE id = 1").run(inc);
    });
  }

  /** `videoExpanded` do player (toque na TV): só vale com allow_touch_expand=1. */
  handleVideoExpanded(expanded: boolean): boolean {
    if (this.settings().allow_touch_expand !== 1) return false;
    this.mutate(() => this.updateSettings({ video_expanded: expanded ? 1 : 0 }));
    return true;
  }

  /** `ended` do player: com sleepAfterCurrent ativo, dorme até o próximo dayStart. */
  handleEnded(): boolean {
    const s = this.settings();
    if (s.sleep_after_current !== 1) return false;
    this.mutate(() => {
      const until = nextOccurrenceMs(this.effectiveNow(s), parseHm(s.day_start) ?? 420, this.timezone);
      this.updateSettings({ mode: "sleep", mode_until: until, sleep_after_current: 0 });
    });
    return true;
  }

  /** `embedError` 100/101/150: gravado vira bloqueado; live entra em quarentena de 10 min. */
  handleEmbedError(youtubeId: string): boolean {
    const rows = (this.db.prepare("SELECT * FROM schedule_items WHERE youtube_id = ?").all(youtubeId) as VideoRow[]).map(
      toVideo,
    );
    if (rows.length === 0) return false;
    const hasLive = rows.some((v) => v.grid === "live" || v.isLive);
    this.mutate(() => {
      if (hasLive) this.quarantineLive(youtubeId);
      this.db
        .prepare(
          "UPDATE schedule_items SET embeddable = 0, enabled = 0, updated_at = ? WHERE youtube_id = ? AND grid <> 'live' AND is_live = 0",
        )
        .run(new Date(this.now()).toISOString(), youtubeId);
    });
    return true;
  }
}
