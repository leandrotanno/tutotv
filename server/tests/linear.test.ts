import { describe, expect, it } from "vitest";
import {
  availableLives,
  computeLinearTarget,
  computeModeUntil,
  nextOccurrenceMs,
  parseHm,
  playableItems,
  resolveMode,
  resolvePlayback,
  scheduledShift,
  type GridVideo,
} from "../src/linear.js";

const TZ = "America/Sao_Paulo";
const CFG = { dayStart: "07:00", nightStart: "18:30", sleepStart: "20:30" };
/** Hora local de SP em 2026-12-18 (+dayOffset). */
const sp = (h: number, m = 0, d = 0) => Date.UTC(2026, 11, 18 + d, h + 3, m);

const L = (...d: number[]) => d.map((durationSeconds) => ({ durationSeconds }));
const at = (items: ReturnType<typeof L>, s: number) => computeLinearTarget(items, s * 1000);

describe("computeLinearTarget", () => {
  it("lista vazia retorna null", () => {
    expect(computeLinearTarget([], 123456)).toBeNull();
  });

  it("soma de durações <= 0 retorna null", () => {
    expect(computeLinearTarget(L(0, 0), 1000)).toBeNull();
  });

  it("1 vídeo de 120s: início, quase fim e volta", () => {
    const l = L(120);
    expect(at(l, 0)).toEqual({ index: 0, offsetSeconds: 0, remainingSeconds: 120 });
    expect(computeLinearTarget(l, 119_900)).toEqual({ index: 0, offsetSeconds: 119, remainingSeconds: 1 });
    expect(at(l, 120)).toEqual({ index: 0, offsetSeconds: 0, remainingSeconds: 120 });
  });

  it("múltiplos vídeos: fronteira exata de cada troca", () => {
    const l = L(100, 200, 50);
    expect(at(l, 0)).toEqual({ index: 0, offsetSeconds: 0, remainingSeconds: 100 });
    expect(at(l, 99)).toEqual({ index: 0, offsetSeconds: 99, remainingSeconds: 1 });
    expect(at(l, 100)).toEqual({ index: 1, offsetSeconds: 0, remainingSeconds: 200 });
    expect(at(l, 299)).toEqual({ index: 1, offsetSeconds: 199, remainingSeconds: 1 });
    expect(at(l, 300)).toEqual({ index: 2, offsetSeconds: 0, remainingSeconds: 50 });
    expect(at(l, 349)).toEqual({ index: 2, offsetSeconds: 49, remainingSeconds: 1 });
    expect(at(l, 350)).toEqual({ index: 0, offsetSeconds: 0, remainingSeconds: 100 });
  });

  it("ancora no epoch real, sem reiniciar à meia-noite UTC", () => {
    const l = L(100, 200, 50);
    const midnight = Date.UTC(2026, 11, 18, 0, 0, 0);
    const expected = (ms: number) => {
      const c = Math.floor(ms / 1000) % 350;
      return c < 100 ? 0 : c < 300 ? 1 : 2;
    };
    for (const delta of [-2000, -1000, 0, 1000, 2000]) {
      const r = computeLinearTarget(l, midnight + delta)!;
      expect(r.index).toBe(expected(midnight + delta));
    }
    const a = computeLinearTarget(l, midnight - 1000)!;
    const b = computeLinearTarget(l, midnight)!;
    const pos = (x: typeof a) => [0, 100, 300][x.index] + x.offsetSeconds;
    expect((pos(b) - pos(a) + 350) % 350).toBe(1);
  });

  it("não reinicia na meia-noite local (UTC-3)", () => {
    const l = L(100, 200, 50);
    const localMidnight = Date.UTC(2026, 11, 18, 3, 0, 0);
    const a = computeLinearTarget(l, localMidnight - 1000)!;
    const b = computeLinearTarget(l, localMidnight)!;
    const pos = (x: typeof a) => [0, 100, 300][x.index] + x.offsetSeconds;
    expect((pos(b) - pos(a) + 350) % 350).toBe(1);
  });

  it("trunca sub-segundos com floor", () => {
    const l = L(100, 200, 50);
    expect(computeLinearTarget(l, 99_999)).toEqual({ index: 0, offsetSeconds: 99, remainingSeconds: 1 });
    expect(computeLinearTarget(l, 100_000)).toEqual({ index: 1, offsetSeconds: 0, remainingSeconds: 200 });
  });

  it("módulo não-negativo para instantes anteriores ao epoch", () => {
    const l = L(100, 200, 50);
    expect(computeLinearTarget(l, -1000)).toEqual({ index: 2, offsetSeconds: 49, remainingSeconds: 1 });
    expect(computeLinearTarget(l, -500)).toEqual({ index: 2, offsetSeconds: 49, remainingSeconds: 1 });
    expect(computeLinearTarget(l, -350_000)).toEqual({ index: 0, offsetSeconds: 0, remainingSeconds: 100 });
  });
});

describe("computeLinearTarget com clockOffsetSec", () => {
  it("desloca o relógio em segundos", () => {
    const l = L(100, 200, 50);
    expect(computeLinearTarget(l, 0, 100)).toEqual({ index: 1, offsetSeconds: 0, remainingSeconds: 200 });
    expect(computeLinearTarget(l, 0, -1)).toEqual({ index: 2, offsetSeconds: 49, remainingSeconds: 1 });
  });
});

describe("turnos (fuso America/Sao_Paulo)", () => {
  it("Dia -> Noite -> Dormir nas fronteiras exatas", () => {
    expect(scheduledShift(sp(6, 59), CFG, TZ)).toBe("sleep");
    expect(scheduledShift(sp(7, 0), CFG, TZ)).toBe("day");
    expect(scheduledShift(sp(18, 29), CFG, TZ)).toBe("day");
    expect(scheduledShift(sp(18, 30), CFG, TZ)).toBe("night");
    expect(scheduledShift(sp(20, 29), CFG, TZ)).toBe("night");
    expect(scheduledShift(sp(20, 30), CFG, TZ)).toBe("sleep");
    expect(scheduledShift(sp(0, 0), CFG, TZ)).toBe("sleep");
  });

  it("respeita o fuso (mesmo instante UTC, turnos diferentes)", () => {
    const t = Date.UTC(2026, 11, 18, 10, 0); // 07:00 em SP, 10:00 em UTC
    expect(scheduledShift(t, CFG, "America/Sao_Paulo")).toBe("day");
    expect(scheduledShift(t, CFG, "UTC")).toBe("day");
    expect(scheduledShift(Date.UTC(2026, 11, 18, 21, 0), CFG, "UTC")).toBe("sleep");
    expect(scheduledShift(Date.UTC(2026, 11, 18, 21, 0), CFG, "America/Sao_Paulo")).toBe("day");
  });

  it("suporta horários que cruzam a meia-noite", () => {
    const cfg = { dayStart: "22:00", nightStart: "02:00", sleepStart: "05:00" };
    expect(scheduledShift(sp(21, 59), cfg, TZ)).toBe("sleep");
    expect(scheduledShift(sp(22, 0), cfg, TZ)).toBe("day");
    expect(scheduledShift(sp(23, 59), cfg, TZ)).toBe("day");
    expect(scheduledShift(sp(0, 0), cfg, TZ)).toBe("day");
    expect(scheduledShift(sp(1, 59), cfg, TZ)).toBe("day");
    expect(scheduledShift(sp(2, 0), cfg, TZ)).toBe("night");
    expect(scheduledShift(sp(4, 59), cfg, TZ)).toBe("night");
    expect(scheduledShift(sp(5, 0), cfg, TZ)).toBe("sleep");
  });

  it("parseHm valida HH:MM", () => {
    expect(parseHm("00:00")).toBe(0);
    expect(parseHm("23:59")).toBe(1439);
    for (const bad of ["24:00", "7:00", "07:60", "abc", "", 700, null]) expect(parseHm(bad)).toBeNull();
  });
});

describe("modo efetivo e expiração", () => {
  it("nextOccurrenceMs devolve o próximo instante futuro, inclusive amanhã", () => {
    expect(nextOccurrenceMs(sp(12), 18 * 60 + 30, TZ)).toBe(sp(18, 30));
    expect(nextOccurrenceMs(sp(18, 30), 18 * 60 + 30, TZ)).toBe(sp(18, 30, 1));
    expect(nextOccurrenceMs(sp(22), 7 * 60, TZ)).toBe(sp(7, 0, 1));
  });

  it("day/night/live expiram na menor virada futura; sleep no próximo dayStart", () => {
    expect(computeModeUntil("auto", sp(12), CFG, TZ)).toBeNull();
    expect(computeModeUntil("night", sp(12), CFG, TZ)).toBe(sp(18, 30));
    expect(computeModeUntil("live", sp(19), CFG, TZ)).toBe(sp(20, 30));
    expect(computeModeUntil("day", sp(21), CFG, TZ)).toBe(sp(7, 0, 1));
    expect(computeModeUntil("sleep", sp(12), CFG, TZ)).toBe(sp(7, 0, 1));
    expect(computeModeUntil("sleep", sp(3), CFG, TZ)).toBe(sp(7, 0));
  });

  it("modo manual vale até modeUntil e depois volta ao turno agendado", () => {
    const cfg = { ...CFG, mode: "night" as const, modeUntil: sp(18, 30) };
    expect(resolveMode(cfg, sp(12), TZ)).toMatchObject({ effectiveMode: "night", mode: "night", scheduledMode: "day" });
    expect(resolveMode(cfg, sp(18, 29), TZ).effectiveMode).toBe("night");
    expect(resolveMode(cfg, sp(18, 30), TZ)).toMatchObject({ effectiveMode: "night", mode: "auto", modeUntil: null });
    expect(resolveMode({ ...cfg, mode: "sleep", modeUntil: sp(7, 0, 1) }, sp(12), TZ).effectiveMode).toBe("sleep");
    expect(resolveMode({ ...cfg, mode: "sleep", modeUntil: sp(7, 0, 1) }, sp(7, 0, 1), TZ).effectiveMode).toBe("day");
    expect(resolveMode({ ...cfg, modeUntil: null }, sp(23), TZ).effectiveMode).toBe("night");
  });
});

describe("grade tocável, lives e fallback", () => {
  const v = (id: number, grid: "day" | "night" | "live", over: Partial<GridVideo> = {}): GridVideo => ({
    id,
    youtubeId: `v${id}`,
    grid,
    durationSeconds: grid === "live" ? 0 : 100,
    isLive: grid === "live",
    embeddable: true,
    enabled: true,
    position: id,
    ...over,
  });

  it("playableItems filtra desativados, bloqueados, lives e duração 0, ordenando por position/id", () => {
    const vs = [
      v(3, "day", { position: 0 }),
      v(1, "day", { position: 0 }),
      v(2, "day", { enabled: false }),
      v(4, "day", { embeddable: false }),
      v(5, "day", { isLive: true }),
      v(6, "day", { durationSeconds: 0 }),
      v(7, "night"),
    ];
    expect(playableItems(vs, "day").map((x) => x.id)).toEqual([1, 3]);
  });

  it("live: primeira disponível, sem seek; quarentena expira em <= now", () => {
    const vs = [v(1, "live"), v(2, "live")];
    expect(availableLives(vs, {}, 1000).map((x) => x.id)).toEqual([1, 2]);
    expect(availableLives(vs, { v1: 2000 }, 1000).map((x) => x.id)).toEqual([2]);
    expect(availableLives(vs, { v1: 1000 }, 1000).map((x) => x.id)).toEqual([1, 2]);
    const pb = resolvePlayback(vs, { scheduledMode: "day", effectiveMode: "live" }, 1000, 0, { v1: 2000 });
    expect(pb).toMatchObject({ grid: "live", liveFallback: false, nowPlaying: { offsetSeconds: 0 } });
    expect(pb.nowPlaying?.item.id).toBe(2);
  });

  it("sem live disponível cai na grade gravada do horário (night à noite, senão day)", () => {
    const vs = [v(1, "live"), v(2, "day"), v(3, "night")];
    const q = { v1: 5000 };
    const night = resolvePlayback(vs, { scheduledMode: "night", effectiveMode: "live" }, 1000, 0, q);
    expect(night).toMatchObject({ grid: "night", liveFallback: true });
    expect(night.nowPlaying?.item.id).toBe(3);
    const day = resolvePlayback(vs, { scheduledMode: "sleep", effectiveMode: "live" }, 1000, 0, q);
    expect(day).toMatchObject({ grid: "day", liveFallback: true });
  });

  it("sleep não toca nada", () => {
    const pb = resolvePlayback([v(1, "day")], { scheduledMode: "sleep", effectiveMode: "sleep" }, 0, 0, {});
    expect(pb).toMatchObject({ grid: null, nowPlaying: null, items: [] });
  });
});
