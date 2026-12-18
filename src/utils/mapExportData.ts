import {
  CATEGORY_META,
  CONDITION_LABELS,
  ENVIRONMENT_META,
  MICRO_SPOT_META,
  QUANTITY_META,
  type LitterReport,
  type SurveyArea,
} from '../types/litter';
import { effectiveItemEstimate } from './litterAnalytics';
import type { HeatmapMetric } from './heatmapMath';

export type MapExportLayerMode = 'markers' | 'heatmap' | 'both';
export type MapExportQuality = 'standard' | 'high';

export const DEFAULT_MAP_EXPORT_TITLE = 'ごみログ 地域ゴミ調査マップ';

export function resolveExportTitle(customTitle?: string): string {
  const normalized = (customTitle ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!normalized) return DEFAULT_MAP_EXPORT_TITLE;
  return normalized.slice(0, 80);
}

export interface ScaleBarSpec {
  meters: number;
  label: string;
  widthPx: number;
}

export interface HighResExportPlan {
  quality: MapExportQuality;
  renderScale: number;
  outputMapWidth: number;
  outputMapHeight: number;
  tileZoom: number;
  pixelRatioLabel: string;
}

export interface TileDrawRect {
  z: number;
  x: number;
  y: number;
  url: string;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export interface GeoJsonFeature {
  type: 'Feature';
  id: string;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: {
    category: string;
    categoryLabel: string;
    subCategory: string | null;
    spotType: string | null;
    spotLabel: string | null;
    quantityLevel: string;
    quantityLabel: string;
    count: number | null;
    estimatedItems: number;
    environment: string;
    environmentLabel: string;
    condition: string;
    conditionLabel: string;
    areaId: string;
    areaName: string;
    observedAt: string;
    status: string;
    anonymousReporterId: string;
    comment: string;
  };
}

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  name: string;
  generatedAt: string;
  features: GeoJsonFeature[];
}

/**
 * Builds an RFC 7946 anonymized GeoJSON FeatureCollection for GIS tools
 * (QGIS, Google Earth, Felt, etc.), excluding archived reports and PII.
 */
export function buildMapGeoJson(
  reports: LitterReport[],
  areas: SurveyArea[],
  generatedAtIso: string = new Date().toISOString(),
): GeoJsonFeatureCollection {
  const areaNameMap = new Map(areas.map((a) => [a.id, a.name]));
  const activeReports = reports.filter((r) => r.status !== 'archived');

  const features: GeoJsonFeature[] = activeReports.map((r) => ({
    type: 'Feature',
    id: r.id,
    geometry: {
      type: 'Point',
      coordinates: [Number(r.longitude.toFixed(6)), Number(r.latitude.toFixed(6))],
    },
    properties: {
      category: r.category,
      categoryLabel: CATEGORY_META[r.category].label,
      subCategory: r.subCategory ?? null,
      spotType: r.spotType ?? null,
      spotLabel: r.spotType ? MICRO_SPOT_META[r.spotType].label : null,
      quantityLevel: r.quantityLevel,
      quantityLabel: QUANTITY_META[r.quantityLevel].label,
      count: r.count,
      estimatedItems: effectiveItemEstimate(r),
      environment: r.environment,
      environmentLabel: ENVIRONMENT_META[r.environment].label,
      condition: r.condition,
      conditionLabel: CONDITION_LABELS[r.condition],
      areaId: r.areaId,
      areaName: areaNameMap.get(r.areaId) ?? r.areaId,
      observedAt: r.observedAt,
      status: r.status,
      anonymousReporterId: r.anonymousReporterId,
      comment: r.comment,
    },
  }));

  return {
    type: 'FeatureCollection',
    name: 'ごみログ 地域ゴミ調査マップ',
    generatedAt: generatedAtIso,
    features,
  };
}

export function buildExportFilename(
  prefix: string,
  ext: 'png' | 'geojson' | 'csv',
  now: Date = new Date(),
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(
    now.getHours(),
  )}${pad(now.getMinutes())}`;
  return `${prefix}-${stamp}.${ext}`;
}

export function formatExportSubtitle(opts: {
  shownCount: number;
  totalCount: number;
  layerMode: MapExportLayerMode;
  heatmapMetric: HeatmapMetric;
  activeFilterCount: number;
  bandwidthMeters?: number;
  latestOnlyPerSpot?: boolean;
}): string {
  const metricText =
    opts.heatmapMetric === 'items'
      ? '推定個数密度'
      : opts.heatmapMetric === 'risk'
        ? '海洋流出リスク密度'
        : '登録件数密度';

  const bwText = opts.bandwidthMeters ? `・半径${opts.bandwidthMeters}m` : '';
  const latestText = opts.latestOnlyPerSpot ? '・最新値補正' : '';

  const modeLabel =
    opts.layerMode === 'markers'
      ? 'マーカー表示'
      : opts.layerMode === 'heatmap'
        ? `ヒートマップ（${metricText}${bwText}${latestText}）`
        : `マーカー＋ヒートマップ（${metricText}${bwText}${latestText}）`;

  const filterNote =
    opts.activeFilterCount > 0 ? ` · 絞り込み ${opts.activeFilterCount}件適用` : '';

  return `表示中 ${opts.shownCount}件 / 全${opts.totalCount}件 · ${modeLabel}${filterNote}`;
}

const NICE_SCALE_METERS = [
  10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000,
];

/**
 * Calculates a geographically accurate Web Mercator scale bar specification
 * for the exported map PNG at the given center latitude and zoom level.
 */
export function computeScaleBarSpec(
  latDeg: number,
  zoom: number,
  maxWidthPx = 120,
): ScaleBarSpec {
  const clampedLat = Math.max(-85, Math.min(85, latDeg));
  const metersPerPixel =
    (156543.03392 * Math.cos((clampedLat * Math.PI) / 180)) / Math.pow(2, zoom);
  const maxMeters = Math.max(10, metersPerPixel * maxWidthPx);

  let chosen = NICE_SCALE_METERS[0];
  for (const candidate of NICE_SCALE_METERS) {
    if (candidate <= maxMeters) {
      chosen = candidate;
    } else {
      break;
    }
  }

  const widthPx = Math.max(24, Math.round(chosen / Math.max(0.0001, metersPerPixel)));
  const label = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;

  return {
    meters: chosen,
    label,
    widthPx,
  };
}

const MAX_MERCATOR_LAT = 85.05112878;

export function lngToWorldX(lng: number, zoom: number): number {
  const worldSize = 256 * Math.pow(2, zoom);
  return ((lng + 180) / 360) * worldSize;
}

export function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const sinLat = Math.sin((clamped * Math.PI) / 180);
  const worldSize = 256 * Math.pow(2, zoom);
  return (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
}

/**
 * Computes crisp output dimensions and optimal OSM tile zoom level for high-res
 * print/slide exports while keeping tile fetch count bounded (<= 64 tiles).
 */
export function computeHighResExportPlan(
  mapWidthCss: number,
  mapHeightCss: number,
  baseZoom: number,
  quality: MapExportQuality,
): HighResExportPlan {
  const safeW = Math.max(320, Math.round(mapWidthCss));
  const safeH = Math.max(240, Math.round(mapHeightCss));

  if (quality === 'standard') {
    const renderScale = 2;
    return {
      quality,
      renderScale,
      outputMapWidth: safeW * renderScale,
      outputMapHeight: safeH * renderScale,
      tileZoom: Math.min(19, Math.max(1, Math.round(baseZoom))),
      pixelRatioLabel: '標準画質 (2x)',
    };
  }

  // High quality: target >= 2400px wide (print / slide ready) up to 3400px max
  const desiredScale = Math.max(3, 2400 / safeW);
  const maxAllowedScale = Math.min(6, 3400 / safeW, 3400 / safeH);
  const renderScale = Number(Math.max(2.5, Math.min(desiredScale, maxAllowedScale)).toFixed(2));
  const outputMapWidth = Math.round(safeW * renderScale);
  const outputMapHeight = Math.round(safeH * renderScale);

  // Choose highest OSM tile zoom (+1 or +2) whose tile count fits cleanly <= 64
  const idealZoomBoost = renderScale >= 3.2 ? 2 : 1;
  let tileZoom = Math.min(19, Math.max(1, Math.round(baseZoom) + idealZoomBoost));

  while (tileZoom > Math.round(baseZoom)) {
    const factor = Math.pow(2, tileZoom - baseZoom);
    const cols = Math.ceil((safeW * factor) / 256) + 1;
    const rows = Math.ceil((safeH * factor) / 256) + 1;
    if (cols * rows <= 64) break;
    tileZoom -= 1;
  }

  return {
    quality,
    renderScale,
    outputMapWidth,
    outputMapHeight,
    tileZoom,
    pixelRatioLabel: `高画質 (${outputMapWidth}×${outputMapHeight}px)`,
  };
}

/**
 * Computes the exact set of OpenStreetMap tiles and output canvas draw rects
 * covering the current map viewport at the chosen high-resolution tileZoom.
 */
export function computeTileGridForViewport(params: {
  centerLat: number;
  centerLng: number;
  baseZoom: number;
  mapWidthCss: number;
  mapHeightCss: number;
  tileZoom: number;
  renderScale: number;
}): TileDrawRect[] {
  const { centerLat, centerLng, baseZoom, mapWidthCss, mapHeightCss, tileZoom, renderScale } =
    params;

  const originX = lngToWorldX(centerLng, baseZoom) - mapWidthCss / 2;
  const originY = latToWorldY(centerLat, baseZoom) - mapHeightCss / 2;
  const tileScaleInBase = 256 / Math.pow(2, tileZoom - baseZoom);

  const minTileX = Math.floor(originX / tileScaleInBase);
  const maxTileX = Math.floor((originX + mapWidthCss) / tileScaleInBase);
  const minTileY = Math.floor(originY / tileScaleInBase);
  const maxTileY = Math.floor((originY + mapHeightCss) / tileScaleInBase);

  const maxIndex = Math.pow(2, tileZoom);
  const tiles: TileDrawRect[] = [];

  for (let ty = minTileY; ty <= maxTileY; ty += 1) {
    if (ty < 0 || ty >= maxIndex) continue;
    for (let tx = minTileX; tx <= maxTileX; tx += 1) {
      const wrappedX = ((tx % maxIndex) + maxIndex) % maxIndex;
      const dx = (tx * tileScaleInBase - originX) * renderScale;
      const dy = (ty * tileScaleInBase - originY) * renderScale;
      const dw = tileScaleInBase * renderScale;
      const dh = tileScaleInBase * renderScale;
      tiles.push({
        z: tileZoom,
        x: wrappedX,
        y: ty,
        url: `https://tile.openstreetmap.org/${tileZoom}/${wrappedX}/${ty}.png`,
        dx,
        dy,
        dw,
        dh,
      });
    }
  }

  return tiles;
}
