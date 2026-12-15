import { describe, expect, it } from "vitest";
import {
  buildExportBatches,
  DEFAULT_UNKNOWN_ARTIFACT_BYTES,
  EXPORT_BATCH_MAX_ITEMS,
  EXPORT_BATCH_MAX_PREPROCESSED_BYTES,
} from "./exportBatches";

describe("buildExportBatches", () => {
  it("keeps small selections in a single batch and deduplicates IDs", () => {
    const batches = buildExportBatches([
      { id: "a", artifactSizeBytes: 1_200_000 },
      { id: "a", artifactSizeBytes: 1_200_000 },
      { id: "b", artifactSizeBytes: 1_500_000 },
    ]);
    expect(batches).toEqual([{ ids: ["a", "b"], estimatedBytes: 2_700_000 }]);
  });

  it("splits 97 realistic 1.35 MiB clips into safe <= 38 MiB and <= 50 item batches", () => {
    const clips = Array.from({ length: 97 }, (_, idx) => ({
      id: `clip-${idx + 1}`,
      artifactSizeBytes: Math.round(1.35 * 1024 * 1024),
    }));
    const batches = buildExportBatches(clips);
    expect(batches.length).toBeGreaterThanOrEqual(4);
    expect(batches.reduce((sum, batch) => sum + batch.ids.length, 0)).toBe(97);
    for (const batch of batches) {
      expect(batch.ids.length).toBeLessThanOrEqual(EXPORT_BATCH_MAX_ITEMS);
      expect(batch.estimatedBytes).toBeLessThanOrEqual(EXPORT_BATCH_MAX_PREPROCESSED_BYTES);
    }
  });

  it("enforces the 50-item cap even when individual bundles are tiny", () => {
    const clips = Array.from({ length: 51 }, (_, idx) => ({
      id: `tiny-${idx + 1}`,
      artifactSizeBytes: 50_000,
    }));
    const batches = buildExportBatches(clips);
    expect(batches).toHaveLength(2);
    expect(batches[0].ids).toHaveLength(50);
    expect(batches[1].ids).toHaveLength(1);
  });

  it("uses a conservative fallback size when artifact_size_bytes is missing and never drops oversized single clips", () => {
    const fallbackBatches = buildExportBatches([
      { id: "u1", artifactSizeBytes: null },
      { id: "u2" },
    ]);
    expect(fallbackBatches).toEqual([
      { ids: ["u1", "u2"], estimatedBytes: DEFAULT_UNKNOWN_ARTIFACT_BYTES * 2 },
    ]);

    const hugeBatches = buildExportBatches([
      { id: "huge", artifactSizeBytes: EXPORT_BATCH_MAX_PREPROCESSED_BYTES + 10_000_000 },
      { id: "next", artifactSizeBytes: 1_000_000 },
    ]);
    expect(hugeBatches).toHaveLength(2);
    expect(hugeBatches[0].ids).toEqual(["huge"]);
    expect(hugeBatches[1].ids).toEqual(["next"]);
  });
});
