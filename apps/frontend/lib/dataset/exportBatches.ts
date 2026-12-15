export const EXPORT_BATCH_MAX_ITEMS = 50;
// Keep each export ZIP safely below Supabase Storage's 50 MiB object cap
// (preprocessed JPEG bundles add ~5% ZIP container and manifest overhead).
export const EXPORT_BATCH_MAX_PREPROCESSED_BYTES = 38 * 1024 * 1024;
export const DEFAULT_UNKNOWN_ARTIFACT_BYTES = 1_800_000;

export interface ExportSelectionItem {
  id: string;
  artifactSizeBytes?: number | null;
}

export interface ExportBatchPlan {
  ids: string[];
  estimatedBytes: number;
}

export function buildExportBatches(
  items: ReadonlyArray<ExportSelectionItem>,
  options?: { maxItems?: number; maxPreprocessedBytes?: number },
): ExportBatchPlan[] {
  const maxItems = Math.max(1, options?.maxItems ?? EXPORT_BATCH_MAX_ITEMS);
  const maxBytes = Math.max(1, options?.maxPreprocessedBytes ?? EXPORT_BATCH_MAX_PREPROCESSED_BYTES);
  const seen = new Set<string>();
  const batches: ExportBatchPlan[] = [];
  let currentIds: string[] = [];
  let currentBytes = 0;

  for (const item of items) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const rawSize = item.artifactSizeBytes;
    const itemBytes =
      typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize > 0
        ? rawSize
        : DEFAULT_UNKNOWN_ARTIFACT_BYTES;

    const exceedsCount = currentIds.length >= maxItems;
    const exceedsBytes = currentIds.length > 0 && currentBytes + itemBytes > maxBytes;
    if (exceedsCount || exceedsBytes) {
      batches.push({ ids: currentIds, estimatedBytes: currentBytes });
      currentIds = [];
      currentBytes = 0;
    }
    currentIds.push(item.id);
    currentBytes += itemBytes;
  }

  if (currentIds.length > 0) {
    batches.push({ ids: currentIds, estimatedBytes: currentBytes });
  }
  return batches;
}
