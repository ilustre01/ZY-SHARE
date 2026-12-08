/**
 * Split a catalogue into stable, ordered rows. Each row owns an independent
 * horizontal scroller, so controls never move cards in another row.
 */
export function chunkIntoRows<T>(items: readonly T[], rowSize = 5): T[][] {
  const size = Math.max(1, Math.floor(rowSize) || 1);
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    rows.push(items.slice(index, index + size));
  }
  return rows;
}
