import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_BATCH_PHOTOS,
  applyClassificationToItem,
  applyRunnerUpToItem,
  clampIncomingFiles,
  createQueuedBatchItem,
  getSavableItems,
  isItemSavable,
  runWithConcurrency,
  summarizeBatchQueue,
  updateItemDraft,
} from './batchPhotoQueue';
import type { LitterAiClassification } from './aiLitterDecision';

function makeClassification(overrides?: Partial<LitterAiClassification>): LitterAiClassification {
  return {
    containsLitterProbability: 0.94,
    noLitterWarning: false,
    privacyRiskProbability: 0.05,
    privacyWarning: false,
    category: {
      value: 'pet_bottle',
      confidence: 0.88,
      needsReview: false,
      runnerUp: { value: 'metal', probability: 0.08 },
    },
    spotType: { value: 'drain', confidence: 0.82, needsReview: false, runnerUp: null },
    quantityLevel: { value: 'medium', confidence: 0.79, needsReview: false, runnerUp: null },
    shotScale: { value: 'medium', confidence: 0.84, needsReview: false, runnerUp: null },
    environment: { value: 'road', confidence: 0.85, needsReview: false, runnerUp: null },
    condition: { value: 'concentrated', confidence: 0.81, needsReview: false, runnerUp: null },
    nearDrain: true,
    nearDrainProbability: 0.91,
    hasTrashBin: false,
    hasTrashBinProbability: 0.12,
    hasShrubs: false,
    hasFence: false,
    lowConfidenceFields: [],
    ...overrides,
  };
}

test('applyClassificationToItem fills draft and marks item ready to save', () => {
  const base = createQueuedBatchItem({
    id: 'item-1',
    fileName: 'photo1.jpg',
    defaultLat: 35.6895,
    defaultLng: 139.6917,
    defaultAreaId: 'area-1',
  });
  assert.equal(isItemSavable(base), false);

  const ready = applyClassificationToItem(base, makeClassification());
  assert.equal(ready.status, 'ready');
  assert.equal(ready.draft.category, 'pet_bottle');
  assert.equal(ready.draft.spotType, 'drain');
  assert.equal(ready.draft.quantityLevel, 'medium');
  assert.equal(ready.draft.nearDrain, true);
  assert.equal(ready.isEditing, false);
  assert.equal(isItemSavable(ready), true);
});

test('noLitterWarning excludes item from batch save until manually edited', () => {
  const base = createQueuedBatchItem({
    id: 'item-2',
    fileName: 'empty.jpg',
    defaultLat: 35.6895,
    defaultLng: 139.6917,
    defaultAreaId: 'area-1',
  });
  const warned = applyClassificationToItem(
    base,
    makeClassification({
      containsLitterProbability: 0.1,
      noLitterWarning: true,
    }),
  );
  assert.equal(warned.status, 'needs_review');
  assert.equal(warned.includeInSave, false);
  assert.equal(isItemSavable(warned), false);

  // Manual override completes item and enables save
  const edited = updateItemDraft(warned, {
    category: 'tobacco',
    spotType: 'roadside',
    quantityLevel: 'low',
    environment: 'road',
  });
  assert.equal(edited.status, 'ready');
  assert.equal(isItemSavable(edited), true);
});

test('applyRunnerUpToItem updates field and tracks override', () => {
  const base = createQueuedBatchItem({
    id: 'item-3',
    fileName: 'photo3.jpg',
    defaultLat: 35.6895,
    defaultLng: 139.6917,
    defaultAreaId: 'area-1',
  });
  const ready = applyClassificationToItem(base, makeClassification());
  const swapped = applyRunnerUpToItem(ready, 'category', 'metal');
  assert.equal(swapped.draft.category, 'metal');
  assert.deepEqual(swapped.overriddenFields, ['category']);
});

test('summarizeBatchQueue counts processing, ready, needsAttention, and savable items accurately', () => {
  const i1 = applyClassificationToItem(
    createQueuedBatchItem({
      id: '1',
      fileName: 'a.jpg',
      defaultLat: 35.68,
      defaultLng: 139.69,
      defaultAreaId: 'area-1',
    }),
    makeClassification(),
  );
  const i2 = {
    ...createQueuedBatchItem({
      id: '2',
      fileName: 'b.jpg',
      defaultLat: 35.68,
      defaultLng: 139.69,
      defaultAreaId: 'area-1',
    }),
    status: 'classifying' as const,
  };
  const i3 = applyClassificationToItem(
    createQueuedBatchItem({
      id: '3',
      fileName: 'c.jpg',
      defaultLat: 35.68,
      defaultLng: 139.69,
      defaultAreaId: 'area-1',
    }),
    makeClassification({ privacyWarning: true }),
  );

  const summary = summarizeBatchQueue([i1, i2, i3]);
  assert.equal(summary.total, 3);
  assert.equal(summary.processing, 1);
  assert.equal(summary.readyToSave, 2);
  assert.equal(summary.needsAttention, 1);
  assert.equal(getSavableItems([i1, i2, i3]).length, 2);
});

test('runWithConcurrency respects maximum concurrency limit', async () => {
  let active = 0;
  let peak = 0;
  const done: number[] = [];
  await runWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (num) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 15));
    done.push(num);
    active -= 1;
  });
  assert.equal(peak, 2);
  assert.equal(done.length, 6);
});

test('clampIncomingFiles enforces MAX_BATCH_PHOTOS limit cleanly', () => {
  const incoming = Array.from({ length: 65 }, (_, i) => `photo-${i}.jpg`);
  const res = clampIncomingFiles(0, incoming);
  assert.equal(res.accepted.length, MAX_BATCH_PHOTOS);
  assert.equal(res.overflowCount, 15);

  const res2 = clampIncomingFiles(45, incoming.slice(0, 10));
  assert.equal(res2.accepted.length, 5);
  assert.equal(res2.overflowCount, 5);

  const res3 = clampIncomingFiles(50, incoming.slice(0, 3));
  assert.equal(res3.accepted.length, 0);
  assert.equal(res3.overflowCount, 3);
});

test('runWithConcurrency stops picking up new tasks when AbortSignal fires', async () => {
  const controller = new AbortController();
  const started: number[] = [];
  await runWithConcurrency(
    [1, 2, 3, 4, 5, 6],
    1,
    async (num) => {
      started.push(num);
      if (num === 2) controller.abort();
      await new Promise((r) => setTimeout(r, 5));
    },
    controller.signal,
  );
  assert.deepEqual(started, [1, 2]);
});
