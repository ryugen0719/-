import {
  MICRO_SPOT_META,
  type CountType,
  type EnvironmentType,
  type LitterCategory,
  type LitterCondition,
  type MicroSpotType,
  type QuantityLevel,
  type ShotScale,
} from '../types/litter';
import type { LitterAiClassification } from './aiLitterDecision';
import { quantityLevelFromCount } from './litterAnalytics';

export const MAX_BATCH_PHOTOS = 50;
export const RECOMMENDED_BATCH_PHOTOS = 20;

export function clampIncomingFiles<T>(
  existingCount: number,
  incoming: readonly T[],
  maxTotal = MAX_BATCH_PHOTOS,
): { accepted: T[]; overflowCount: number } {
  const remaining = Math.max(0, maxTotal - existingCount);
  if (incoming.length <= remaining) {
    return { accepted: [...incoming], overflowCount: 0 };
  }
  return {
    accepted: incoming.slice(0, remaining),
    overflowCount: incoming.length - remaining,
  };
}

export type BatchItemStatus =
  | 'queued'
  | 'compressing'
  | 'classifying'
  | 'ready'
  | 'needs_review'
  | 'error'
  | 'saved';

export type BatchLocationSource = 'exif' | 'gps' | 'default' | 'manual';

export type BatchEditableField =
  | 'category'
  | 'spotType'
  | 'quantityLevel'
  | 'environment'
  | 'condition';

export interface BatchPhotoDraft {
  latitude: number;
  longitude: number;
  locationSource: BatchLocationSource;
  locationAccuracyMeters?: number | null;
  areaId: string;
  observedAt: string;
  category: LitterCategory | '';
  subCategory: string;
  spotType: MicroSpotType | '';
  quantityLevel: QuantityLevel | '';
  shotScale?: ShotScale;
  count: number | null;
  countType: CountType;
  condition: LitterCondition;
  environment: EnvironmentType | '';
  comment: string;
  nearDrain?: boolean;
  hasTrashBin?: boolean;
  hasShrubs?: boolean;
  hasFence?: boolean;
}

export interface BatchPhotoItem {
  id: string;
  fileName: string;
  photoHash?: string;
  status: BatchItemStatus;
  photoBlob: Blob | null;
  photoPreviewUrl: string | null;
  thumbnailUrl: string | null;
  photoSizeKb: number | null;
  classification: LitterAiClassification | null;
  errorMessage: string | null;
  draft: BatchPhotoDraft;
  isEditing: boolean;
  includePhoto: boolean;
  includeInSave: boolean;
  overriddenFields: BatchEditableField[];
}

export interface BatchQueueSummary {
  total: number;
  processing: number;
  readyToSave: number;
  needsAttention: number;
  errors: number;
  saved: number;
  withPhotoToSave: number;
}

export function createQueuedBatchItem(params: {
  id: string;
  fileName: string;
  photoHash?: string;
  defaultLat: number;
  defaultLng: number;
  defaultAreaId: string;
  defaultLocationSource?: BatchLocationSource;
  defaultAccuracyMeters?: number | null;
  nowIso?: string;
}): BatchPhotoItem {
  return {
    id: params.id,
    fileName: params.fileName,
    photoHash: params.photoHash,
    status: 'queued',
    photoBlob: null,
    photoPreviewUrl: null,
    thumbnailUrl: null,
    photoSizeKb: null,
    classification: null,
    errorMessage: null,
    draft: {
      latitude: params.defaultLat,
      longitude: params.defaultLng,
      locationSource: params.defaultLocationSource ?? 'default',
      locationAccuracyMeters: params.defaultAccuracyMeters ?? null,
      areaId: params.defaultAreaId,
      observedAt: params.nowIso ?? new Date().toISOString(),
      category: '',
      subCategory: '',
      spotType: '',
      quantityLevel: '',
      count: null,
      countType: 'visual',
      condition: 'scattered',
      environment: '',
      comment: '',
    },
    isEditing: false,
    includePhoto: true,
    includeInSave: true,
    overriddenFields: [],
  };
}

export function isItemDraftComplete(draft: BatchPhotoDraft): boolean {
  return Boolean(
    draft.category &&
      draft.spotType &&
      draft.quantityLevel &&
      draft.environment &&
      Number.isFinite(draft.latitude) &&
      Number.isFinite(draft.longitude),
  );
}

export function isItemSavable(item: BatchPhotoItem): boolean {
  if (!item.includeInSave) return false;
  if (item.status === 'saved' || item.status === 'queued' || item.status === 'compressing' || item.status === 'classifying') {
    return false;
  }
  return isItemDraftComplete(item.draft);
}

export function applyClassificationToItem(
  item: BatchPhotoItem,
  classification: LitterAiClassification,
): BatchPhotoItem {
  if (classification.noLitterWarning) {
    return {
      ...item,
      status: 'needs_review',
      classification,
      errorMessage: null,
      includeInSave: false,
    };
  }

  return {
    ...item,
    status: classification.privacyWarning ? 'needs_review' : 'ready',
    classification,
    errorMessage: null,
    includeInSave: true,
    overriddenFields: [],
    draft: {
      ...item.draft,
      category: classification.category.value,
      spotType: classification.spotType.value,
      quantityLevel: classification.quantityLevel.value,
      shotScale: classification.shotScale?.value ?? 'medium',
      count: null,
      countType: 'visual',
      environment: classification.environment.value,
      condition: classification.condition.value,
      nearDrain: classification.nearDrain,
      hasTrashBin: classification.hasTrashBin,
      hasShrubs: classification.hasShrubs,
      hasFence: classification.hasFence,
    },
  };
}

export function updateItemDraft(
  item: BatchPhotoItem,
  patch: Partial<BatchPhotoDraft>,
  overriddenField?: BatchEditableField,
): BatchPhotoItem {
  const nextDraft: BatchPhotoDraft = { ...item.draft, ...patch };

  // Keep implied flags and suggested environment synced when spotType changes
  if (patch.spotType && patch.spotType !== item.draft.spotType) {
    const spotMeta = MICRO_SPOT_META[patch.spotType];
    if (spotMeta) {
      if (!nextDraft.environment) {
        nextDraft.environment = spotMeta.suggestedEnvironment;
      }
      if (spotMeta.impliesNearDrain) nextDraft.nearDrain = true;
      if (spotMeta.impliesShrubs) nextDraft.hasShrubs = true;
      if (spotMeta.impliesFence) nextDraft.hasFence = true;
    }
  }

  // Keep quantityLevel synced when measured count is updated
  if (patch.count !== undefined) {
    if (patch.count !== null && patch.count > 0) {
      nextDraft.countType = 'measured';
      nextDraft.quantityLevel = quantityLevelFromCount(patch.count);
    } else {
      nextDraft.count = null;
      nextDraft.countType = 'visual';
    }
  }

  const overridden =
    overriddenField && !item.overriddenFields.includes(overriddenField)
      ? [...item.overriddenFields, overriddenField]
      : item.overriddenFields;

  const complete = isItemDraftComplete(nextDraft);
  const nextStatus: BatchItemStatus =
    item.status === 'saved'
      ? 'saved'
      : complete
        ? 'ready'
        : item.status === 'error'
          ? 'error'
          : 'needs_review';

  return {
    ...item,
    status: nextStatus,
    draft: nextDraft,
    includeInSave: complete ? true : item.includeInSave,
    overriddenFields: overridden,
  };
}

export function applyRunnerUpToItem(
  item: BatchPhotoItem,
  field: BatchEditableField,
  value: string,
): BatchPhotoItem {
  if (field === 'category') {
    return updateItemDraft(item, { category: value as LitterCategory }, 'category');
  }
  if (field === 'spotType') {
    return updateItemDraft(item, { spotType: value as MicroSpotType }, 'spotType');
  }
  if (field === 'quantityLevel') {
    return updateItemDraft(
      item,
      { quantityLevel: value as QuantityLevel, count: null, countType: 'visual' },
      'quantityLevel',
    );
  }
  if (field === 'environment') {
    return updateItemDraft(item, { environment: value as EnvironmentType }, 'environment');
  }
  return updateItemDraft(item, { condition: value as LitterCondition }, 'condition');
}

export function getSavableItems(items: BatchPhotoItem[]): BatchPhotoItem[] {
  return items.filter(isItemSavable);
}

export function summarizeBatchQueue(items: BatchPhotoItem[]): BatchQueueSummary {
  let processing = 0;
  let readyToSave = 0;
  let needsAttention = 0;
  let errors = 0;
  let saved = 0;
  let withPhotoToSave = 0;

  for (const item of items) {
    if (item.status === 'queued' || item.status === 'compressing' || item.status === 'classifying') {
      processing += 1;
    } else if (item.status === 'saved') {
      saved += 1;
    } else if (item.status === 'error') {
      errors += 1;
      if (isItemSavable(item)) {
        readyToSave += 1;
        if (item.includePhoto && item.photoBlob) withPhotoToSave += 1;
      }
    } else {
      if (item.status === 'needs_review') needsAttention += 1;
      if (isItemSavable(item)) {
        readyToSave += 1;
        if (item.includePhoto && item.photoBlob) withPhotoToSave += 1;
      }
    }
  }

  return {
    total: items.length,
    processing,
    readyToSave,
    needsAttention,
    errors,
    saved,
    withPhotoToSave,
  };
}

/**
 * Runs async tasks with bounded concurrency to avoid saturating network or API quotas
 * when a user uploads 10–30 photos at once.
 */
export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (items.length === 0) return;
  const maxWorkers = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;

  const runners = Array.from({ length: maxWorkers }, async () => {
    while (true) {
      if (signal?.aborted) break;
      const idx = cursor++;
      if (idx >= items.length) break;
      await worker(items[idx], idx);
    }
  });

  await Promise.all(runners);
}
