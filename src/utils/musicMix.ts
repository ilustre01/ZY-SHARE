/**
 * Builds a shuffled copy of selected tracks for a one-off music mix.
 * Uses Fisher–Yates and leaves the original catalogue/playlist order unchanged.
 */
export function shuffleMusicTracks<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const sample = random();
    const safeSample = Number.isFinite(sample) ? Math.min(0.999999999999, Math.max(0, sample)) : 0;
    const swapIndex = Math.floor(safeSample * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}
