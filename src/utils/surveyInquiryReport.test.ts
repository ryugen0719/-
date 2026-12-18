import test from 'node:test';
import assert from 'node:assert/strict';
import type { LitterReport } from '../types/litter';
import type { SurveyCoveragePlan } from './surveyCoveragePlanner';
import {
  buildSavedSurveyRecord,
  buildSegmentSummaryCsv,
  compareSurveyRecords,
  formatInquiryReportMarkdown,
  generateInquirySummary,
} from './surveyInquiryReport';
import { computeDistributionBias } from './surveyCoveragePlanner';

function makePlan(): SurveyCoveragePlan {
  return {
    id: 'plan-1',
    areaGroupId: 'area-grp-school',
    roundNumber: 1,
    name: '学校南側 通学路エリア',
    boundary: { mode: 'radius', center: { lat: 35.6895, lng: 139.6917 }, radiusMeters: 250 },
    source: 'osm_roads',
    segments: [
      {
        id: 'seg-a',
        name: '通学路北通り',
        highway: 'residential',
        points: [
          { lat: 35.689, lng: 139.691 },
          { lat: 35.689, lng: 139.6921 },
        ],
        lengthMeters: 100,
        midpoint: { lat: 35.689, lng: 139.69155 },
        orderIndex: 1,
        bearingLabel: '東',
        visited: true,
        visitedAt: '2026-12-18T08:10:00.000Z',
      },
      {
        id: 'seg-b',
        name: '公園前歩道',
        highway: 'footway',
        points: [
          { lat: 35.69, lng: 139.691 },
          { lat: 35.69, lng: 139.6921 },
        ],
        lengthMeters: 100,
        midpoint: { lat: 35.69, lng: 139.69155 },
        orderIndex: 2,
        bearingLabel: '東',
        visited: true,
        visitedAt: '2026-12-18T08:20:00.000Z',
        cleanReasonTag: 'high_visibility',
        cleanNote: '見通しが良く花壇が整備されている',
      },
      {
        id: 'seg-c',
        name: '工事中路地',
        highway: 'service',
        points: [
          { lat: 35.691, lng: 139.691 },
          { lat: 35.691, lng: 139.6921 },
        ],
        lengthMeters: 80,
        midpoint: { lat: 35.691, lng: 139.69155 },
        orderIndex: 3,
        bearingLabel: '東',
        visited: false,
        skipped: true,
        skipReason: 'construction',
      },
    ],
    totalLengthMeters: 280,
    estimatedWalkMinutes: 6,
    createdAt: '2026-12-18T08:00:00.000Z',
  };
}

function makeReport(
  id: string,
  overrides: Partial<LitterReport> = {},
): LitterReport {
  return {
    id,
    userId: 'u1',
    anonymousReporterId: 'SURV-001',
    reporterDisplayName: '探究班A',
    latitude: 35.689,
    longitude: 139.6915,
    category: 'pet_bottle',
    count: 2,
    quantityLevel: 'high',
    countType: 'measured',
    condition: 'scattered',
    environment: 'road',
    spotType: 'drain',
    contextTags: ['vending_near', 'no_bin'],
    areaId: 'area-1',
    comment: '自販機横の側溝に集中',
    observedAt: '2026-12-18T08:12:00.000Z',
    createdAt: '2026-12-18T08:12:00.000Z',
    updatedAt: '2026-12-18T08:12:00.000Z',
    status: 'published',
    revisionCount: 0,
    segmentId: 'seg-a',
    ...overrides,
  };
}

test('generateInquirySummary builds evidence-backed proposals for littered surveys and clean surveys', () => {
  const plan = makePlan();
  const reports = [
    makeReport('r1', { category: 'pet_bottle', quantityLevel: 'high', spotType: 'drain' }),
    makeReport('r2', { category: 'pet_bottle', quantityLevel: 'medium', spotType: 'drain' }),
    makeReport('r3', { category: 'plastic', quantityLevel: 'low', spotType: 'grass' }),
  ];

  const record = buildSavedSurveyRecord({
    plan,
    reports,
    durationMinutes: 25,
    walkedMeters: 220,
    participantNames: ['田中', '佐藤'],
    isTeamSurvey: true,
    roomCode: 'MT4K9P',
    conductedAt: '2026-12-18T08:30:00.000Z',
  });

  assert.equal(record.biasSnapshot.activeSegments, 2);
  assert.equal(record.biasSnapshot.skippedSegments, 1);
  assert.equal(record.biasSnapshot.visitedSegments, 2);
  assert.equal(record.biasSnapshot.coveragePct, 100);
  assert.equal(record.biasSnapshot.cleanSegmentCount, 1);
  assert.equal(record.biasSnapshot.hotspotSegmentCount, 1);

  assert.equal(record.inquirySummary.proposals.length, 3);
  assert.equal(record.inquirySummary.categoryBreakdown[0]?.id, 'pet_bottle');
  assert.equal(record.inquirySummary.cleanReasonBreakdown[0]?.id, 'high_visibility');
  assert.ok(record.inquirySummary.keyFinding.includes('通学路北通り'));

  // Zero-report clean survey generates clean-maintenance proposal
  const zeroBias = computeDistributionBias(plan, []);
  const cleanSummary = generateInquirySummary({
    plan,
    bias: zeroBias,
    matchedReports: [],
  });
  assert.equal(cleanSummary.proposals.length, 1);
  assert.equal(cleanSummary.proposals[0].id, 'prop-maintain-clean');
  assert.ok(cleanSummary.proposals[0].hypothesis.includes('見通し'));
});

test('compareSurveyRecords quantifies density drop, clean-rate gain, and segment outcomes', () => {
  const planRound1 = makePlan();
  const before = buildSavedSurveyRecord({
    plan: planRound1,
    reports: [
      makeReport('b1', { segmentId: 'seg-a', quantityLevel: 'high' }),
      makeReport('b2', { segmentId: 'seg-a', quantityLevel: 'medium' }),
      makeReport('b3', { segmentId: 'seg-a', quantityLevel: 'low' }),
    ],
    durationMinutes: 20,
    walkedMeters: 200,
    participantNames: ['田中'],
    isTeamSurvey: false,
    roundNumber: 1,
    conductedAt: '2026-12-10T08:00:00.000Z',
  });

  const planRound2: SurveyCoveragePlan = {
    ...makePlan(),
    id: 'plan-2',
    roundNumber: 2,
  };
  const after = buildSavedSurveyRecord({
    plan: planRound2,
    reports: [
      makeReport('a1', { segmentId: 'seg-a', quantityLevel: 'low' }),
    ],
    durationMinutes: 18,
    walkedMeters: 205,
    participantNames: ['田中'],
    isTeamSurvey: false,
    roundNumber: 2,
    conductedAt: '2026-12-18T08:00:00.000Z',
  });

  const comparison = compareSurveyRecords(before, after);
  assert.equal(comparison.reportCountBefore, 3);
  assert.equal(comparison.reportCountAfter, 1);
  assert.equal(comparison.reportCountDelta, -2);
  assert.ok(comparison.densityDelta < 0);
  assert.equal(comparison.improvedCount, 1);
  assert.equal(comparison.stayedCleanCount, 1);
  assert.equal(comparison.worsenedCount, 0);
  assert.equal(comparison.persistentHotspotCount, 0);
  assert.ok(comparison.comparisonHeadline.includes('減少'));

  // Markdown export includes comparison section when provided
  const md = formatInquiryReportMarkdown(after, comparison);
  assert.ok(md.includes('# ごみログ 探究調査レポート'));
  assert.ok(md.includes('## 6. 同一エリア再調査（Before / After 比較）'));
  assert.ok(md.includes('改善 1区間'));
});

test('buildSegmentSummaryCsv produces UTF-8 BOM and properly escapes commas and quotes', () => {
  const plan = makePlan();
  plan.segments[0].name = '駅前, "メイン"通り';
  const record = buildSavedSurveyRecord({
    plan,
    reports: [makeReport('r1', { segmentId: 'seg-a' })],
    durationMinutes: 15,
    walkedMeters: 190,
    participantNames: ['佐藤'],
    isTeamSurvey: false,
  });

  const csv = buildSegmentSummaryCsv(record);
  assert.ok(csv.startsWith('\uFEFF区間番号,道路名,'));
  assert.ok(csv.includes('"駅前, ""メイン""通り"'));
  assert.ok(csv.includes('通行不可スキップ'));
  assert.ok(csv.includes('工事中'));
  assert.ok(csv.includes('クリーン確認済'));
});
