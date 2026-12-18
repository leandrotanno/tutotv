import { describe, expect, it } from "vitest";
import { computeLinearTarget } from "../src/linear.js";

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
