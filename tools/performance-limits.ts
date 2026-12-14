/** Production assets only. Browser and device results are separate evidence. */
export function checkAssetBudgets(entryGzip: number, packedTerrain: number) {
  for (const [name, bytes, limit] of [
    ["initial JS gzip", entryGzip, 100_000],
    ["packed terrain", packedTerrain, 150_000],
  ] as const) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > limit)
      throw new Error(`${name}: ${bytes} B (expected 1–${limit} B)`);
  }
}
