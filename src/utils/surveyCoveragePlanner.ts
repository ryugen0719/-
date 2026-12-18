import {
  QUANTITY_META,
  type CleanReasonTagId,
  type LitterCategory,
  type LitterReport,
  type MicroSpotType,
} from '../types/litter.ts';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export type SurveyBoundary =
  | {
      mode: 'radius';
      center: LatLngPoint;
      radiusMeters: number;
    }
  | {
      mode: 'polygon';
      polygon: LatLngPoint[];
    };

export type SegmentSkipReason = 'construction' | 'private' | 'unsafe' | 'other';

export const SKIP_REASON_LABELS: Record<SegmentSkipReason, string> = {
  construction: '工事中・通行止め',
  private: '私道・立入禁止',
  unsafe: '危険・歩道なし',
  other: 'その他の理由',
};

export type SegmentLifecycleStatus = 'unvisited' | 'visited' | 'skipped';

export interface RoadSegment {
  id: string;
  name: string;
  highway: string;
  points: LatLngPoint[];
  lengthMeters: number;
  midpoint: LatLngPoint;
  orderIndex: number;
  bearingLabel: string;
  visited: boolean;
  visitedAt?: string;
  skipped?: boolean;
  skipReason?: SegmentSkipReason;
  skippedAt?: string;
  cleanNote?: string;
  cleanReasonTag?: CleanReasonTagId;
}

export interface SurveyCoveragePlan {
  id: string;
  areaGroupId?: string;
  roundNumber?: number;
  name: string;
  boundary: SurveyBoundary;
  source: 'osm_roads' | 'grid_fallback';
  sourceNote?: string;
  segments: RoadSegment[];
  totalLengthMeters: number;
  estimatedWalkMinutes: number;
  createdAt: string;
}

export type SegmentBiasStatus = 'unvisited' | 'skipped' | 'clean' | 'moderate' | 'hotspot';

export interface SegmentBiasStat {
  segmentId: string;
  name: string;
  orderIndex: number;
  lengthMeters: number;
  visited: boolean;
  skipped: boolean;
  skipReason?: SegmentSkipReason;
  cleanNote?: string;
  cleanReasonTag?: CleanReasonTagId;
  reportCount: number;
  cleanupLoad: number;
  densityPer100m: number;
  status: SegmentBiasStatus;
  dominantCategory?: LitterCategory;
  dominantSpotType?: MicroSpotType;
  midpoint: LatLngPoint;
}

export interface DistributionBiasSummary {
  totalSegments: number;
  activeSegments: number;
  visitedSegments: number;
  skippedSegments: number;
  unvisitedSegments: number;
  coveragePct: number;
  cleanRatePct: number;
  totalLengthMeters: number;
  activeLengthMeters: number;
  visitedLengthMeters: number;
  skippedLengthMeters: number;
  cleanSegmentCount: number;
  litteredSegmentCount: number;
  hotspotSegmentCount: number;
  totalMatchedReports: number;
  reportsPer100m: number;
  paretoTop20SharePct: number | null;
  biasHeadline: string;
  segmentStats: SegmentBiasStat[];
  topHotspots: SegmentBiasStat[];
  cleanHighlights: SegmentBiasStat[];
  nextUnvisited: RoadSegment | null;
}

export interface GpsTrailPoint {
  lat: number;
  lng: number;
  timestamp: number;
  accuracy?: number;
}

export interface GpsTrailTrackerState {
  points: GpsTrailPoint[];
  walkedMeters: number;
  startedAtMs: number | null;
  checkpointHits: Record<string, number[]>;
}

export function createInitialGpsTrailState(): GpsTrailTrackerState {
  return {
    points: [],
    walkedMeters: 0,
    startedAtMs: null,
    checkpointHits: {},
  };
}

export function getSegmentLifecycleStatus(
  seg: Pick<RoadSegment, 'visited' | 'skipped'>,
): SegmentLifecycleStatus {
  if (seg.skipped) return 'skipped';
  if (seg.visited) return 'visited';
  return 'unvisited';
}

const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(a.lat * DEG_TO_RAD) * Math.cos(b.lat * DEG_TO_RAD) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function polylineLengthMeters(points: readonly LatLngPoint[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    sum += haversineMeters(points[i - 1], points[i]);
  }
  return sum;
}

export function computeMidpoint(points: readonly LatLngPoint[]): LatLngPoint {
  if (points.length === 0) return { lat: 0, lng: 0 };
  if (points.length === 1) return points[0];
  const total = polylineLengthMeters(points);
  if (total <= 0) return points[0];
  const target = total / 2;
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const segLen = haversineMeters(points[i - 1], points[i]);
    if (acc + segLen >= target && segLen > 0) {
      const t = (target - acc) / segLen;
      return {
        lat: points[i - 1].lat + (points[i].lat - points[i - 1].lat) * t,
        lng: points[i - 1].lng + (points[i].lng - points[i - 1].lng) * t,
      };
    }
    acc += segLen;
  }
  return points[Math.floor(points.length / 2)];
}

export function computeBearingLabel(from: LatLngPoint, to: LatLngPoint): string {
  const lat1 = from.lat * DEG_TO_RAD;
  const lat2 = to.lat * DEG_TO_RAD;
  const dLng = (to.lng - from.lng) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const labels = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
  return labels[Math.round(deg / 45) % 8];
}

export function isPointInPolygon(point: LatLngPoint, polygon: readonly LatLngPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng;
    const yi = polygon[i].lat;
    const xj = polygon[j].lng;
    const yj = polygon[j].lat;
    const intersects =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function isPointInBoundary(point: LatLngPoint, boundary: SurveyBoundary): boolean {
  if (boundary.mode === 'radius') {
    return haversineMeters(point, boundary.center) <= boundary.radiusMeters;
  }
  return isPointInPolygon(point, boundary.polygon);
}

export function getBoundaryCenterAndBounds(boundary: SurveyBoundary): {
  center: LatLngPoint;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
} {
  if (boundary.mode === 'radius') {
    const dLat = boundary.radiusMeters / 111320;
    const dLng =
      boundary.radiusMeters / (111320 * Math.max(0.2, Math.cos(boundary.center.lat * DEG_TO_RAD)));
    return {
      center: boundary.center,
      minLat: boundary.center.lat - dLat,
      maxLat: boundary.center.lat + dLat,
      minLng: boundary.center.lng - dLng,
      maxLng: boundary.center.lng + dLng,
    };
  }
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let sumLat = 0;
  let sumLng = 0;
  for (const p of boundary.polygon) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
    sumLat += p.lat;
    sumLng += p.lng;
  }
  const n = Math.max(1, boundary.polygon.length);
  return {
    center: { lat: sumLat / n, lng: sumLng / n },
    minLat,
    maxLat,
    minLng,
    maxLng,
  };
}

/**
 * Computes shortest distance (meters) from a point to a polyline using local tangent-plane projection.
 */
export function pointToPolylineDistanceMeters(
  point: LatLngPoint,
  polyline: readonly LatLngPoint[],
): number {
  if (polyline.length === 0) return Infinity;
  if (polyline.length === 1) return haversineMeters(point, polyline[0]);

  const cosLat = Math.cos(point.lat * DEG_TO_RAD);
  const toXY = (p: LatLngPoint) => ({
    x: (p.lng - point.lng) * 111320 * cosLat,
    y: (p.lat - point.lat) * 111320,
  });

  let bestSq = Infinity;
  for (let i = 1; i < polyline.length; i++) {
    const a = toXY(polyline[i - 1]);
    const b = toXY(polyline[i]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, (-a.x * dx - a.y * dy) / lenSq));
    }
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    const distSq = px * px + py * py;
    if (distSq < bestSq) bestSq = distSq;
  }
  return Math.sqrt(bestSq);
}

const HIGHWAY_FALLBACK_LABELS: Record<string, string> = {
  footway: '歩道・歩行路',
  pedestrian: '歩行者専用道路',
  path: '公園・河川敷の小道',
  cycleway: '自転車・歩行者道',
  living_street: '生活道路',
  residential: '住宅街の道路',
  unclassified: '地区道路',
  tertiary: '地域幹線道路',
  secondary: '主要通り',
  primary: '幹線通り',
  service: '施設沿いの通路',
};

export function labelForHighway(highway: string, name?: string): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;
  return HIGHWAY_FALLBACK_LABELS[highway] ?? '調査対象道路';
}

export function splitPolylineIntoSegments(
  wayId: string,
  name: string,
  highway: string,
  coords: readonly LatLngPoint[],
  boundary: SurveyBoundary,
  maxSegmentMeters = 70,
): Omit<RoadSegment, 'orderIndex' | 'bearingLabel'>[] {
  if (coords.length < 2) return [];

  const clippedChains: LatLngPoint[][] = [];
  let current: LatLngPoint[] = [];

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
    const inside =
      isPointInBoundary(a, boundary) ||
      isPointInBoundary(b, boundary) ||
      isPointInBoundary(mid, boundary);
    if (inside) {
      if (current.length === 0) current.push(a);
      current.push(b);
    } else if (current.length >= 2) {
      clippedChains.push(current);
      current = [];
    } else {
      current = [];
    }
  }
  if (current.length >= 2) clippedChains.push(current);

  const output: Omit<RoadSegment, 'orderIndex' | 'bearingLabel'>[] = [];
  let subIdx = 0;

  for (const chain of clippedChains) {
    let segPoints: LatLngPoint[] = [chain[0]];
    let segLen = 0;

    for (let i = 1; i < chain.length; i++) {
      let prev = chain[i - 1];
      const next = chain[i];
      let edgeLen = haversineMeters(prev, next);

      while (segLen + edgeLen > maxSegmentMeters && edgeLen > 1) {
        const remain = Math.max(15, maxSegmentMeters - segLen);
        const ratio = Math.min(1, remain / edgeLen);
        const splitPt: LatLngPoint = {
          lat: prev.lat + (next.lat - prev.lat) * ratio,
          lng: prev.lng + (next.lng - prev.lng) * ratio,
        };
        segPoints.push(splitPt);
        const finalLen = polylineLengthMeters(segPoints);
        if (finalLen >= 10) {
          output.push({
            id: `seg-${wayId}-${subIdx++}`,
            name,
            highway,
            points: segPoints,
            lengthMeters: Math.round(finalLen),
            midpoint: computeMidpoint(segPoints),
            visited: false,
          });
        }
        prev = splitPt;
        segPoints = [splitPt];
        segLen = 0;
        edgeLen = haversineMeters(prev, next);
      }

      segPoints.push(next);
      segLen += edgeLen;
    }

    const tailLen = polylineLengthMeters(segPoints);
    if (tailLen >= 10) {
      output.push({
        id: `seg-${wayId}-${subIdx++}`,
        name,
        highway,
        points: segPoints,
        lengthMeters: Math.round(tailLen),
        midpoint: computeMidpoint(segPoints),
        visited: false,
      });
    } else if (output.length > 0 && segPoints.length >= 2) {
      const last = output[output.length - 1];
      last.points = [...last.points, ...segPoints.slice(1)];
      last.lengthMeters = Math.round(polylineLengthMeters(last.points));
      last.midpoint = computeMidpoint(last.points);
    }
  }

  return output;
}

/**
 * Orders road segments into a continuous complete-coverage walking tour.
 * Strongly prioritizes connected intersection chains (<= 18m gap) and same-street continuation
 * before jumping to nearby streets, minimizing backtracking and awkward cross-block jumps.
 */
export function orderSegmentsForCompleteCoverage(
  rawSegments: readonly Omit<RoadSegment, 'orderIndex' | 'bearingLabel'>[],
  startPoint?: LatLngPoint,
): RoadSegment[] {
  if (rawSegments.length === 0) return [];

  // Deduplicate virtually identical overlapping road segments (within ~5m endpoints)
  const deduped: Omit<RoadSegment, 'orderIndex' | 'bearingLabel'>[] = [];
  const seenKeys = new Set<string>();
  for (const seg of rawSegments) {
    const first = seg.points[0];
    const last = seg.points[seg.points.length - 1];
    const aKey = `${Math.round(first.lat * 10000)},${Math.round(first.lng * 10000)}`;
    const bKey = `${Math.round(last.lat * 10000)},${Math.round(last.lng * 10000)}`;
    const key = aKey < bKey ? `${aKey}|${bKey}` : `${bKey}|${aKey}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    deduped.push(seg);
  }

  const remaining = deduped.map((s) => ({ ...s, points: [...s.points] }));
  const ordered: RoadSegment[] = [];

  let currentPos: LatLngPoint;
  if (startPoint) {
    currentPos = startPoint;
  } else {
    let bestStart = remaining[0].points[0];
    for (const seg of remaining) {
      const p = seg.points[0];
      if (p.lat > bestStart.lat || (p.lat === bestStart.lat && p.lng < bestStart.lng)) {
        bestStart = p;
      }
    }
    currentPos = bestStart;
  }

  let prevStreetName: string | null = null;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = Infinity;
    let shouldReverse = false;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const pts = cand.points;
      const dStart = haversineMeters(currentPos, pts[0]);
      const dEnd = haversineMeters(currentPos, pts[pts.length - 1]);

      const scoreFor = (dist: number) => {
        let score = dist;
        // Prefer directly connected intersection segments over jumping across blocks
        if (dist <= 18) score -= 35;
        // Prefer staying on the same named road when connected
        if (dist <= 22 && prevStreetName && cand.name === prevStreetName) {
          score -= 10;
        }
        return score;
      };

      const startScore = scoreFor(dStart);
      if (startScore < bestScore) {
        bestScore = startScore;
        bestIdx = i;
        shouldReverse = false;
      }
      const endScore = scoreFor(dEnd);
      if (endScore < bestScore) {
        bestScore = endScore;
        bestIdx = i;
        shouldReverse = true;
      }
    }

    const picked = remaining.splice(bestIdx, 1)[0];
    const finalPoints = shouldReverse ? [...picked.points].reverse() : picked.points;
    const bearingLabel = computeBearingLabel(finalPoints[0], finalPoints[finalPoints.length - 1]);

    ordered.push({
      ...picked,
      points: finalPoints,
      midpoint: computeMidpoint(finalPoints),
      orderIndex: ordered.length + 1,
      bearingLabel,
    });

    currentPos = finalPoints[finalPoints.length - 1];
    prevStreetName = picked.name;
  }

  return ordered;
}

/**
 * Re-orders only the remaining unvisited (and non-skipped) segments starting from the investigator's
 * current GPS position or chosen start point while keeping already completed/skipped segments intact.
 */
export function reorderRemainingSegmentsFromPoint(
  plan: SurveyCoveragePlan,
  startPoint: LatLngPoint,
): SurveyCoveragePlan {
  const doneOrSkipped = plan.segments.filter((s) => s.visited || s.skipped);
  const todo = plan.segments.filter((s) => !s.visited && !s.skipped);
  if (todo.length <= 1) return plan;

  const reorderedTodo = orderSegmentsForCompleteCoverage(
    todo.map(({ orderIndex: _o, bearingLabel: _b, ...rest }) => rest),
    startPoint,
  );

  // Place completed/skipped segments first in their existing order, followed by newly optimized remaining path
  const merged: RoadSegment[] = [
    ...doneOrSkipped.map((s, idx) => ({ ...s, orderIndex: idx + 1 })),
    ...reorderedTodo.map((s, idx) => ({ ...s, orderIndex: doneOrSkipped.length + idx + 1 })),
  ];

  return {
    ...plan,
    segments: merged,
  };
}

export function buildOverpassRoadQuery(boundary: SurveyBoundary): string {
  const highwayFilter =
    '["highway"~"^(residential|unclassified|tertiary|secondary|primary|living_street|pedestrian|footway|path|cycleway|service)$"]["access"!="private"]["foot"!="no"]';

  if (boundary.mode === 'radius') {
    const r = Math.round(Math.max(80, Math.min(600, boundary.radiusMeters)));
    const { lat, lng } = boundary.center;
    return `[out:json][timeout:6];(way${highwayFilter}(around:${r},${lat.toFixed(6)},${lng.toFixed(6)}););out body;>;out skel qt;`;
  }

  const polyStr = boundary.polygon
    .map((p) => `${p.lat.toFixed(6)} ${p.lng.toFixed(6)}`)
    .join(' ');
  return `[out:json][timeout:6];(way${highwayFilter}(poly:"${polyStr}"););out body;>;out skel qt;`;
}

export interface OverpassResponseLike {
  elements?: Array<{
    type: 'node' | 'way' | string;
    id: number;
    lat?: number;
    lon?: number;
    nodes?: number[];
    tags?: Record<string, string>;
  }>;
}

export function buildFallbackGridSegments(
  boundary: SurveyBoundary,
  spacingMeters = 55,
): RoadSegment[] {
  const { minLat, maxLat, minLng, maxLng, center } = getBoundaryCenterAndBounds(boundary);
  const dLat = spacingMeters / 111320;
  const dLngStep = 18 / (111320 * Math.max(0.2, Math.cos(center.lat * DEG_TO_RAD)));

  const raw: Omit<RoadSegment, 'orderIndex' | 'bearingLabel'>[] = [];
  let row = 0;

  for (let lat = minLat + dLat * 0.4; lat <= maxLat - dLat * 0.2; lat += dLat) {
    const insidePts: LatLngPoint[] = [];
    for (let lng = minLng; lng <= maxLng; lng += dLngStep) {
      const pt = { lat, lng };
      if (isPointInBoundary(pt, boundary)) {
        insidePts.push(pt);
      }
    }
    if (insidePts.length >= 2) {
      const orderedRow = row % 2 === 0 ? insidePts : [...insidePts].reverse();
      const segs = splitPolylineIntoSegments(
        `grid-${row}`,
        `エリア横断ライン ${row + 1}`,
        'footway',
        orderedRow,
        boundary,
        65,
      );
      raw.push(...segs);
      row += 1;
    }
    if (row >= 12) break;
  }

  return orderSegmentsForCompleteCoverage(raw);
}

export function buildCoveragePlanFromOverpass(params: {
  overpass: OverpassResponseLike;
  boundary: SurveyBoundary;
  name?: string;
  startPoint?: LatLngPoint;
  areaGroupId?: string;
  roundNumber?: number;
}): SurveyCoveragePlan {
  const elements = params.overpass.elements ?? [];
  const nodeMap = new Map<number, LatLngPoint>();
  for (const el of elements) {
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodeMap.set(el.id, { lat: el.lat, lng: el.lon });
    }
  }

  const WALKABLE_HIGHWAYS = new Set([
    'residential',
    'unclassified',
    'tertiary',
    'secondary',
    'primary',
    'living_street',
    'pedestrian',
    'footway',
    'path',
    'cycleway',
    'service',
  ]);

  const rawSegments: Omit<RoadSegment, 'orderIndex' | 'bearingLabel'>[] = [];
  for (const el of elements) {
    if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
    const highway = el.tags?.highway;
    if (!highway || !WALKABLE_HIGHWAYS.has(highway)) continue;
    if (el.tags?.access === 'private' || el.tags?.foot === 'no') continue;
    const coords: LatLngPoint[] = [];
    for (const nodeId of el.nodes) {
      const pt = nodeMap.get(nodeId);
      if (pt) coords.push(pt);
    }
    if (coords.length < 2) continue;
    const label = labelForHighway(highway, el.tags?.name);
    rawSegments.push(
      ...splitPolylineIntoSegments(String(el.id), label, highway, coords, params.boundary, 70),
    );
  }

  let segments = orderSegmentsForCompleteCoverage(rawSegments, params.startPoint);
  let source: SurveyCoveragePlan['source'] = 'osm_roads';
  let sourceNote: string | undefined;

  if (segments.length === 0) {
    segments = buildFallbackGridSegments(params.boundary);
    source = 'grid_fallback';
    sourceNote = '範囲内に歩道・道路データが見つからなかったため、エリア網羅ラインを自動生成しました。';
  }

  if (segments.length > 85) {
    segments = segments.slice(0, 85).map((s, idx) => ({ ...s, orderIndex: idx + 1 }));
  }

  const totalLengthMeters = segments.reduce((sum, s) => sum + s.lengthMeters, 0);
  const estimatedWalkMinutes = Math.max(3, Math.round(totalLengthMeters / 50));
  const planId = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  return {
    id: planId,
    areaGroupId: params.areaGroupId ?? `area-grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    roundNumber: params.roundNumber ?? 1,
    name:
      params.name?.trim() ||
      (params.boundary.mode === 'radius'
        ? `半径${Math.round(params.boundary.radiusMeters)}m 塗り絵調査`
        : '指定範囲の塗り絵調査'),
    boundary: params.boundary,
    source,
    sourceNote,
    segments,
    totalLengthMeters,
    estimatedWalkMinutes,
    createdAt: new Date().toISOString(),
  };
}

export function validateSurveyBoundaryInput(
  body: unknown,
): { ok: true; boundary: SurveyBoundary; name?: string; startPoint?: LatLngPoint } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: '調査範囲のデータが指定されていません。' };
  }
  const rec = body as Record<string, unknown>;
  const b = rec.boundary as Record<string, unknown> | undefined;
  if (!b || typeof b !== 'object') {
    return { ok: false, error: '調査範囲（boundary）が不正です。' };
  }

  const isLatLng = (v: unknown): v is LatLngPoint => {
    if (!v || typeof v !== 'object') return false;
    const o = v as Record<string, unknown>;
    return (
      typeof o.lat === 'number' &&
      typeof o.lng === 'number' &&
      Number.isFinite(o.lat) &&
      Number.isFinite(o.lng) &&
      o.lat >= -90 &&
      o.lat <= 90 &&
      o.lng >= -180 &&
      o.lng <= 180
    );
  };

  const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 80) : undefined;
  const startPoint = isLatLng(rec.startPoint) ? rec.startPoint : undefined;

  if (b.mode === 'radius') {
    if (!isLatLng(b.center)) {
      return { ok: false, error: '中心座標が正しくありません。' };
    }
    const radiusMeters = Number(b.radiusMeters);
    if (!Number.isFinite(radiusMeters) || radiusMeters < 80 || radiusMeters > 600) {
      return { ok: false, error: '半径は80m〜600mの範囲で指定してください。' };
    }
    return {
      ok: true,
      boundary: { mode: 'radius', center: b.center, radiusMeters },
      name,
      startPoint,
    };
  }

  if (b.mode === 'polygon') {
    if (!Array.isArray(b.polygon) || b.polygon.length < 3 || b.polygon.length > 24) {
      return { ok: false, error: '多角形範囲は3〜24個の頂点で指定してください。' };
    }
    const polygon: LatLngPoint[] = [];
    for (const pt of b.polygon) {
      if (!isLatLng(pt)) {
        return { ok: false, error: '多角形の頂点座標が不正です。' };
      }
      polygon.push(pt);
    }
    const bounds = getBoundaryCenterAndBounds({ mode: 'polygon', polygon });
    const diagMeters = haversineMeters(
      { lat: bounds.minLat, lng: bounds.minLng },
      { lat: bounds.maxLat, lng: bounds.maxLng },
    );
    if (diagMeters < 40) {
      return { ok: false, error: '調査範囲が狭すぎます。もう少し広く囲んでください。' };
    }
    if (diagMeters > 1800) {
      return {
        ok: false,
        error: '1回の調査範囲は対角1.8km以内に収めてください（分割すると抜け漏れなく調査できます）。',
      };
    }
    return {
      ok: true,
      boundary: { mode: 'polygon', polygon },
      name,
      startPoint,
    };
  }

  return { ok: false, error: '未対応の範囲指定形式です。' };
}

export function markSegmentsVisitedNearPoint(
  plan: SurveyCoveragePlan,
  gpsPoint: LatLngPoint,
  thresholdMeters = 22,
  nowIso = new Date().toISOString(),
): { plan: SurveyCoveragePlan; newlyVisitedCount: number } {
  let newlyVisitedCount = 0;
  const nextSegments = plan.segments.map((seg) => {
    if (seg.visited || seg.skipped) return seg;
    const dist = pointToPolylineDistanceMeters(gpsPoint, seg.points);
    if (dist <= thresholdMeters) {
      newlyVisitedCount += 1;
      return { ...seg, visited: true, visitedAt: nowIso };
    }
    return seg;
  });

  if (newlyVisitedCount === 0) {
    return { plan, newlyVisitedCount: 0 };
  }
  return {
    plan: { ...plan, segments: nextSegments },
    newlyVisitedCount,
  };
}

/**
 * High-accuracy GPS trail & checkpoint tracker.
 * Prevents single-point intersection false positives by requiring the investigator to pass
 * at least 2 distinct checkpoints (start/mid/end) along a road segment (>= 32m)
 * or approach midpoint directly on short segments (< 32m).
 */
export function appendGpsTrailPoint(
  tracker: GpsTrailTrackerState,
  plan: SurveyCoveragePlan,
  sample: GpsTrailPoint,
  options?: {
    checkpointRadiusMeters?: number;
    maxAccuracyMeters?: number;
    nowIso?: string;
  },
): {
  tracker: GpsTrailTrackerState;
  plan: SurveyCoveragePlan;
  newlyVisitedIds: string[];
  acceptedPoint: boolean;
} {
  const maxAccuracy = options?.maxAccuracyMeters ?? 55;
  const checkpointRadius = options?.checkpointRadiusMeters ?? 20;
  const nowIso = options?.nowIso ?? new Date(sample.timestamp).toISOString();

  if (typeof sample.accuracy === 'number' && sample.accuracy > maxAccuracy) {
    return { tracker, plan, newlyVisitedIds: [], acceptedPoint: false };
  }

  const prev = tracker.points[tracker.points.length - 1];
  let stepMeters = 0;
  let shouldAppendPoint = true;

  if (prev) {
    stepMeters = haversineMeters(prev, sample);
    const dtSec = Math.max(0.5, (sample.timestamp - prev.timestamp) / 1000);
    // Reject GPS teleport spikes (> 25 m/s = 90 km/h while walking)
    if (stepMeters > 60 && stepMeters / dtSec > 25) {
      return { tracker, plan, newlyVisitedIds: [], acceptedPoint: false };
    }
    if (stepMeters < 4) {
      shouldAppendPoint = false;
    }
  }

  const nextPoints = shouldAppendPoint
    ? [...tracker.points, sample].slice(-600)
    : tracker.points;
  const nextWalkedMeters = shouldAppendPoint
    ? tracker.walkedMeters + (prev ? stepMeters : 0)
    : tracker.walkedMeters;

  const nextHits: Record<string, number[]> = { ...tracker.checkpointHits };
  const newlyVisitedIds: string[] = [];

  const nextSegments = plan.segments.map((seg) => {
    if (seg.visited || seg.skipped || seg.points.length === 0) return seg;

    const checkpoints: LatLngPoint[] = [
      seg.points[0],
      seg.midpoint,
      seg.points[seg.points.length - 1],
    ];

    const existing = new Set<number>(nextHits[seg.id] ?? []);
    let hitChanged = false;

    for (let cpIdx = 0; cpIdx < checkpoints.length; cpIdx++) {
      const dist = haversineMeters(sample, checkpoints[cpIdx]);
      if (dist <= checkpointRadius) {
        if (!existing.has(cpIdx)) {
          existing.add(cpIdx);
          hitChanged = true;
        }
      }
    }

    if (hitChanged) {
      nextHits[seg.id] = Array.from(existing).sort((a, b) => a - b);
    }

    // Completion condition:
    // - Segment >= 35m: at least 2 distinct checkpoints passed (e.g. start+mid or mid+end)
    // - Short segment < 35m: midpoint passed directly within 18m radius, or >= 2 checkpoints
    const hitMidTight = haversineMeters(sample, seg.midpoint) <= 18;
    const completed =
      existing.size >= 2 || (seg.lengthMeters < 35 && hitMidTight);

    if (completed) {
      newlyVisitedIds.push(seg.id);
      return { ...seg, visited: true, visitedAt: nowIso };
    }
    return seg;
  });

  const nextTracker: GpsTrailTrackerState = {
    points: nextPoints,
    walkedMeters: Math.round(nextWalkedMeters),
    startedAtMs: tracker.startedAtMs ?? sample.timestamp,
    checkpointHits: nextHits,
  };

  const nextPlan =
    newlyVisitedIds.length > 0 ? { ...plan, segments: nextSegments } : plan;

  return {
    tracker: nextTracker,
    plan: nextPlan,
    newlyVisitedIds,
    acceptedPoint: true,
  };
}

/**
 * Finds the nearest road segment in a plan to a given point (used to auto-link quick logs to streets).
 */
export function findClosestSegmentForPoint(
  plan: SurveyCoveragePlan,
  point: LatLngPoint,
  maxRadiusMeters = 35,
): RoadSegment | null {
  let best: RoadSegment | null = null;
  let bestDist = maxRadiusMeters;
  for (const seg of plan.segments) {
    if (seg.skipped) continue;
    const d = pointToPolylineDistanceMeters(point, seg.points);
    if (d <= bestDist) {
      bestDist = d;
      best = seg;
    }
  }
  return best;
}

/**
 * Finds the nearest uncolored (unvisited and non-skipped) road segment to an anchor point,
 * allowing investigators to paint remaining streets in any order without forced route sequence.
 */
export function findNearestUnvisitedSegment(
  plan: SurveyCoveragePlan,
  anchor: LatLngPoint,
  options?: { filter?: (seg: RoadSegment) => boolean },
): { segment: RoadSegment; distanceMeters: number } | null {
  let best: RoadSegment | null = null;
  let bestDist = Infinity;
  for (const seg of plan.segments) {
    if (seg.visited || seg.skipped) continue;
    if (options?.filter && !options.filter(seg)) continue;
    const d = pointToPolylineDistanceMeters(anchor, seg.points);
    if (d < bestDist) {
      bestDist = d;
      best = seg;
    }
  }
  return best ? { segment: best, distanceMeters: Math.round(bestDist) } : null;
}

/**
 * Computes spatial distribution bias strictly distinguishing:
 * - Visited clean streets (0 litter confirmed)
 * - Visited littered / hotspot streets
 * - Skipped unreachable streets (excluded from denominator!)
 * - Unvisited streets (excluded from denominator so gaps don't distort bias!)
 */
export function computeDistributionBias(
  plan: SurveyCoveragePlan,
  reports: readonly LitterReport[],
  matchRadiusMeters = 28,
): DistributionBiasSummary {
  const activeReports = reports.filter((r) => r.status !== 'archived');

  const matchedBySeg = new Map<
    string,
    {
      count: number;
      load: number;
      categories: Map<LitterCategory, number>;
      spots: Map<MicroSpotType, number>;
    }
  >();

  for (const rep of activeReports) {
    const repPt = { lat: rep.latitude, lng: rep.longitude };
    let bestSegId: string | null = null;
    if (rep.segmentId && plan.segments.some((s) => s.id === rep.segmentId && !s.skipped)) {
      bestSegId = rep.segmentId;
    } else {
      let bestDist = matchRadiusMeters;
      for (const seg of plan.segments) {
        if (seg.skipped) continue;
        const d = pointToPolylineDistanceMeters(repPt, seg.points);
        if (d <= bestDist) {
          bestDist = d;
          bestSegId = seg.id;
        }
      }
    }
    if (bestSegId) {
      const prev = matchedBySeg.get(bestSegId) ?? {
        count: 0,
        load: 0,
        categories: new Map<LitterCategory, number>(),
        spots: new Map<MicroSpotType, number>(),
      };
      const weight = QUANTITY_META[rep.quantityLevel]?.weight ?? 1;
      prev.count += 1;
      prev.load += weight;
      prev.categories.set(rep.category, (prev.categories.get(rep.category) ?? 0) + 1);
      if (rep.spotType) {
        prev.spots.set(rep.spotType, (prev.spots.get(rep.spotType) ?? 0) + 1);
      }
      matchedBySeg.set(bestSegId, prev);
    }
  }

  let visitedSegments = 0;
  let skippedSegments = 0;
  let visitedLengthMeters = 0;
  let skippedLengthMeters = 0;
  let totalLengthMeters = 0;
  let cleanSegmentCount = 0;
  let litteredSegmentCount = 0;
  let hotspotSegmentCount = 0;
  let totalMatchedReports = 0;

  const topKey = <T extends string>(map: Map<T, number>): T | undefined => {
    let best: T | undefined;
    let bestVal = 0;
    for (const [k, v] of map.entries()) {
      if (v > bestVal) {
        bestVal = v;
        best = k;
      }
    }
    return best;
  };

  const segmentStats: SegmentBiasStat[] = plan.segments.map((seg) => {
    totalLengthMeters += seg.lengthMeters;
    const matched = matchedBySeg.get(seg.id);
    const count = matched?.count ?? 0;
    const load = matched?.load ?? 0;
    const densityPer100m =
      seg.lengthMeters > 0 ? Number(((count / seg.lengthMeters) * 100).toFixed(2)) : 0;

    let status: SegmentBiasStatus;
    if (seg.skipped) {
      status = 'skipped';
      skippedSegments += 1;
      skippedLengthMeters += seg.lengthMeters;
    } else if (!seg.visited) {
      status = 'unvisited';
    } else {
      visitedSegments += 1;
      visitedLengthMeters += seg.lengthMeters;
      totalMatchedReports += count;
      if (count === 0) {
        status = 'clean';
        cleanSegmentCount += 1;
      } else if (count >= 3 || load >= 5 || densityPer100m >= 4) {
        status = 'hotspot';
        litteredSegmentCount += 1;
        hotspotSegmentCount += 1;
      } else {
        status = 'moderate';
        litteredSegmentCount += 1;
      }
    }

    return {
      segmentId: seg.id,
      name: seg.name,
      orderIndex: seg.orderIndex,
      lengthMeters: seg.lengthMeters,
      visited: Boolean(seg.visited && !seg.skipped),
      skipped: Boolean(seg.skipped),
      skipReason: seg.skipReason,
      cleanNote: seg.cleanNote,
      cleanReasonTag: seg.cleanReasonTag,
      reportCount: count,
      cleanupLoad: Number(load.toFixed(1)),
      densityPer100m,
      status,
      dominantCategory: matched ? topKey(matched.categories) : undefined,
      dominantSpotType: matched ? topKey(matched.spots) : undefined,
      midpoint: seg.midpoint,
    };
  });

  const totalSegments = plan.segments.length;
  const activeSegments = Math.max(0, totalSegments - skippedSegments);
  const activeLengthMeters = Math.max(0, totalLengthMeters - skippedLengthMeters);
  const unvisitedSegments = Math.max(0, activeSegments - visitedSegments);
  const coveragePct =
    activeLengthMeters > 0
      ? Math.min(100, Math.round((visitedLengthMeters / activeLengthMeters) * 100))
      : 0;
  const cleanRatePct =
    visitedSegments > 0 ? Math.round((cleanSegmentCount / visitedSegments) * 100) : 0;
  const reportsPer100m =
    visitedLengthMeters > 0
      ? Number(((totalMatchedReports / visitedLengthMeters) * 100).toFixed(2))
      : 0;

  const visitedStats = segmentStats.filter((s) => s.visited);
  const totalVisitedLoad = visitedStats.reduce((sum, s) => sum + s.cleanupLoad, 0);
  let paretoTop20SharePct: number | null = null;

  if (visitedStats.length >= 3 && totalVisitedLoad > 0) {
    const sortedByLoad = [...visitedStats].sort((a, b) => b.cleanupLoad - a.cleanupLoad);
    const topK = Math.max(1, Math.ceil(visitedStats.length * 0.2));
    const topLoad = sortedByLoad.slice(0, topK).reduce((sum, s) => sum + s.cleanupLoad, 0);
    paretoTop20SharePct = Math.round((topLoad / totalVisitedLoad) * 100);
  }

  let biasHeadline: string;
  if (visitedSegments === 0) {
    biasHeadline = '調査を進めると「ゴミ集中区間」と「クリーンな道」の偏りが可視化されます。';
  } else if (totalMatchedReports === 0) {
    biasHeadline = `調査済みの${visitedSegments}区間はすべてゴミ0件（クリーン確認済）です。`;
  } else if (paretoTop20SharePct !== null && paretoTop20SharePct >= 70) {
    biasHeadline = `強い偏りあり：上位20%の道路区間に全体の${paretoTop20SharePct}%のゴミ負荷が集中しています。`;
  } else if (paretoTop20SharePct !== null && paretoTop20SharePct >= 45) {
    biasHeadline = `一部区間に偏在：上位20%の道路に${paretoTop20SharePct}%が集積し、${cleanSegmentCount}区間はクリーンです。`;
  } else {
    biasHeadline = `広範囲に分散傾向：調査済み${visitedSegments}区間中 ${litteredSegmentCount}区間でゴミを確認しました。`;
  }

  const topHotspots = [...visitedStats]
    .filter((s) => s.reportCount > 0)
    .sort((a, b) => b.cleanupLoad - a.cleanupLoad || b.reportCount - a.reportCount)
    .slice(0, 5);

  const cleanHighlights = [...visitedStats]
    .filter((s) => s.status === 'clean')
    .sort((a, b) => {
      const aHasNote = a.cleanNote || a.cleanReasonTag ? 1 : 0;
      const bHasNote = b.cleanNote || b.cleanReasonTag ? 1 : 0;
      return bHasNote - aHasNote || b.lengthMeters - a.lengthMeters;
    })
    .slice(0, 5);

  const nextUnvisited = plan.segments.find((s) => !s.visited && !s.skipped) ?? null;

  return {
    totalSegments,
    activeSegments,
    visitedSegments,
    skippedSegments,
    unvisitedSegments,
    coveragePct,
    cleanRatePct,
    totalLengthMeters,
    activeLengthMeters,
    visitedLengthMeters,
    skippedLengthMeters,
    cleanSegmentCount,
    litteredSegmentCount,
    hotspotSegmentCount,
    totalMatchedReports,
    reportsPer100m,
    paretoTop20SharePct,
    biasHeadline,
    segmentStats,
    topHotspots,
    cleanHighlights,
    nextUnvisited,
  };
}

export interface SegmentsBoundsSummary {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  center: LatLngPoint;
  approxRadiusMeters: number;
}

/**
 * Computes the bounding box, geographic center, and enclosing radius of all loaded road segments.
 */
export function computeSegmentsBounds(
  segments: readonly RoadSegment[],
): SegmentsBoundsSummary | null {
  if (segments.length === 0) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const seg of segments) {
    const pts = seg.points.length > 0 ? seg.points : [seg.midpoint];
    for (const p of pts) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
  }

  if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) return null;

  const center: LatLngPoint = {
    lat: Number(((minLat + maxLat) / 2).toFixed(6)),
    lng: Number(((minLng + maxLng) / 2).toFixed(6)),
  };

  let maxDist = 0;
  for (const seg of segments) {
    const pts = seg.points.length > 0 ? seg.points : [seg.midpoint];
    for (const p of pts) {
      const d = haversineMeters(center, p);
      if (d > maxDist) maxDist = d;
    }
  }

  return {
    minLat,
    maxLat,
    minLng,
    maxLng,
    center,
    approxRadiusMeters: Math.max(80, Math.round(maxDist)),
  };
}

/**
 * Returns the shortest distance (in meters) from a map point to any loaded road segment.
 */
export function distanceToLoadedSegmentsMeters(
  point: LatLngPoint,
  segments: readonly RoadSegment[],
): number {
  if (segments.length === 0) return Infinity;
  let best = Infinity;
  for (const seg of segments) {
    const midDist = haversineMeters(point, seg.midpoint);
    if (midDist < best) best = midDist;
    if (seg.points.length > 0) {
      const firstDist = haversineMeters(point, seg.points[0]);
      if (firstDist < best) best = firstDist;
      const lastDist = haversineMeters(point, seg.points[seg.points.length - 1]);
      if (lastDist < best) best = lastDist;
    }
  }
  return best;
}

function areSegmentsSpatialDuplicates(a: RoadSegment, b: RoadSegment): boolean {
  if (a.id === b.id) return true;
  const midDist = haversineMeters(a.midpoint, b.midpoint);
  if (midDist > 16) return false;

  const minLen = Math.max(10, Math.min(a.lengthMeters, b.lengthMeters));
  const lenDiff = Math.abs(a.lengthMeters - b.lengthMeters);
  if (midDist <= 10 && lenDiff <= Math.max(18, minLen * 0.45)) {
    return true;
  }

  if (a.points.length >= 2 && b.points.length >= 2) {
    const aStart = a.points[0];
    const aEnd = a.points[a.points.length - 1];
    const bStart = b.points[0];
    const bEnd = b.points[b.points.length - 1];
    const sameDir = haversineMeters(aStart, bStart) <= 14 && haversineMeters(aEnd, bEnd) <= 14;
    const revDir = haversineMeters(aStart, bEnd) <= 14 && haversineMeters(aEnd, bStart) <= 14;
    if (sameDir || revDir) return true;
  }

  return false;
}

/**
 * Seamlessly expands an existing coloring-book survey plan with newly fetched neighboring roads,
 * deduplicating overlaps while preserving 100% of already-colored/skipped road progress.
 */
export function mergeCoveragePlanExpansion(
  existing: SurveyCoveragePlan,
  incoming: SurveyCoveragePlan,
  options?: { maxSegments?: number },
): { plan: SurveyCoveragePlan; addedCount: number; skippedDuplicates: number } {
  const maxSegments = options?.maxSegments ?? 240;
  const usedIds = new Set(existing.segments.map((s) => s.id));
  const mergedSegments: RoadSegment[] = [...existing.segments];
  let addedCount = 0;
  let skippedDuplicates = 0;

  for (const candidate of incoming.segments) {
    if (mergedSegments.length >= maxSegments) break;
    const isDup = mergedSegments.some((cur) => areSegmentsSpatialDuplicates(cur, candidate));
    if (isDup) {
      skippedDuplicates += 1;
      continue;
    }

    let uniqueId = candidate.id;
    let suffix = 1;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${candidate.id}-x${suffix}`;
      suffix += 1;
    }
    usedIds.add(uniqueId);

    mergedSegments.push({
      ...candidate,
      id: uniqueId,
      orderIndex: mergedSegments.length + 1,
      visited: false,
      visitedAt: undefined,
      skipped: false,
      skipReason: undefined,
      skippedAt: undefined,
    });
    addedCount += 1;
  }

  if (addedCount === 0) {
    return { plan: existing, addedCount: 0, skippedDuplicates };
  }

  const totalLengthMeters = mergedSegments.reduce((sum, s) => sum + s.lengthMeters, 0);
  const bounds = computeSegmentsBounds(mergedSegments);
  const nextBoundary: SurveyBoundary = bounds
    ? {
        mode: 'radius',
        center: bounds.center,
        radiusMeters: Math.min(2500, Math.max(120, bounds.approxRadiusMeters + 25)),
      }
    : existing.boundary;

  return {
    plan: {
      ...existing,
      boundary: nextBoundary,
      source: existing.source === 'osm_roads' || incoming.source === 'osm_roads'
        ? 'osm_roads'
        : existing.source,
      segments: mergedSegments,
      totalLengthMeters,
      estimatedWalkMinutes: Math.max(3, Math.round(totalLengthMeters / 50)),
    },
    addedCount,
    skippedDuplicates,
  };
}
