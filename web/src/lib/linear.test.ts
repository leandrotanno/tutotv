import { computeLinearTarget } from "./linear";
import type { ScheduleItem } from "../services/schedule";

const mk = (id: number, d: number): ScheduleItem => ({
  id, youtubeId: `yt${id}`, title: `V${id}`, durationSeconds: d, thumbnailUrl: "", position: id,
  createdAt: "", updatedAt: "",
});
const items = [mk(1, 100), mk(2, 50), mk(3, 25)]; // total 175

describe("computeLinearTarget", () => {
  it("retorna null para lista vazia ou soma <= 0", () => {
    expect(computeLinearTarget([], 123456)).toBeNull();
    expect(computeLinearTarget([mk(1, 0)], 123456)).toBeNull();
  });

  it("calcula offset e restante dentro do primeiro vídeo", () => {
    expect(computeLinearTarget(items, 42_000)).toMatchObject({ index: 0, offsetSeconds: 42, remainingSeconds: 58 });
  });

  it("vira de vídeo exatamente nas fronteiras", () => {
    expect(computeLinearTarget(items, 99_999)).toMatchObject({ index: 0, offsetSeconds: 99 });
    expect(computeLinearTarget(items, 100_000)).toMatchObject({ index: 1, offsetSeconds: 0, remainingSeconds: 50 });
    expect(computeLinearTarget(items, 150_000)).toMatchObject({ index: 2, offsetSeconds: 0 });
    expect(computeLinearTarget(items, 174_999)).toMatchObject({ index: 2, offsetSeconds: 24, remainingSeconds: 1 });
  });

  it("faz loop ao fim do ciclo", () => {
    expect(computeLinearTarget(items, 175_000)).toMatchObject({ index: 0, offsetSeconds: 0 });
    expect(computeLinearTarget(items, 176_500)).toMatchObject({ index: 0, offsetSeconds: 1 });
  });

  it("funciona com epoch grande", () => {
    const now = 1_734_480_000_000;
    const cycle = (now / 1000) % 175;
    const t = computeLinearTarget(items, now)!;
    const starts = [0, 100, 150];
    expect(starts[t.index] + t.offsetSeconds).toBe(cycle);
  });

  it("ignora a fração de milissegundos e tolera tempo negativo", () => {
    expect(computeLinearTarget(items, 42_999)).toMatchObject({ offsetSeconds: 42 });
    expect(computeLinearTarget(items, -1_000)).toMatchObject({ index: 2, offsetSeconds: 24 });
  });

  it("exclui localmente youtubeIds com erro e recalcula sobre os restantes", () => {
    const t = computeLinearTarget(items, 60_000, ["yt1"])!; // total 75: ciclo 60 -> yt3 offset 10
    expect(t).toMatchObject({ index: 1, offsetSeconds: 10 });
    expect(t.item.youtubeId).toBe("yt3");
    expect(computeLinearTarget(items, 60_000, new Set(["yt1", "yt2", "yt3"]))).toBeNull();
  });
});
