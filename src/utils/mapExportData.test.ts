import test from 'node:test';
import assert from 'node:assert/strict';
import type { LitterReport, SurveyArea } from '../types/litter';
import {
  buildExportFilename,
  buildMapGeoJson,
  computeHighResExportPlan,
  computeScaleBarSpec,
  computeTileGridForViewport,
  DEFAULT_MAP_EXPORT_TITLE,
  formatExportSubtitle,
  resolveExportTitle,
} from './mapExportData';

const AREAS: SurveyArea[] = [
  {
    id: 'area-1',
    name: '多摩川南岸・河川敷ゾーン',
    description: '',
    centerLat: 35.6138,
    centerLng: 139.6285,
    radiusMeters: 600,
    createdBy: 'system',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

function makeReport(overrides: Partial<LitterReport> & { id: string }): LitterReport {
  return {
    userId: 'uid-secret-123',
    anonymousReporterId: 'LM-001',
    reporterDisplayName: '山田太郎',
    latitude: 35.6142,
    longitude: 139.6288,
    category: 'plastic',
    count: 12,
    quantityLevel: 'medium',
    countType: 'measured',
    condition: 'concentrated',
    environment: 'river',
    spotType: 'drain',
    areaId: 'area-1',
    comment: '排水溝周辺に堆積',
    observedAt: '2026-12-15T09:00:00.000Z',
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-15T09:00:00.000Z',
    status: 'published',
    revisionCount: 0,
    ...overrides,
  };
}

test('buildMapGeoJson outputs RFC 7946 [lng, lat] points, excludes archived, and omits PII', () => {
  const reports = [
    makeReport({ id: 'r1' }),
    makeReport({ id: 'r2', status: 'archived', comment: 'hidden' }),
  ];

  const fc = buildMapGeoJson(reports, AREAS, '2026-12-15T10:00:00.000Z');
  assert.equal(fc.type, 'FeatureCollection');
  assert.equal(fc.features.length, 1);

  const f = fc.features[0];
  assert.equal(f.geometry.type, 'Point');
  assert.deepEqual(f.geometry.coordinates, [139.6288, 35.6142]);
  assert.equal(f.properties.categoryLabel, 'プラ袋・容器包装');
  assert.equal(f.properties.spotLabel, '排水溝・側溝');
  assert.equal(f.properties.areaName, '多摩川南岸・河川敷ゾーン');
  assert.equal(f.properties.estimatedItems, 12);
  assert.equal('userId' in f.properties, false);
  assert.equal('reporterDisplayName' in f.properties, false);
});

test('computeScaleBarSpec returns accurate metric labels and bounded widths across zoom levels', () => {
  const z14 = computeScaleBarSpec(35.6138, 14, 120);
  const z17 = computeScaleBarSpec(35.6138, 17, 120);

  assert.equal(z14.meters > z17.meters, true);
  assert.equal(z14.widthPx <= 120 && z14.widthPx >= 24, true);
  assert.equal(z17.widthPx <= 120 && z17.widthPx >= 24, true);
  assert.match(z14.label, /(m|km)$/);
});

test('buildExportFilename and formatExportSubtitle produce clean Japanese metadata strings', () => {
  const d = new Date(2026, 11, 15, 9, 5);
  assert.equal(buildExportFilename('machitrace-map', 'png', d), 'machitrace-map-2026-12-15_0905.png');
  assert.equal(
    buildExportFilename('machitrace-map', 'geojson', d),
    'machitrace-map-2026-12-15_0905.geojson',
  );

  const sub = formatExportSubtitle({
    shownCount: 7,
    totalCount: 10,
    layerMode: 'both',
    heatmapMetric: 'items',
    activeFilterCount: 2,
  });
  assert.match(sub, /表示中 7件 \/ 全10件/);
  assert.match(sub, /マーカー＋ヒートマップ/);
  assert.match(sub, /絞り込み 2件適用/);
});

test('computeHighResExportPlan upscales mobile and desktop viewports to >=2400px with bounded tile zoom', () => {
  const mobileHigh = computeHighResExportPlan(390, 420, 14, 'high');
  assert.equal(mobileHigh.outputMapWidth >= 2340, true);
  assert.equal(mobileHigh.outputMapWidth <= 3400, true);
  assert.equal(mobileHigh.tileZoom >= 15, true);
  assert.equal(mobileHigh.tileZoom <= 19, true);

  const desktopHigh = computeHighResExportPlan(860, 680, 14, 'high');
  assert.equal(desktopHigh.outputMapWidth >= 2400, true);
  assert.equal(desktopHigh.tileZoom, 15);

  const standard = computeHighResExportPlan(860, 680, 14, 'standard');
  assert.equal(standard.renderScale, 2);
  assert.equal(standard.tileZoom, 14);
});

test('computeTileGridForViewport covers full high-res output canvas with valid OSM tile URLs', () => {
  const plan = computeHighResExportPlan(800, 600, 14, 'high');
  const tiles = computeTileGridForViewport({
    centerLat: 35.6138,
    centerLng: 139.6285,
    baseZoom: 14,
    mapWidthCss: 800,
    mapHeightCss: 600,
    tileZoom: plan.tileZoom,
    renderScale: plan.renderScale,
  });

  assert.equal(tiles.length > 0 && tiles.length <= 64, true);
  const minX = Math.min(...tiles.map((t) => t.dx));
  const maxX = Math.max(...tiles.map((t) => t.dx + t.dw));
  const minY = Math.min(...tiles.map((t) => t.dy));
  const maxY = Math.max(...tiles.map((t) => t.dy + t.dh));

  assert.equal(minX <= 0, true);
  assert.equal(maxX >= plan.outputMapWidth - 1, true);
  assert.equal(minY <= 0, true);
  assert.equal(maxY >= plan.outputMapHeight - 1, true);
  assert.match(tiles[0].url, /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
});

test('resolveExportTitle trims custom titles and falls back to default when empty', () => {
  assert.equal(resolveExportTitle(''), DEFAULT_MAP_EXPORT_TITLE);
  assert.equal(resolveExportTitle('   \n  '), DEFAULT_MAP_EXPORT_TITLE);
  assert.equal(resolveExportTitle('  12月 多摩川清掃前調査  '), '12月 多摩川清掃前調査');
  assert.equal(resolveExportTitle('A'.repeat(100)).length, 80);
});

