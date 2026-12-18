import test from 'node:test';
import assert from 'node:assert/strict';
import type { LitterReport } from '../types/litter';
import {
  buildCoveragePlanFromOverpass,
  buildFallbackGridSegments,
  buildOverpassRoadQuery,
  computeDistributionBias,
  computeSegmentsBounds,
  distanceToLoadedSegmentsMeters,
  findNearestUnvisitedSegment,
  isPointInPolygon,
  markSegmentsVisitedNearPoint,
  mergeCoveragePlanExpansion,
  validateSurveyBoundaryInput,
  type SurveyBoundary,
} from './surveyCoveragePlanner';

function makeReport(id: string, lat: number, lng: number, qty: LitterReport['quantityLevel'] = 'low'): LitterReport {
  return {
    id,
    userId: 'u1',
    anonymousReporterId: 'SURV-001',
    reporterDisplayName: '調査員A',
    latitude: lat,
    longitude: lng,
    category: 'pet_bottle',
    count: null,
    quantityLevel: qty,
    countType: 'visual',
    condition: 'scattered',
    environment: 'road',
    spotType: 'roadside',
    areaId: 'area-1',
    comment: '',
    observedAt: '2026-12-17T08:00:00Z',
    createdAt: '2026-12-17T08:00:00Z',
    updatedAt: '2026-12-17T08:00:00Z',
    status: 'published',
    revisionCount: 0,
  };
}

test('validateSurveyBoundaryInput accepts valid radius and polygon boundaries and rejects out-of-range inputs', () => {
  const okRadius = validateSurveyBoundaryInput({
    boundary: { mode: 'radius', center: { lat: 35.6895, lng: 139.6917 }, radiusMeters: 250 },
  });
  assert.equal(okRadius.ok, true);

  const tooBigRadius = validateSurveyBoundaryInput({
    boundary: { mode: 'radius', center: { lat: 35.6895, lng: 139.6917 }, radiusMeters: 2500 },
  });
  assert.equal(tooBigRadius.ok, false);

  const okPoly = validateSurveyBoundaryInput({
    boundary: {
      mode: 'polygon',
      polygon: [
        { lat: 35.688, lng: 139.69 },
        { lat: 35.688, lng: 139.693 },
        { lat: 35.691, lng: 139.693 },
        { lat: 35.691, lng: 139.69 },
      ],
    },
  });
  assert.equal(okPoly.ok, true);

  const tooFewVertices = validateSurveyBoundaryInput({
    boundary: {
      mode: 'polygon',
      polygon: [
        { lat: 35.688, lng: 139.69 },
        { lat: 35.691, lng: 139.693 },
      ],
    },
  });
  assert.equal(tooFewVertices.ok, false);
});

test('isPointInPolygon and buildOverpassRoadQuery behave accurately', () => {
  const square = [
    { lat: 35.68, lng: 139.69 },
    { lat: 35.68, lng: 139.7 },
    { lat: 35.69, lng: 139.7 },
    { lat: 35.69, lng: 139.69 },
  ];
  assert.equal(isPointInPolygon({ lat: 35.685, lng: 139.695 }, square), true);
  assert.equal(isPointInPolygon({ lat: 35.7, lng: 139.695 }, square), false);

  const q = buildOverpassRoadQuery({
    mode: 'radius',
    center: { lat: 35.685, lng: 139.695 },
    radiusMeters: 200,
  });
  assert.ok(q.includes('around:200,35.685000,139.695000'));
});

test('buildCoveragePlanFromOverpass orders connected OSM roads and falls back to grid when empty', () => {
  const boundary: SurveyBoundary = {
    mode: 'radius',
    center: { lat: 35.6895, lng: 139.6917 },
    radiusMeters: 250,
  };

  const plan = buildCoveragePlanFromOverpass({
    boundary,
    overpass: {
      elements: [
        { type: 'node', id: 1, lat: 35.689, lon: 139.691 },
        { type: 'node', id: 2, lat: 35.6895, lon: 139.691 },
        { type: 'node', id: 3, lat: 35.69, lon: 139.691 },
        { type: 'node', id: 4, lat: 35.69, lon: 139.692 },
        {
          type: 'way',
          id: 101,
          nodes: [1, 2, 3],
          tags: { highway: 'residential', name: 'さくら通り' },
        },
        {
          type: 'way',
          id: 102,
          nodes: [3, 4],
          tags: { highway: 'footway', name: '川沿い歩道' },
        },
      ],
    },
  });

  assert.equal(plan.source, 'osm_roads');
  assert.ok(plan.segments.length >= 2);
  assert.equal(plan.segments[0].orderIndex, 1);
  assert.ok(plan.totalLengthMeters > 100);

  const fallbackPlan = buildCoveragePlanFromOverpass({
    boundary,
    overpass: { elements: [] },
  });
  assert.equal(fallbackPlan.source, 'grid_fallback');
  assert.ok(fallbackPlan.segments.length >= 3);
  assert.ok(buildFallbackGridSegments(boundary).length >= 3);
});

test('markSegmentsVisitedNearPoint and computeDistributionBias separate clean, hotspot, and unvisited streets', () => {
  const boundary: SurveyBoundary = {
    mode: 'radius',
    center: { lat: 35.6895, lng: 139.6917 },
    radiusMeters: 300,
  };

  let plan = buildCoveragePlanFromOverpass({
    boundary,
    overpass: {
      elements: [
        { type: 'node', id: 1, lat: 35.689, lon: 139.6905 },
        { type: 'node', id: 2, lat: 35.689, lon: 139.6912 },
        { type: 'node', id: 3, lat: 35.6898, lon: 139.6905 },
        { type: 'node', id: 4, lat: 35.6898, lon: 139.6912 },
        { type: 'node', id: 5, lat: 35.6905, lon: 139.6905 },
        { type: 'node', id: 6, lat: 35.6905, lon: 139.6912 },
        { type: 'node', id: 7, lat: 35.6884, lon: 139.6905 },
        { type: 'node', id: 8, lat: 35.6884, lon: 139.6912 },
        { type: 'way', id: 201, nodes: [1, 2], tags: { highway: 'residential', name: 'A通り' } },
        { type: 'way', id: 202, nodes: [3, 4], tags: { highway: 'residential', name: 'B通り' } },
        { type: 'way', id: 203, nodes: [5, 6], tags: { highway: 'residential', name: 'C通り' } },
        { type: 'way', id: 204, nodes: [7, 8], tags: { highway: 'residential', name: 'D通り' } },
      ],
    },
  });

  // Walk along A通り, B通り, C通り; leave D通り unvisited!
  plan = markSegmentsVisitedNearPoint(plan, { lat: 35.689, lng: 139.6908 }).plan;
  plan = markSegmentsVisitedNearPoint(plan, { lat: 35.6898, lng: 139.6908 }).plan;
  plan = markSegmentsVisitedNearPoint(plan, { lat: 35.6905, lng: 139.6908 }).plan;

  const reports = [
    makeReport('r1', 35.689, 139.6907, 'high'), // on A通り (load 5)
    makeReport('r2', 35.689, 139.6909, 'medium'), // on A通り (load 2.5)
    makeReport('r3', 35.689, 139.691, 'low'), // on A通り (load 1) -> total load 8.5, hotspot!
    // B通り and C通り have 0 reports -> confirmed clean!
    // D通り is unvisited!
  ];

  const bias = computeDistributionBias(plan, reports);
  assert.equal(bias.visitedSegments, 3);
  assert.equal(bias.unvisitedSegments, 1);
  assert.equal(bias.hotspotSegmentCount, 1);
  assert.equal(bias.cleanSegmentCount, 2);
  assert.equal(bias.totalMatchedReports, 3);
  assert.equal(bias.paretoTop20SharePct, 100);
  assert.equal(bias.topHotspots[0]?.name, 'A通り');
  assert.equal(bias.nextUnvisited?.name, 'D通り');
});

test('appendGpsTrailPoint filters inaccurate/teleport points and uses multi-checkpoint auto-visit', async () => {
  const { appendGpsTrailPoint, createInitialGpsTrailState, reorderRemainingSegmentsFromPoint } =
    await import('./surveyCoveragePlanner');

  const boundary: SurveyBoundary = {
    mode: 'radius',
    center: { lat: 35.6895, lng: 139.6917 },
    radiusMeters: 300,
  };

  const plan = buildCoveragePlanFromOverpass({
    boundary,
    overpass: {
      elements: [
        { type: 'node', id: 1, lat: 35.689, lon: 139.691 },
        { type: 'node', id: 2, lat: 35.689, lon: 139.6916 },
        { type: 'node', id: 3, lat: 35.6897, lon: 139.691 },
        { type: 'node', id: 4, lat: 35.6897, lon: 139.6916 },
        { type: 'way', id: 301, nodes: [1, 2], tags: { highway: 'residential', name: '南通り' } },
        { type: 'way', id: 302, nodes: [3, 4], tags: { highway: 'residential', name: '北通り' } },
      ],
    },
  });

  // Reordering from near 南通り puts 南通り first
  const reordered = reorderRemainingSegmentsFromPoint(plan, { lat: 35.689, lng: 139.691 });
  assert.equal(reordered.segments[0].name, '南通り');

  let tracker = createInitialGpsTrailState();
  const seg = reordered.segments[0];
  const baseTs = Date.UTC(2026, 11, 18, 8, 0, 0);

  // 1) Inaccurate point (>55m) is rejected
  const badAcc = appendGpsTrailPoint(tracker, reordered, {
    lat: seg.points[0].lat,
    lng: seg.points[0].lng,
    timestamp: baseTs,
    accuracy: 95,
  });
  assert.equal(badAcc.acceptedPoint, false);
  assert.equal(badAcc.newlyVisitedIds.length, 0);

  // 2) Passing ONLY start checkpoint on a ~55m segment does NOT falsely auto-complete it
  const step1 = appendGpsTrailPoint(tracker, reordered, {
    lat: seg.points[0].lat,
    lng: seg.points[0].lng,
    timestamp: baseTs + 1000,
    accuracy: 10,
  });
  assert.equal(step1.acceptedPoint, true);
  assert.equal(step1.newlyVisitedIds.length, 0);
  tracker = step1.tracker;

  // 3) Sudden GPS teleport spike (>25 m/s) is ignored
  const spike = appendGpsTrailPoint(tracker, step1.plan, {
    lat: seg.points[0].lat + 0.005,
    lng: seg.points[0].lng,
    timestamp: baseTs + 2000,
    accuracy: 12,
  });
  assert.equal(spike.acceptedPoint, false);

  // 4) Walking smoothly to midpoint hits 2nd checkpoint -> auto-completes segment!
  const step2 = appendGpsTrailPoint(tracker, step1.plan, {
    lat: seg.midpoint.lat,
    lng: seg.midpoint.lng,
    timestamp: baseTs + 25000,
    accuracy: 8,
  });
  assert.equal(step2.acceptedPoint, true);
  assert.deepEqual(step2.newlyVisitedIds, [seg.id]);
  assert.equal(step2.plan.segments[0].visited, true);
  assert.ok(step2.tracker.walkedMeters >= 15);
});

test('computeDistributionBias excludes skipped segments from active denominator', () => {
  const boundary: SurveyBoundary = {
    mode: 'radius',
    center: { lat: 35.6895, lng: 139.6917 },
    radiusMeters: 300,
  };
  const plan = buildCoveragePlanFromOverpass({
    boundary,
    overpass: {
      elements: [
        { type: 'node', id: 1, lat: 35.689, lon: 139.6905 },
        { type: 'node', id: 2, lat: 35.689, lon: 139.6912 },
        { type: 'node', id: 3, lat: 35.6898, lon: 139.6905 },
        { type: 'node', id: 4, lat: 35.6898, lon: 139.6912 },
        { type: 'way', id: 401, nodes: [1, 2], tags: { highway: 'residential', name: '歩行可能通り' } },
        { type: 'way', id: 402, nodes: [3, 4], tags: { highway: 'residential', name: '工事通行止通り' } },
      ],
    },
  });

  const updated = {
    ...plan,
    segments: plan.segments.map((s) =>
      s.name === '工事通行止通り'
        ? { ...s, skipped: true, skipReason: 'construction' as const, visited: false }
        : { ...s, visited: true },
    ),
  };

  const bias = computeDistributionBias(updated, []);
  assert.equal(bias.totalSegments, 2);
  assert.equal(bias.skippedSegments, 1);
  assert.equal(bias.activeSegments, 1);
  assert.equal(bias.visitedSegments, 1);
  assert.equal(bias.unvisitedSegments, 0);
  assert.equal(bias.coveragePct, 100);
  assert.equal(bias.nextUnvisited, null);
});

test('findNearestUnvisitedSegment locates the closest uncolored road in any order', () => {
  const boundary: SurveyBoundary = {
    mode: 'radius',
    center: { lat: 35.6895, lng: 139.6917 },
    radiusMeters: 300,
  };
  const plan = buildCoveragePlanFromOverpass({
    boundary,
    overpass: {
      elements: [
        { type: 'node', id: 1, lat: 35.689, lon: 139.6905 },
        { type: 'node', id: 2, lat: 35.689, lon: 139.6912 },
        { type: 'node', id: 3, lat: 35.6902, lon: 139.6915 },
        { type: 'node', id: 4, lat: 35.6902, lon: 139.6922 },
        { type: 'way', id: 501, nodes: [1, 2], tags: { highway: 'residential', name: '南の道' } },
        { type: 'way', id: 502, nodes: [3, 4], tags: { highway: 'residential', name: '北の道' } },
      ],
    },
  });

  // Near 北の道 -> returns 北の道 even if 南の道 appeared first
  const nearNorth = findNearestUnvisitedSegment(plan, { lat: 35.6902, lng: 139.6918 });
  assert.ok(nearNorth);
  assert.equal(nearNorth.segment.name, '北の道');

  // When 北の道 is already colored, nearest uncolored falls back to 南の道
  const halfColored = {
    ...plan,
    segments: plan.segments.map((s) =>
      s.name === '北の道' ? { ...s, visited: true } : s,
    ),
  };
  const nextNearest = findNearestUnvisitedSegment(halfColored, { lat: 35.6902, lng: 139.6918 });
  assert.ok(nextNearest);
  assert.equal(nextNearest.segment.name, '南の道');
});

test('mergeCoveragePlanExpansion preserves colored progress and deduplicates overlapping roads', () => {
  const baseBoundary: SurveyBoundary = {
    mode: 'radius',
    center: { lat: 35.6895, lng: 139.6915 },
    radiusMeters: 250,
  };
  const basePlan = buildCoveragePlanFromOverpass({
    boundary: baseBoundary,
    overpass: {
      elements: [
        { type: 'node', id: 1, lat: 35.689, lon: 139.691 },
        { type: 'node', id: 2, lat: 35.689, lon: 139.6916 },
        { type: 'way', id: 601, nodes: [1, 2], tags: { highway: 'residential', name: '既存通り' } },
      ],
    },
  });

  const coloredBase = {
    ...basePlan,
    segments: basePlan.segments.map((s) => ({
      ...s,
      visited: true,
      visitedAt: '2026-12-18T02:00:00.000Z',
    })),
  };

  const incomingPlan = buildCoveragePlanFromOverpass({
    boundary: {
      mode: 'radius',
      center: { lat: 35.6905, lng: 139.692 },
      radiusMeters: 250,
    },
    overpass: {
      elements: [
        // Overlapping road (same coordinates)
        { type: 'node', id: 10, lat: 35.689, lon: 139.691 },
        { type: 'node', id: 11, lat: 35.689, lon: 139.6916 },
        // Brand-new neighboring road
        { type: 'node', id: 12, lat: 35.6908, lon: 139.692 },
        { type: 'node', id: 13, lat: 35.6908, lon: 139.6928 },
        { type: 'way', id: 601, nodes: [10, 11], tags: { highway: 'residential', name: '既存通り' } },
        { type: 'way', id: 602, nodes: [12, 13], tags: { highway: 'residential', name: '拡張先の道' } },
      ],
    },
  });

  const merged = mergeCoveragePlanExpansion(coloredBase, incomingPlan);
  assert.equal(merged.addedCount, 1);
  assert.equal(merged.skippedDuplicates, 1);
  assert.equal(merged.plan.segments.length, 2);
  assert.equal(merged.plan.segments[0].name, '既存通り');
  assert.equal(merged.plan.segments[0].visited, true);
  assert.equal(merged.plan.segments[1].name, '拡張先の道');
  assert.equal(merged.plan.segments[1].visited, false);

  const bounds = computeSegmentsBounds(merged.plan.segments);
  assert.ok(bounds);
  assert.ok(bounds.approxRadiusMeters >= 100);
  const farDist = distanceToLoadedSegmentsMeters({ lat: 35.695, lng: 139.695 }, merged.plan.segments);
  assert.ok(farDist > 300);
});
