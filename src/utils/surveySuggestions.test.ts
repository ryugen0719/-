import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORY_LIST, MICRO_SPOT_LIST, type LitterReport } from '../types/litter';
import { computeSurveySuggestions } from './surveySuggestions';

function makeReport(overrides: Partial<LitterReport> & { id: string }): LitterReport {
  const now = '2026-12-15T10:00:00.000Z';
  return {
    userId: 'u1',
    anonymousReporterId: 'LM-001',
    reporterDisplayName: '調査員A',
    latitude: 35.6138,
    longitude: 139.6285,
    category: 'plastic',
    count: 3,
    quantityLevel: 'low',
    countType: 'visual',
    condition: 'scattered',
    environment: 'road',
    spotType: 'roadside',
    areaId: 'area-1',
    comment: '',
    observedAt: now,
    createdAt: now,
    updatedAt: now,
    status: 'published',
    revisionCount: 0,
    ...overrides,
  };
}

test('computeSurveySuggestions preserves canonical default order when history is empty', () => {
  const res = computeSurveySuggestions([]);
  assert.equal(res.hasHistory, false);
  assert.equal(res.analyzedCount, 0);
  assert.deepEqual(
    res.spots.map((s) => s.id),
    MICRO_SPOT_LIST.map((s) => s.id),
  );
  assert.deepEqual(
    res.categories.map((c) => c.id),
    CATEGORY_LIST.map((c) => c.id),
  );
  assert.equal(res.combos.length, 4);
  assert.equal(res.combos.every((c) => !c.isFromHistory), true);
});

test('computeSurveySuggestions promotes frequently recorded spots and categories to top', () => {
  const nowMs = Date.parse('2026-12-15T10:30:00.000Z');
  const reports: LitterReport[] = [
    makeReport({ id: '1', spotType: 'bench', category: 'glass', observedAt: '2026-12-15T10:20:00.000Z' }),
    makeReport({ id: '2', spotType: 'bench', category: 'glass', observedAt: '2026-12-15T10:15:00.000Z' }),
    makeReport({ id: '3', spotType: 'grass', category: 'metal', observedAt: '2026-12-15T10:10:00.000Z' }),
  ];

  const res = computeSurveySuggestions(reports, { nowMs });
  assert.equal(res.hasHistory, true);
  assert.equal(res.spots[0].id, 'bench');
  assert.equal(res.spots[0].isTopSuggested, true);
  assert.equal(res.spots[1].id, 'grass');
  assert.equal(res.categories[0].id, 'glass');
  assert.equal(res.categories[1].id, 'metal');
  assert.equal(res.combos[0].spotType, 'bench');
  assert.equal(res.combos[0].category, 'glass');
  assert.equal(res.combos[0].isFromHistory, true);
});

test('computeSurveySuggestions adapts category ranking to the selected micro-spot context', () => {
  const nowMs = Date.parse('2026-12-15T10:30:00.000Z');
  const reports: LitterReport[] = [
    makeReport({ id: '1', spotType: 'drain', category: 'tobacco', observedAt: '2026-12-15T10:25:00.000Z' }),
    makeReport({ id: '2', spotType: 'drain', category: 'tobacco', observedAt: '2026-12-15T10:20:00.000Z' }),
    makeReport({ id: '3', spotType: 'grass', category: 'plastic', observedAt: '2026-12-15T10:22:00.000Z' }),
    makeReport({ id: '4', spotType: 'grass', category: 'plastic', observedAt: '2026-12-15T10:18:00.000Z' }),
    makeReport({ id: '5', spotType: 'roadside', category: 'plastic', observedAt: '2026-12-15T08:00:00.000Z' }),
  ];

  // Overall plastic has 3 vs tobacco 2, yet selecting drain should promote tobacco #1
  const atDrain = computeSurveySuggestions(reports, { spotType: 'drain', nowMs });
  assert.equal(atDrain.categories[0].id, 'tobacco');
  assert.equal(atDrain.categories[0].contextCount, 2);

  // Selecting grass should promote plastic #1
  const atGrass = computeSurveySuggestions(reports, { spotType: 'grass', nowMs });
  assert.equal(atGrass.categories[0].id, 'plastic');
  assert.equal(atGrass.categories[0].contextCount, 2);
});

test('computeSurveySuggestions excludes archived reports and boosts recent sightings', () => {
  const nowMs = Date.parse('2026-12-15T10:30:00.000Z');
  const reports: LitterReport[] = [
    makeReport({ id: 'arch-1', spotType: 'fence', category: 'paper', status: 'archived' }),
    makeReport({ id: 'arch-2', spotType: 'fence', category: 'paper', status: 'archived' }),
    makeReport({ id: 'old-1', spotType: 'drain', category: 'metal', observedAt: '2026-11-01T10:00:00.000Z' }),
    makeReport({ id: 'recent-1', spotType: 'grass', category: 'food', observedAt: '2026-12-15T10:25:00.000Z' }),
  ];

  const res = computeSurveySuggestions(reports, { nowMs });
  assert.equal(res.analyzedCount, 2);
  assert.equal(res.spots[0].id, 'grass');
  assert.equal(res.categories[0].id, 'food');
  assert.equal(res.spots.find((s) => s.id === 'fence')?.totalCount, 0);
});
