import { QUANTITY_META, type LitterReport } from '../types/litter';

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
}

export interface SurveyCoveragePlan {
  id: string;
  name: string;
  boundary: SurveyBoundary;
  source: 'osm_roads' | 'grid_fallback';
  sourceNote?: string;
  segments: RoadSegment[];
  totalLengthMeters: number;
  estimatedWalkMinutes: number;
  createdAt: string;
}

export type SegmentBiasStatus = 'unvisited' | 'clean' | 'moderate' | 'hotspot';

export interface SegmentBiasStat {
  segmentId: string;
  name: string;
  orderIndex: number;
  lengthMeters: number;
  visited: boolean;
  reportCount: number;
  cleanupLoad: number;
  densityPer100m: number;
  status: SegmentBiasStatus;
  midpoint: LatLngPoint;
}

export interface DistributionBiasSummary {
  totalSegments: number;
  visitedSegments: number;
  unvisitedSegments: number;
  coveragePct: number;
  totalLengthMeters: number;
  visitedLengthMeters: number;
  cleanSegmentCount: number;
  litteredSegmentCount: number;
  hotspotSegmentCount: number;
  totalMatchedReports: number;
  reportsPer100m: number;
  paretoTop20SharePct: number | null;
  biasHeadline: string;
  segmentStats: SegmentBiasStat[];
  topHotspots: SegmentBiasStat[];
  nextUnvisited: RoadSegment | null;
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

  // Keep consecutive sub-chains whose edges touch or lie inside the boundary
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

      // Subdivide very long straight edges smoothly so segments stay ~40-75m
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
      // Merge tiny tail (<10m) into previous segment of the same chain
      const last = output[output.length - 1];
      last.points = [...last.points, ...segPoints.slice(1)];
      last.lengthMeters = Math.round(polylineLengthMeters(last.points));
      last.midpoint = computeMidpoint(last.points);
    }
  }

  return output;
}

/**
 * Orders road segments into a continuous complete-coverage walking tour
 * using nearest-endpoint greedy traversal (reversing segment orientation when needed)
 * so investigators cover every street in the boundary with minimal backtracking.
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

  // Pick initial segment closest to startPoint (or northernmost/westernmost edge for clean sweep)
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

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    let shouldReverse = false;

    for (let i = 0; i < remaining.length; i++) {
      const pts = remaining[i].points;
      const dStart = haversineMeters(currentPos, pts[0]);
      const dEnd = haversineMeters(currentPos, pts[pts.length - 1]);
      if (dStart < bestDist) {
        bestDist = dStart;
        bestIdx = i;
        shouldReverse = false;
      }
      if (dEnd < bestDist) {
        bestDist = dEnd;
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
  }

  return ordered;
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

/**
 * Generates deterministic boustrophedon (lawnmower) sweep transects inside the boundary
 * as a reliable fallback when no mapped OSM streets exist or Overpass is temporarily unreachable.
 */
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
    sourceNote = '範囲内に歩道・道路データが見つからなかったため、エリア網羅ルートを自動生成しました。';
  }

  // Cap at 85 segments so rendering and navigation remain snappy even in dense urban blocks
  if (segments.length > 85) {
    segments = segments.slice(0, 85).map((s, idx) => ({ ...s, orderIndex: idx + 1 }));
  }

  const totalLengthMeters = segments.reduce((sum, s) => sum + s.lengthMeters, 0);
  // Survey walking pace ~3.0 km/h (50 m/min) accounting for stopping to photograph litter
  const estimatedWalkMinutes = Math.max(3, Math.round(totalLengthMeters / 50));

  return {
    id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name:
      params.name?.trim() ||
      (params.boundary.mode === 'radius'
        ? `半径${Math.round(params.boundary.radiusMeters)}m 巡回調査`
        : '指定範囲の道なり調査'),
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
    if (seg.visited) return seg;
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
 * Computes spatial distribution bias strictly distinguishing:
 * - Visited clean streets (0 litter confirmed)
 * - Visited littered / hotspot streets
 * - Unvisited streets (excluded from denominator so gaps don't distort bias!)
 */
export function computeDistributionBias(
  plan: SurveyCoveragePlan,
  reports: readonly LitterReport[],
  matchRadiusMeters = 28,
): DistributionBiasSummary {
  const activeReports = reports.filter((r) => r.status !== 'archived');

  // Assign each report to its single closest road segment within matchRadiusMeters
  // so a report at an intersection is never double-counted across multiple streets.
  const matchedBySeg = new Map<string, { count: number; load: number }>();

  for (const rep of activeReports) {
    const repPt = { lat: rep.latitude, lng: rep.longitude };
    let bestSegId: string | null = null;
    let bestDist = matchRadiusMeters;
    for (const seg of plan.segments) {
      const d = pointToPolylineDistanceMeters(repPt, seg.points);
      if (d <= bestDist) {
        bestDist = d;
        bestSegId = seg.id;
      }
    }
    if (bestSegId) {
      const prev = matchedBySeg.get(bestSegId) ?? { count: 0, load: 0 };
      const weight = QUANTITY_META[rep.quantityLevel]?.weight ?? 1;
      matchedBySeg.set(bestSegId, {
        count: prev.count + 1,
        load: prev.load + weight,
      });
    }
  }

  let visitedSegments = 0;
  let visitedLengthMeters = 0;
  let totalLengthMeters = 0;
  let cleanSegmentCount = 0;
  let litteredSegmentCount = 0;
  let hotspotSegmentCount = 0;
  let totalMatchedReports = 0;

  const segmentStats: SegmentBiasStat[] = plan.segments.map((seg) => {
    totalLengthMeters += seg.lengthMeters;
    const matched = matchedBySeg.get(seg.id) ?? { count: 0, load: 0 };
    const densityPer100m =
      seg.lengthMeters > 0 ? Number(((matched.count / seg.lengthMeters) * 100).toFixed(2)) : 0;

    let status: SegmentBiasStatus;
    if (!seg.visited) {
      status = 'unvisited';
    } else {
      visitedSegments += 1;
      visitedLengthMeters += seg.lengthMeters;
      totalMatchedReports += matched.count;
      if (matched.count === 0) {
        status = 'clean';
        cleanSegmentCount += 1;
      } else if (matched.count >= 3 || matched.load >= 5 || densityPer100m >= 4) {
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
      visited: seg.visited,
      reportCount: matched.count,
      cleanupLoad: Number(matched.load.toFixed(1)),
      densityPer100m,
      status,
      midpoint: seg.midpoint,
    };
  });

  const totalSegments = plan.segments.length;
  const unvisitedSegments = totalSegments - visitedSegments;
  const coveragePct =
    totalLengthMeters > 0 ? Math.round((visitedLengthMeters / totalLengthMeters) * 100) : 0;
  const reportsPer100m =
    visitedLengthMeters > 0
      ? Number(((totalMatchedReports / visitedLengthMeters) * 100).toFixed(2))
      : 0;

  // Pareto Top-20% Concentration Share among visited segments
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

  const nextUnvisited = plan.segments.find((s) => !s.visited) ?? null;

  return {
    totalSegments,
    visitedSegments,
    unvisitedSegments,
    coveragePct,
    totalLengthMeters,
    visitedLengthMeters,
    cleanSegmentCount,
    litteredSegmentCount,
    hotspotSegmentCount,
    totalMatchedReports,
    reportsPer100m,
    paretoTop20SharePct,
    biasHeadline,
    segmentStats,
    topHotspots,
    nextUnvisited,
  };
}
