import {
  availableChannels,
  computeLinearTarget,
  effectiveModeAt,
  resolvePlayback,
  scheduledModeAt,
} from "./linear";
import { mkState, mkVideo } from "../test/fakes";

const at = (h: number, m = 0) => Date.UTC(2026, 11, 18, h + 3, m, 0); // America/Sao_Paulo = UTC-3

describe("computeLinearTarget", () => {
  const items = [mkVideo(1, { durationSeconds: 100 }), mkVideo(2, { durationSeconds: 50 }), mkVideo(3, { durationSeconds: 25 })];

  it("retorna null para lista vazia, soma <= 0 ou tudo excluído", () => {
    expect(computeLinearTarget([], 1)).toBeNull();
    expect(computeLinearTarget([mkVideo(1, { durationSeconds: 0 })], 1)).toBeNull();
    expect(computeLinearTarget(items, 1, ["yt1", "yt2", "yt3"])).toBeNull();
  });

  it("calcula offset/restante, vira nas fronteiras e faz loop", () => {
    expect(computeLinearTarget(items, 42_000)).toMatchObject({ index: 0, offsetSeconds: 42, remainingSeconds: 58 });
    expect(computeLinearTarget(items, 100_000)).toMatchObject({ index: 1, offsetSeconds: 0 });
    expect(computeLinearTarget(items, 175_000)).toMatchObject({ index: 0, offsetSeconds: 0 });
    expect(computeLinearTarget(items, -1_000)).toMatchObject({ index: 2, offsetSeconds: 24 });
  });

  it("aplica clockOffsetSec (Pular) somando ao epoch", () => {
    expect(computeLinearTarget(items, 42_000, [], 59)).toMatchObject({ index: 1, offsetSeconds: 1 });
  });

  it("exclui IDs com erro e recalcula sobre os restantes", () => {
    const t = computeLinearTarget(items, 60_000, ["yt1"])!;
    expect(t.item.youtubeId).toBe("yt3");
    expect(t.offsetSeconds).toBe(10);
  });
});

describe("turnos da grade horária", () => {
  const s = { dayStart: "07:00", nightStart: "18:30", sleepStart: "20:30" };
  it.each([
    [6, 59, "sleep"], [7, 0, "day"], [18, 29, "day"], [18, 30, "night"], [20, 29, "night"], [20, 30, "sleep"], [0, 0, "sleep"],
  ])("%i:%i -> %s", (h, m, mode) => {
    expect(scheduledModeAt(at(h, m), s, "America/Sao_Paulo")).toBe(mode);
  });

  it("suporta sleepStart cruzando a meia-noite (night atravessa 00:00)", () => {
    const c = { dayStart: "07:00", nightStart: "19:00", sleepStart: "01:00" };
    expect(scheduledModeAt(at(23, 30), c, "America/Sao_Paulo")).toBe("night");
    expect(scheduledModeAt(at(0, 30), c, "America/Sao_Paulo")).toBe("night");
    expect(scheduledModeAt(at(1, 0), c, "America/Sao_Paulo")).toBe("sleep");
  });

  it("respeita o fuso informado", () => {
    expect(scheduledModeAt(at(12), s, "UTC")).toBe("day"); // 15:00 UTC
    expect(scheduledModeAt(at(19), s, "UTC")).toBe("sleep"); // 22:00 UTC
  });
});

describe("modo efetivo (manual com expiração)", () => {
  const base = mkState();
  it("manual vale enquanto modeUntil for futuro ou nulo", () => {
    const s = { ...base, mode: "night" as const, modeUntil: at(15) };
    expect(effectiveModeAt(s, at(12))).toBe("night");
    expect(effectiveModeAt({ ...s, modeUntil: null }, at(12))).toBe("night");
  });
  it("expira e volta ao turno da grade", () => {
    const s = { ...base, mode: "sleep" as const, modeUntil: at(12) };
    expect(effectiveModeAt(s, at(12))).toBe("day");
    expect(effectiveModeAt(s, at(12) + 1)).toBe("day");
  });
});

describe("resolvePlayback", () => {
  const day = [mkVideo(1, { durationSeconds: 100 }), mkVideo(2, { durationSeconds: 50 })];
  const night = [mkVideo(3, { grid: "night", durationSeconds: 60 })];
  const lives = [mkVideo(4, { grid: "live", isLive: true, durationSeconds: 0 }), mkVideo(5, { grid: "live", isLive: true, durationSeconds: 0, position: 5 })];
  const videos = [...day, ...night, ...lives];
  const input = (over = {}, now = at(12)) => ({ state: mkState(), videos, realNowMs: now, serverOffsetMs: 0, ...over });

  it("toca a grade do turno (day) com offset ancorado no epoch", () => {
    const pb = resolvePlayback(input());
    expect(pb.channel).toBe("day");
    expect(pb.target!.item.youtubeId).toBe(computeLinearTarget(day, at(12))!.item.youtubeId);
  });

  it("ignora desativados, bloqueados e lives na grade gravada", () => {
    const vs = [mkVideo(1, { enabled: false }), mkVideo(2, { embeddable: false }), mkVideo(6, { isLive: true }), mkVideo(7)];
    expect(resolvePlayback(input({ videos: vs })).target!.item.youtubeId).toBe("yt7");
  });

  it("sleep não tem alvo", () => {
    const pb = resolvePlayback(input({}, at(22)));
    expect(pb).toMatchObject({ effectiveMode: "sleep", channel: null, target: null });
  });

  it("override de canal curado: Noite durante o dia; ignorado em sleep", () => {
    expect(resolvePlayback(input({ choice: "night" })).channel).toBe("night");
    expect(resolvePlayback(input({ choice: "night" }, at(22))).target).toBeNull();
  });

  it("live: primeira não quarentenada, sem seek (offset 0)", () => {
    const state = mkState({ mode: "live", modeUntil: null });
    const pb = resolvePlayback(input({ state }));
    expect(pb).toMatchObject({ channel: "live", liveFallback: false });
    expect(pb.target).toMatchObject({ offsetSeconds: 0 });
    expect(pb.target!.item.youtubeId).toBe("yt4");
  });

  it("live em quarentena passa para a próxima; quarentena expirada volta", () => {
    const quarantined = mkState({ mode: "live", liveQuarantineUntil: { yt4: at(12) + 1000 } });
    expect(resolvePlayback(input({ state: quarantined })).target!.item.youtubeId).toBe("yt5");
    const expired = mkState({ mode: "live", liveQuarantineUntil: { yt4: at(12) } });
    expect(resolvePlayback(input({ state: expired })).target!.item.youtubeId).toBe("yt4");
  });

  it("quarentena local se soma à do servidor", () => {
    const state = mkState({ mode: "live" });
    const pb = resolvePlayback(input({ state, localQuarantine: { yt4: at(13) } }));
    expect(pb.target!.item.youtubeId).toBe("yt5");
  });

  it("sem lives disponíveis cai na grade do horário com liveFallback", () => {
    const state = mkState({ mode: "live", liveQuarantineUntil: { yt4: at(13), yt5: at(13) } });
    const pb = resolvePlayback(input({ state }));
    expect(pb).toMatchObject({ channel: "day", liveFallback: true });
    const later = mkState({ mode: "live", liveQuarantineUntil: { yt4: at(23), yt5: at(23) } });
    expect(resolvePlayback(input({ state: later }, at(19))).channel).toBe("night");
  });

  it("clockOffsetSec e simulatedOffsetMs/clockOffsetMs deslocam o relógio efetivo", () => {
    const base = resolvePlayback(input()).target!;
    const skipped = resolvePlayback(input({ state: mkState({ clockOffsetSec: base.remainingSeconds + 1 }) })).target!;
    expect(skipped.item.youtubeId).not.toBe(base.item.youtubeId);
    const sim = resolvePlayback(input({ state: mkState({ simulatedOffsetMs: 10 * 3600_000 }) }));
    expect(sim.effectiveMode).toBe("sleep"); // 12:00 + 10 h = 22:00
    const skew = resolvePlayback(input({ serverOffsetMs: 10 * 3600_000 }));
    expect(skew.effectiveMode).toBe("sleep");
  });
});

describe("availableChannels", () => {
  it("lista só canais com vídeos tocáveis", () => {
    const state = mkState();
    expect(availableChannels(state, [mkVideo(1)], at(12))).toEqual(["day"]);
    expect(availableChannels(state, [mkVideo(1, { enabled: false })], at(12))).toEqual([]);
    const all = [mkVideo(1), mkVideo(2, { grid: "night" }), mkVideo(3, { grid: "live", isLive: true, durationSeconds: 0 })];
    expect(availableChannels(state, all, at(12))).toEqual(["day", "night", "live"]);
    expect(availableChannels(mkState({ liveQuarantineUntil: { yt3: at(13) } }), all, at(12))).toEqual(["day", "night"]);
  });
});
