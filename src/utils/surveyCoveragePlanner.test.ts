import test from 'node:test';
import assert from 'node:assert/strict';
import type { LitterReport } from '../types/litter';
import {
  buildCoveragePlanFromOverpass,
  buildFallbackGridSegments,
  buildOverpassRoadQuery,
  computeDistributionBias,
  isPointInPolygon,
  markSegmentsVisitedNearPoint,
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
