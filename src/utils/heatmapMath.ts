import { ENVIRONMENT_META, type LitterReport } from '../types/litter';
import { effectiveItemEstimate, haversineDistanceMeters } from './litterAnalytics';

export type HeatmapMetric = 'items' | 'count' | 'risk';

export type HeatmapBandwidthMeters = 80 | 150 | 250;

export const HEATMAP_BANDWIDTH_OPTIONS: Array<{
  meters: HeatmapBandwidthMeters;
  label: string;
  shortLabel: string;
}> = [
  { meters: 80, label: '半径 80m（精密）', shortLabel: '80m' },
  { meters: 150, label: '半径 150m（標準）', shortLabel: '150m' },
  { meters: 250, label: '半径 250m（広域）', shortLabel: '250m' },
];

export const DEFAULT_HEATMAP_BANDWIDTH: HeatmapBandwidthMeters = 150;

export interface HeatPoint {
  lat: number;
  lng: number;
  weight: number;
  observedAtMs?: number;
}

export interface HeatmapRenderOptions {
  bandwidthMeters?: number;
  maxOpacity?: number;
  referencePeakPerHa?: number;
  gamma?: number;
  showContours?: boolean;
}

export interface HeatmapScaleStats {
  peakDensityPerHa: number;
  midDensityPerHa: number;
  pointCount: number;
  unitLabel: string;
  metricLabel: string;
}

const SQ_METERS_PER_HECTARE = 10_000;
const METERS_PER_DEG_LAT = 111_320;
const DEFAULT_GAMMA = 0.62;

export function getHeatmapMetricMeta(metric: HeatmapMetric): {
  label: string;
  unit: string;
} {
  if (metric === 'count') {
    return { label: '登録件数ベース', unit: '件/ha' };
  }
  if (metric === 'risk') {
    return { label: '海洋流出リスク加重', unit: '指数/ha' };
  }
  return { label: '推定個数ベース', unit: '個/ha' };
}

/**
 * Removes repeat-survey double-counting bias at fixed monitoring spots by retaining
 * only the most recent observation within `radiusMeters` (default 25m).
 * Processes reports newest-first so each physical spot reflects its latest condition.
 */
export function deduplicateLatestReportsByLocation(
  reports: LitterReport[],
  radiusMeters = 25,
): LitterReport[] {
  const sorted = [...reports]
    .filter((r) => r.status !== 'archived')
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));

  const kept: LitterReport[] = [];
  for (const candidate of sorted) {
    const isNearNewer = kept.some(
      (existing) =>
        haversineDistanceMeters(
          candidate.latitude,
          candidate.longitude,
          existing.latitude,
          existing.longitude,
        ) <= radiusMeters,
    );
    if (!isNearNewer) {
      kept.push(candidate);
    }
  }
  return kept;
}

/**
 * Converts filtered LitterReports into physically weighted coordinates for KDE analysis.
 * Supports optional latest-only spatial deduplication to prevent fixed-point repeat-survey inflation.
 */
export function computeHeatPoints(
  reports: LitterReport[],
  metric: HeatmapMetric = 'items',
  options?: { latestOnlyPerSpot?: boolean; dedupeRadiusMeters?: number },
): HeatPoint[] {
  const active = options?.latestOnlyPerSpot
    ? deduplicateLatestReportsByLocation(reports, options.dedupeRadiusMeters ?? 25)
    : reports.filter((r) => r.status !== 'archived');

  return active.map((r) => {
    const items = Math.max(1, effectiveItemEstimate(r));
    let weight = items;
    if (metric === 'count') {
      weight = 1;
    } else if (metric === 'risk') {
      const envWeight = ENVIRONMENT_META[r.environment]?.marineRiskWeight ?? 1.0;
      const nearWater =
        Boolean(r.nearDrain) ||
        r.spotType === 'drain' ||
        r.spotType === 'riverbank' ||
        r.environment === 'river' ||
        r.environment === 'waterway';
      const drainFactor = nearWater ? 1.45 : 1.0;
      weight = Number((items * envWeight * drainFactor).toFixed(2));
    }

    return {
      lat: r.latitude,
      lng: r.longitude,
      weight,
      observedAtMs: Date.parse(r.observedAt) || 0,
    };
  });
}

/**
 * Exact Web Mercator ground resolution in meters per CSS pixel at the given latitude and zoom.
 */
export function metersPerPixelAtLat(latDeg: number, zoom: number): number {
  const clampedLat = Math.max(-85, Math.min(85, latDeg));
  return (156543.03392 * Math.cos((clampedLat * Math.PI) / 180)) / Math.pow(2, zoom);
}

/**
 * Standard GIS 2D Quartic (Biweight) Kernel value in density-per-hectare units:
 *   K(r) = (3 / (pi * R^2)) * (1 - (r / R)^2)^2  for r < R, else 0.
 * Its 2D surface integral over the disk of radius R equals exactly 1.0,
 * so multiplying by 10,000 m^2/ha yields physically exact units (items/ha, reports/ha, etc.).
 */
export function quarticKernelPerHa(distanceMeters: number, bandwidthMeters: number): number {
  if (bandwidthMeters <= 0 || distanceMeters >= bandwidthMeters) return 0;
  const u = distanceMeters / bandwidthMeters;
  const oneMinusU2 = 1 - u * u;
  return (
    ((3 / (Math.PI * bandwidthMeters * bandwidthMeters)) * oneMinusU2 * oneMinusU2) *
    SQ_METERS_PER_HECTARE
  );
}

/**
 * Evaluates exact additive Quartic Kernel Density (per hectare) at a single geographic coordinate.
 */
export function evaluateKdeDensityPerHa(
  lat: number,
  lng: number,
  points: HeatPoint[],
  bandwidthMeters: number = DEFAULT_HEATMAP_BANDWIDTH,
): number {
  if (points.length === 0 || bandwidthMeters <= 0) return 0;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.max(0.01, cosLat);
  const bwSq = bandwidthMeters * bandwidthMeters;
  const normCoeff = (3 / (Math.PI * bwSq)) * SQ_METERS_PER_HECTARE;

  let density = 0;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    const dy = (pt.lat - lat) * METERS_PER_DEG_LAT;
    if (Math.abs(dy) >= bandwidthMeters) continue;
    const dx = (pt.lng - lng) * metersPerDegLng;
    const distSq = dx * dx + dy * dy;
    if (distSq >= bwSq) continue;
    const oneMinusU2 = 1 - distSq / bwSq;
    density += pt.weight * normCoeff * oneMinusU2 * oneMinusU2;
  }
  return density;
}

/**
 * Computes the viewport-invariant global reference peak density (per hectare) across
 * all active points so panning or zooming never distorts the color scale.
 */
export function computeGlobalPeakDensityPerHa(
  points: HeatPoint[],
  bandwidthMeters: number = DEFAULT_HEATMAP_BANDWIDTH,
): number {
  if (points.length === 0 || bandwidthMeters <= 0) return 0;
  let peak = 0;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    const d = evaluateKdeDensityPerHa(pt.lat, pt.lng, points, bandwidthMeters);
    if (d > peak) peak = d;
  }
  return peak;
}

/**
 * Computes calibrated quantitative legend scale metadata for the current heatmap state.
 */
export function computeHeatmapScaleStats(
  points: HeatPoint[],
  metric: HeatmapMetric,
  bandwidthMeters: number = DEFAULT_HEATMAP_BANDWIDTH,
  gamma: number = DEFAULT_GAMMA,
): HeatmapScaleStats {
  const { label, unit } = getHeatmapMetricMeta(metric);
  const peak = computeGlobalPeakDensityPerHa(points, bandwidthMeters);
  // Value corresponding to 50% along the gamma-mapped color bar
  const mid = peak > 0 ? peak * Math.pow(0.5, 1 / gamma) : 0;
  return {
    peakDensityPerHa: peak,
    midDensityPerHa: mid,
    pointCount: points.length,
    unitLabel: unit,
    metricLabel: label,
  };
}

/**
 * Formats physical density values cleanly for Japanese legends and cursor readouts.
 */
export function formatDensityValue(valuePerHa: number): string {
  if (!Number.isFinite(valuePerHa) || valuePerHa <= 0) return '0';
  if (valuePerHa >= 100) return Math.round(valuePerHa).toLocaleString();
  if (valuePerHa >= 10) return valuePerHa.toFixed(1);
  return valuePerHa.toFixed(2);
}

/**
 * Maps a raw physical KDE density (per ha) against the global reference peak using
 * a calibrated perceptual power transfer curve [0, 1].
 */
export function normalizeHeatIntensity(
  densityPerHa: number,
  referencePeakPerHa: number,
  gamma: number = DEFAULT_GAMMA,
): number {
  if (densityPerHa <= 0 || referencePeakPerHa <= 0) return 0;
  const linear = Math.min(1, densityPerHa / referencePeakPerHa);
  return Math.min(1, Math.max(0, Math.pow(linear, gamma)));
}

const HEAT_STOPS: Array<{ stop: number; rgb: [number, number, number] }> = [
  { stop: 0.0, rgb: [14, 165, 233] }, // Sky Blue (very light)
  { stop: 0.22, rgb: [13, 148, 136] }, // Teal
  { stop: 0.45, rgb: [16, 185, 129] }, // Emerald
  { stop: 0.68, rgb: [250, 204, 21] }, // Amber-Yellow
  { stop: 0.85, rgb: [249, 115, 22] }, // Vivid Orange
  { stop: 1.0, rgb: [220, 38, 38] }, // Crimson Peak
];

/**
 * CSS linear-gradient string matching `buildHeatGradientPalette` stops for UI legends.
 */
export const HEATMAP_LEGEND_CSS_GRADIENT =
  'linear-gradient(90deg, rgba(14,165,233,0.38) 0%, #0D9488 22%, #10B981 45%, #FACC15 68%, #F97316 85%, #DC2626 100%)';

/**
 * Generates a 256-step RGBA lookup table (length 1024) for mapping normalized KDE intensity [0..255]
 * to a perceptually ordered thermal color ramp.
 */
export function buildHeatGradientPalette(maxOpacity = 0.82): Uint8ClampedArray {
  const palette = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i += 1) {
    const t = i / 255;
    let lower = HEAT_STOPS[0];
    let upper = HEAT_STOPS[HEAT_STOPS.length - 1];
    for (let s = 0; s < HEAT_STOPS.length - 1; s += 1) {
      if (t >= HEAT_STOPS[s].stop && t <= HEAT_STOPS[s + 1].stop) {
        lower = HEAT_STOPS[s];
        upper = HEAT_STOPS[s + 1];
        break;
      }
    }
    const span = Math.max(0.0001, upper.stop - lower.stop);
    const localT = Math.min(1, Math.max(0, (t - lower.stop) / span));
    const r = Math.round(lower.rgb[0] + (upper.rgb[0] - lower.rgb[0]) * localT);
    const g = Math.round(lower.rgb[1] + (upper.rgb[1] - lower.rgb[1]) * localT);
    const b = Math.round(lower.rgb[2] + (upper.rgb[2] - lower.rgb[2]) * localT);

    // Smooth opacity ramp: strictly transparent below visual noise floor, rich and legible across hotspots
    const alpha =
      i < 6
        ? 0
        : Math.round(Math.min(1, 0.14 + Math.pow(t, 0.72) * 0.86) * maxOpacity * 255);

    const idx = i * 4;
    palette[idx] = r;
    palette[idx + 1] = g;
    palette[idx + 2] = b;
    palette[idx + 3] = alpha;
  }
  return palette;
}

export interface ProjectedHeatPoint {
  x: number;
  y: number;
  weight: number;
}

export interface KdeRasterResult {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  densityGrid: Float32Array;
  maxGridDensityPerHa: number;
}

/**
 * Pure Float32 additive Quartic Kernel Density Estimation rasterizer.
 * Eliminates 8-bit Canvas alpha saturation bias (`1 - (1 - a)^n`) by accumulating
 * true floating-point physical densities (per hectare) before perceptual color mapping
 * and optional crisp iso-density contour emphasis.
 */
export function rasterizeKdeField(params: {
  width: number;
  height: number;
  projectedPoints: ProjectedHeatPoint[];
  bandwidthMeters: number;
  radiusPx: number;
  referencePeakPerHa: number;
  maxOpacity?: number;
  gamma?: number;
  showContours?: boolean;
}): KdeRasterResult {
  const {
    width,
    height,
    projectedPoints,
    bandwidthMeters,
    radiusPx,
    referencePeakPerHa,
    maxOpacity = 0.82,
    gamma = DEFAULT_GAMMA,
    showContours = true,
  } = params;

  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const densityGrid = new Float32Array(w * h);
  const rgba = new Uint8ClampedArray(w * h * 4);

  if (projectedPoints.length === 0 || referencePeakPerHa <= 0 || radiusPx <= 0 || bandwidthMeters <= 0) {
    return { width: w, height: h, rgba, densityGrid, maxGridDensityPerHa: 0 };
  }

  const rPx = Math.max(2, radiusPx);
  const rInt = Math.ceil(rPx);
  const invR2 = 1 / (rPx * rPx);
  const normCoeff = (3 / (Math.PI * bandwidthMeters * bandwidthMeters)) * SQ_METERS_PER_HECTARE;

  // Pass 1: Exact Float32 additive accumulation of Quartic kernels
  for (let p = 0; p < projectedPoints.length; p += 1) {
    const pt = projectedPoints[p];
    if (pt.weight <= 0) continue;

    const minX = Math.max(0, Math.floor(pt.x - rInt));
    const maxX = Math.min(w - 1, Math.ceil(pt.x + rInt));
    const minY = Math.max(0, Math.floor(pt.y - rInt));
    const maxY = Math.min(h - 1, Math.ceil(pt.y + rInt));
    if (minX > maxX || minY > maxY) continue;

    const weightedCoeff = pt.weight * normCoeff;

    for (let gy = minY; gy <= maxY; gy += 1) {
      const dy = gy - pt.y;
      const dy2 = dy * dy;
      const rowOffset = gy * w;
      for (let gx = minX; gx <= maxX; gx += 1) {
        const dx = gx - pt.x;
        const u2 = (dx * dx + dy2) * invR2;
        if (u2 >= 1) continue;
        const oneMinusU2 = 1 - u2;
        densityGrid[rowOffset + gx] += weightedCoeff * oneMinusU2 * oneMinusU2;
      }
    }
  }

  // Pass 2: Normalize via viewport-invariant referencePeakPerHa + map to perceptual thermal RGBA
  const palette = buildHeatGradientPalette(maxOpacity);
  const invPeak = 1 / referencePeakPerHa;
  let maxGridDensityPerHa = 0;

  // Normalized levels for subtle iso-density contour lines (40%, 70%, 90%)
  const contourLevels = [0.42, 0.72, 0.9];

  for (let gy = 0; gy < h; gy += 1) {
    const rowOffset = gy * w;
    for (let gx = 0; gx < w; gx += 1) {
      const idx = rowOffset + gx;
      const d = densityGrid[idx];
      if (d <= 0) continue;
      if (d > maxGridDensityPerHa) maxGridDensityPerHa = d;

      const linear = d * invPeak;
      const norm = linear >= 1 ? 1 : Math.pow(linear, gamma);
      const palIdx = Math.min(255, Math.max(0, Math.round(norm * 255))) * 4;

      let r = palette[palIdx];
      let g = palette[palIdx + 1];
      let b = palette[palIdx + 2];
      let a = palette[palIdx + 3];

      // Subtle topographic iso-density contour edge where normalized intensity crosses thresholds
      if (showContours && a > 0 && gx + 1 < w && gy + 1 < h) {
        const dRight = densityGrid[idx + 1];
        const dDown = densityGrid[idx + w];
        const nRight = dRight > 0 ? (dRight * invPeak >= 1 ? 1 : Math.pow(dRight * invPeak, gamma)) : 0;
        const nDown = dDown > 0 ? (dDown * invPeak >= 1 ? 1 : Math.pow(dDown * invPeak, gamma)) : 0;

        for (let c = 0; c < contourLevels.length; c += 1) {
          const level = contourLevels[c];
          const crossesRight = (norm < level && nRight >= level) || (norm >= level && nRight < level);
          const crossesDown = (norm < level && nDown >= level) || (norm >= level && nDown < level);
          if (crossesRight || crossesDown) {
            // Subtle crisp dark-ink contour tint for readability against light map tiles
            r = Math.round(r * 0.78);
            g = Math.round(g * 0.78);
            b = Math.round(b * 0.78);
            a = Math.min(255, Math.round(a * 1.15));
            break;
          }
        }
      }

      const outIdx = idx * 4;
      rgba[outIdx] = r;
      rgba[outIdx + 1] = g;
      rgba[outIdx + 2] = b;
      rgba[outIdx + 3] = a;
    }
  }

  return { width: w, height: h, rgba, densityGrid, maxGridDensityPerHa };
}
