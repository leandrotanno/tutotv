import type { ScheduleItem } from "../services/schedule";

export interface LinearTarget {
  item: ScheduleItem;
  /** Índice do item na lista considerada (já sem os excluídos). */
  index: number;
  offsetSeconds: number;
  remainingSeconds: number;
}

/**
 * Motor linear (mesma regra do back-end, ver CONTRACT.md).
 * `excludedYoutubeIds` remove localmente vídeos que falharam no player.
 */
export function computeLinearTarget(
  items: readonly ScheduleItem[],
  nowMs: number,
  excludedYoutubeIds: Iterable<string> = [],
): LinearTarget | null {
  const excluded = new Set(excludedYoutubeIds);
  const list = excluded.size === 0 ? items : items.filter((i) => !excluded.has(i.youtubeId));
  if (list.length === 0) return null;
  const total = list.reduce((sum, i) => sum + i.durationSeconds, 0);
  if (!(total > 0)) return null;
  const epochSeconds = Math.floor(nowMs / 1000);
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
