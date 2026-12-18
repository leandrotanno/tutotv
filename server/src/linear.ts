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
 * Retorna null se a lista estiver vazia ou a soma das durações for <= 0.
 */
export function computeLinearTarget(items: readonly LinearItem[], nowMs: number): LinearTarget | null {
  const total = items.reduce((sum, i) => sum + i.durationSeconds, 0);
  if (items.length === 0 || !(total > 0)) return null;
  const epochSeconds = Math.floor(nowMs / 1000);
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
