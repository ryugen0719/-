import test from 'node:test';
import assert from 'node:assert/strict';
import type { LitterReport, SurveySession } from '../types/litter';
import { SEED_SURVEY_AREAS } from '../data/seedData';
import {
  buildCrossTabMatrix,
  compareCustomGroups,
  computeCleanupEffect,
  computeSiteFactorImpacts,
  computeTeamCoverage,
  computeTemporalPatterns,
  CROSS_TAB_AXES,
  EXTENDED_COMPARISON_PRESETS,
  sliceAnalyticsReports,
} from './multiAnalytics';

const REF_NOW_MS = Date.parse('2026-12-15T12:00:00+09:00');

function makeFixtureReport(overrides: Partial<LitterReport> & { id: string }): LitterReport {
  return {
    userId: 'test-user-1',
    anonymousReporterId: 'SURV-T001',
    reporterDisplayName: 'テスト調査員1',
    latitude: 35.61,
    longitude: 139.626,
    category: 'plastic',
    count: 10,
    quantityLevel: 'medium',
    countType: 'measured',
    condition: 'scattered',
    environment: 'river',
    spotType: 'drain',
    areaId: 'area-river-south',
    comment: 'テスト記録',
    observedAt: '2026-12-10T09:00:00+09:00',
    createdAt: '2026-12-10T09:00:00+09:00',
    updatedAt: '2026-12-10T09:00:00+09:00',
    status: 'verified',
    revisionCount: 0,
    hasTrashBin: false,
    nearDrain: true,
    footTraffic: 'medium',
    cleanupState: 'routine',
    ...overrides,
  };
}

const TEST_REPORTS: LitterReport[] = [
  makeFixtureReport({
    id: 't1',
    areaId: 'area-river-south',
    category: 'plastic',
    spotType: 'riverbank',
    environment: 'river',
    count: 60,
    quantityLevel: 'massive',
    condition: 'piled',
    cleanupState: 'before_cleanup',
    nearDrain: true,
    hasTrashBin: false,
    footTraffic: 'high',
    observedAt: '2026-11-10T07:30:00+09:00',
    anonymousReporterId: 'SURV-A101',
  }),
  makeFixtureReport({
    id: 't2',
    areaId: 'area-river-south',
    category: 'plastic',
    spotType: 'drain',
    environment: 'river',
    count: 8,
    quantityLevel: 'medium',
    condition: 'scattered',
    cleanupState: 'after_cleanup',
    nearDrain: true,
    hasTrashBin: false,
    footTraffic: 'low',
    observedAt: '2026-11-12T10:15:00+09:00',
    anonymousReporterId: 'SURV-A101',
  }),
  makeFixtureReport({
    id: 't3',
    areaId: 'area-school-route',
    category: 'tobacco',
    spotType: 'grass',
    environment: 'school',
    count: 25,
    quantityLevel: 'high',
    condition: 'concentrated',
    cleanupState: 'routine',
    nearDrain: false,
    hasTrashBin: true,
    footTraffic: 'high',
    observedAt: '2026-12-12T16:10:00+09:00',
    anonymousReporterId: 'SURV-B202',
  }),
  makeFixtureReport({
    id: 't4',
    areaId: 'area-central-park',
    category: 'metal',
    spotType: 'bench',
    environment: 'park',
    count: 14,
    quantityLevel: 'medium',
    condition: 'scattered',
    cleanupState: 'routine',
    nearDrain: false,
    hasTrashBin: true,
    footTraffic: 'medium',
    observedAt: '2026-12-13T13:20:00+09:00',
    anonymousReporterId: 'SURV-C303',
  }),
  makeFixtureReport({
    id: 't5',
    areaId: 'area-residential-west',
    category: 'paper',
    spotType: 'roadside',
    environment: 'road',
    count: 18,
    quantityLevel: 'medium',
    condition: 'concentrated',
    cleanupState: 'before_cleanup',
    nearDrain: false,
    hasTrashBin: false,
    footTraffic: 'low',
    observedAt: '2026-12-14T19:40:00+09:00',
    anonymousReporterId: 'SURV-D404',
  }),
  makeFixtureReport({
    id: 't6',
    areaId: 'area-residential-west',
    category: 'food',
    spotType: 'drain',
    environment: 'residential',
    count: 4,
    quantityLevel: 'low',
    condition: 'scattered',
    cleanupState: 'after_cleanup',
    nearDrain: true,
    hasTrashBin: false,
    footTraffic: 'low',
    observedAt: '2026-12-14T08:05:00+09:00',
    anonymousReporterId: 'SURV-D404',
  }),
];

const TEST_SESSIONS: SurveySession[] = [
  {
    id: 'ts-1',
    userId: 'test-user-1',
    anonymousReporterId: 'SURV-A101',
    areaId: 'area-river-south',
    startedAt: '2026-11-10T07:00:00+09:00',
    endedAt: '2026-11-10T08:00:00+09:00',
    durationMinutes: 60,
    surveyMethod: 'walking',
    createdAt: '2026-11-10T08:05:00+09:00',
  },
  {
    id: 'ts-2',
    userId: 'test-user-2',
    anonymousReporterId: 'SURV-B202',
    areaId: 'area-school-route',
    startedAt: '2026-12-12T15:30:00+09:00',
    endedAt: '2026-12-12T16:15:00+09:00',
    durationMinutes: 45,
    surveyMethod: 'walking',
    createdAt: '2026-12-12T16:20:00+09:00',
  },
];

test('sliceAnalyticsReports filters accurately by area, dateRange, and category', () => {
  const all = sliceAnalyticsReports(
    TEST_REPORTS,
    { areaId: 'all', dateRange: 'all', category: 'all' },
    REF_NOW_MS,
  );
  assert.equal(all.length, TEST_REPORTS.length);

  const riverOnly = sliceAnalyticsReports(
    TEST_REPORTS,
    { areaId: 'area-river-south', dateRange: 'all', category: 'all' },
    REF_NOW_MS,
  );
  assert.equal(riverOnly.length, 2);
  assert.ok(riverOnly.every((r) => r.areaId === 'area-river-south'));

  const recent7d = sliceAnalyticsReports(
    TEST_REPORTS,
    { areaId: 'all', dateRange: '7d', category: 'all' },
    REF_NOW_MS,
  );
  assert.equal(recent7d.length, 4);

  const plasticRiver = sliceAnalyticsReports(
    TEST_REPORTS,
    { areaId: 'area-river-south', dateRange: 'all', category: 'plastic' },
    REF_NOW_MS,
  );
  assert.equal(plasticRiver.length, 2);
});

test('buildCrossTabMatrix computes exact row/column sums and top pairs across all 5 axes and metrics', () => {
  assert.equal(CROSS_TAB_AXES[0].id, 'spot_group_category_group');
  for (const axis of CROSS_TAB_AXES) {
    for (const metric of ['items', 'count'] as const) {
      const matrix = buildCrossTabMatrix(TEST_REPORTS, SEED_SURVEY_AREAS, axis.id, metric);
      assert.ok(matrix.rows.length >= 3, `axis ${axis.id} should have >= 3 non-empty rows`);
      assert.ok(matrix.columns.length >= 3, `axis ${axis.id} should have >= 3 non-empty cols`);
      assert.ok(matrix.grandTotal > 0);
      assert.ok(matrix.topPair !== null && matrix.topPair.value === matrix.maxCellValue);

      const sumRows = matrix.rows.reduce((s, r) => s + r.rowTotal, 0);
      const sumCols = matrix.columns.reduce((s, c) => s + c.total, 0);
      assert.equal(sumRows, matrix.grandTotal);
      assert.equal(sumCols, matrix.grandTotal);
    }
  }
});

test('computeCleanupEffect measures litter reduction between before_cleanup and after_cleanup', () => {
  const effect = computeCleanupEffect(TEST_REPORTS);
  assert.equal(effect.hasBeforeAfterData, true);
  assert.ok(effect.reductionRatePct !== null && effect.reductionRatePct > 50);
  assert.ok(effect.reaccumulationRatioPct !== null && effect.reaccumulationRatioPct > 0);
  const before = effect.stages.find((s) => s.stage === 'before_cleanup')!;
  const after = effect.stages.find((s) => s.stage === 'after_cleanup')!;
  assert.ok(before.avgItems > after.avgItems);
});

test('computeTemporalPatterns buckets reports accurately across JST weekdays, time-of-day, and cumulative series', () => {
  const temporal = computeTemporalPatterns(TEST_REPORTS);
  assert.equal(temporal.byWeekday.length, 7);
  assert.equal(temporal.byTimeOfDay.length, 5);

  const weekdayTotal = temporal.byWeekday.reduce((s, w) => s + w.reports, 0);
  const todTotal = temporal.byTimeOfDay.reduce((s, t) => s + t.reports, 0);
  assert.equal(weekdayTotal, TEST_REPORTS.length);
  assert.equal(todTotal, TEST_REPORTS.length);

  const lastPoint = temporal.dailySeries[temporal.dailySeries.length - 1];
  assert.equal(lastPoint.cumulativeReports, TEST_REPORTS.length);
  assert.equal(lastPoint.cumulativeItems, 129);
});

test('computeSiteFactorImpacts, compareCustomGroups, and computeTeamCoverage return complete anonymized analytics', () => {
  const impacts = computeSiteFactorImpacts(TEST_REPORTS);
  assert.ok(impacts.length >= 8);
  assert.ok(impacts.some((i) => i.id === 'near-drain-yes'));
  assert.ok(impacts.some((i) => i.id === 'bin-no'));

  for (const preset of EXTENDED_COMPARISON_PRESETS) {
    const cmp = compareCustomGroups(TEST_REPORTS, SEED_SURVEY_AREAS, {
      mode: 'preset',
      presetId: preset.id,
    });
    assert.ok(cmp.groupA.count > 0, `preset ${preset.id} groupA empty`);
    assert.ok(cmp.groupB.count > 0, `preset ${preset.id} groupB empty`);
  }

  const areaCmp = compareCustomGroups(TEST_REPORTS, SEED_SURVEY_AREAS, {
    mode: 'area',
    areaA: 'area-river-south',
    areaB: 'area-school-route',
  });
  assert.equal(areaCmp.groupA.count, 2);
  assert.equal(areaCmp.groupB.count, 1);

  const catCmp = compareCustomGroups(TEST_REPORTS, SEED_SURVEY_AREAS, {
    mode: 'category',
    catA: 'plastic',
    catB: 'tobacco',
  });
  assert.equal(catCmp.groupA.count, 2);
  assert.equal(catCmp.groupB.count, 1);

  const teams = computeTeamCoverage(TEST_REPORTS, SEED_SURVEY_AREAS, TEST_SESSIONS);
  assert.equal(teams.length, 4);
  assert.ok(teams.every((t) => t.anonymousReporterId.startsWith('SURV-')));
});
