import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHeatGradientPalette,
  computeGlobalPeakDensityPerHa,
  computeHeatmapScaleStats,
  computeHeatPoints,
  deduplicateLatestReportsByLocation,
  evaluateKdeDensityPerHa,
  metersPerPixelAtLat,
  normalizeHeatIntensity,
  quarticKernelPerHa,
  rasterizeKdeField,
} from './heatmapMath';
import type { LitterReport } from '../types/litter';

function makeReport(overrides: Partial<LitterReport>): LitterReport {
  return {
    id: 'rep-1',
    userId: 'u1',
    anonymousReporterId: 'SURV-A101',
    reporterDisplayName: '調査員A',
    latitude: 35.612,
    longitude: 139.627,
    category: 'plastic',
    count: 10,
    quantityLevel: 'medium',
    countType: 'measured',
    condition: 'scattered',
    environment: 'road',
    spotType: 'drain',
    areaId: 'area-1',
    comment: '',
    observedAt: '2026-12-15T09:00:00Z',
    createdAt: '2026-12-15T09:00:00Z',
    updatedAt: '2026-12-15T09:00:00Z',
    status: 'published',
    revisionCount: 0,
    ...overrides,
  };
}

test('computeHeatPoints supports items, count, and marine risk weighting while excluding archived reports', () => {
  const reports: LitterReport[] = [
    makeReport({ id: 'r1', count: 25, quantityLevel: 'high', environment: 'river', spotType: 'riverbank', nearDrain: true }),
    makeReport({ id: 'r2', count: null, quantityLevel: 'low', environment: 'residential', spotType: 'fence', nearDrain: false }),
    makeReport({ id: 'r3', count: 100, status: 'archived' }),
  ];

  const byItems = computeHeatPoints(reports, 'items');
  assert.equal(byItems.length, 2);
  assert.equal(byItems[0].weight, 25);
  assert.ok(byItems[1].weight >= 1 && byItems[1].weight < byItems[0].weight);

  const byCount = computeHeatPoints(reports, 'count');
  assert.equal(byCount[0].weight, 1);
  assert.equal(byCount[1].weight, 1);

  const byRisk = computeHeatPoints(reports, 'risk');
  // Riverbank near drain gets marineRiskWeight (2.5) * drainFactor (1.45) amplification
  assert.ok(byRisk[0].weight > byItems[0].weight * 3);
  assert.equal(byRisk[1].weight, byItems[1].weight);
});

test('deduplicateLatestReportsByLocation retains only the most recent report per fixed monitoring spot', () => {
  const reports: LitterReport[] = [
    makeReport({ id: 'old-heavy', latitude: 35.61082, longitude: 139.62418, count: 68, observedAt: '2026-11-03T09:00:00Z' }),
    makeReport({ id: 'newest-cleaned', latitude: 35.61085, longitude: 139.62420, count: 12, observedAt: '2026-12-14T09:00:00Z' }),
    makeReport({ id: 'far-spot', latitude: 35.6150, longitude: 139.6300, count: 20, observedAt: '2026-11-10T09:00:00Z' }),
  ];

  const deduped = deduplicateLatestReportsByLocation(reports, 25);
  assert.equal(deduped.length, 2);
  assert.ok(deduped.some((r) => r.id === 'newest-cleaned'));
  assert.ok(deduped.some((r) => r.id === 'far-spot'));
  assert.equal(deduped.some((r) => r.id === 'old-heavy'), false);
});

test('quarticKernelPerHa and evaluateKdeDensityPerHa are strictly additive, bounded, and physically calibrated', () => {
  // Analytical check for R = 100m: K(0) = 3 / (pi * 100^2) * 10000 = 3 / pi ~= 0.95493 / ha per unit weight
  const k0 = quarticKernelPerHa(0, 100);
  assert.ok(Math.abs(k0 - 3 / Math.PI) < 1e-6);
  assert.equal(quarticKernelPerHa(100, 100), 0);
  assert.equal(quarticKernelPerHa(150, 100), 0);
  assert.ok(quarticKernelPerHa(50, 100) < k0 && quarticKernelPerHa(50, 100) > 0);

  // Exact linear additivity: two colocated points of weight 10 = exact 2x density (no 8-bit alpha saturation)
  const single = [{ lat: 35.61, lng: 139.625, weight: 10 }];
  const doubled = [
    { lat: 35.61, lng: 139.625, weight: 10 },
    { lat: 35.61, lng: 139.625, weight: 10 },
  ];
  const d1 = evaluateKdeDensityPerHa(35.61, 139.625, single, 100);
  const d2 = evaluateKdeDensityPerHa(35.61, 139.625, doubled, 100);
  assert.ok(Math.abs(d2 - 2 * d1) < 1e-6);

  // Global peak is strictly equal to the denser cluster peak
  const mixed = [
    { lat: 35.61, lng: 139.625, weight: 10 },
    { lat: 35.61, lng: 139.625, weight: 50 },
    { lat: 35.62, lng: 139.64, weight: 5 },
  ];
  const peak = computeGlobalPeakDensityPerHa(mixed, 150);
  const scaleStats = computeHeatmapScaleStats(mixed, 'items', 150);
  assert.equal(scaleStats.peakDensityPerHa, peak);
  assert.ok(scaleStats.midDensityPerHa > 0 && scaleStats.midDensityPerHa < peak);
  assert.equal(scaleStats.unitLabel, '個/ha');
});

test('rasterizeKdeField distinguishes true hotspot peak from isolated low-weight spot without saturating', () => {
  const bandwidthMeters = 100;
  const radiusPx = 16;
  // Hotspot (weight 100) at (30, 30), quiet spot (weight 5) at (80, 30)
  const projected = [
    { x: 30, y: 30, weight: 100 },
    { x: 80, y: 30, weight: 5 },
  ];
  const peakPerHa = 100 * quarticKernelPerHa(0, bandwidthMeters);

  const result = rasterizeKdeField({
    width: 110,
    height: 60,
    projectedPoints: projected,
    bandwidthMeters,
    radiusPx,
    referencePeakPerHa: peakPerHa,
    maxOpacity: 0.85,
    showContours: false,
  });

  const hotspotIdx = (30 * 110 + 30) * 4;
  const quietIdx = (30 * 110 + 80) * 4;
  const emptyIdx = (5 * 110 + 5) * 4;

  // Empty area outside bandwidth radius is strictly transparent
  assert.equal(result.rgba[emptyIdx + 3], 0);
  // Hotspot center hits crimson peak (R=220, G=38, B=38)
  assert.equal(result.rgba[hotspotIdx], 220);
  assert.equal(result.rgba[hotspotIdx + 1], 38);
  assert.equal(result.rgba[hotspotIdx + 2], 38);
  // Quiet spot has 20x lower physical density -> cool teal/blue, NOT red
  assert.ok(result.densityGrid[30 * 110 + 30] / result.densityGrid[30 * 110 + 80] > 19.5);
  assert.ok(result.rgba[quietIdx] < 80, `expected cool low-red channel at quiet spot, got ${result.rgba[quietIdx]}`);
  assert.ok(result.rgba[quietIdx + 3] > 0);
});

test('metersPerPixelAtLat, normalizeHeatIntensity, and buildHeatGradientPalette behave monotonically', () => {
  const z14 = metersPerPixelAtLat(35.6138, 14);
  const z16 = metersPerPixelAtLat(35.6138, 16);
  assert.ok(Math.abs(z14 / z16 - 4) < 1e-6);

  assert.equal(normalizeHeatIntensity(0, 100), 0);
  const low = normalizeHeatIntensity(5, 100);
  const mid = normalizeHeatIntensity(40, 100);
  const high = normalizeHeatIntensity(100, 100);
  assert.ok(low > 0 && low < mid && mid < high && high === 1);

  const palette = buildHeatGradientPalette(0.8);
  assert.equal(palette.length, 256 * 4);
  assert.equal(palette[3], 0);
  const peak = 255 * 4;
  assert.equal(palette[peak], 220);
  assert.equal(palette[peak + 1], 38);
  assert.equal(palette[peak + 2], 38);
  assert.ok(palette[peak + 3] >= 200 && palette[peak + 3] <= 210);
});
