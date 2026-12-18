export interface WalkedLatLng {
  lat: number;
  lng: number;
}

export interface WalkedStroke {
  id: string;
  source: 'gps' | 'manual';
  points: WalkedLatLng[];
}

export type WalkedTrackVisibility = 'shared' | 'private';

export interface WalkedTrack {
  id: string;
  userId: string;
  recorderDisplayName: string;
  title: string;
  startedAt: string;
  endedAt: string;
  durationMinutes: number;
  distanceMeters: number;
  recordMode: 'gps' | 'manual' | 'mixed';
  visibility: WalkedTrackVisibility;
  strokes: WalkedStroke[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
  source?: 'local' | 'cloud';
}

export interface SerializedWalkedPoint {
  lat: number;
  lng: number;
  stroke: number;
  src: 'g' | 'm';
}

export interface ActiveDraftTrackState {
  startedAt: string | null;
  strokes: WalkedStroke[];
  lastGpsTimestamp: number | null;
  lastGpsPoint: WalkedLatLng | null;
}

export interface WalkedBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  center: WalkedLatLng;
}

export const WALKED_TRACKS_STORAGE_KEY = 'gomilog_walked_tracks_v1';
export const WALKED_DRAFT_STORAGE_KEY = 'gomilog_walked_draft_v1';
export const MAX_FIRESTORE_TRACK_POINTS = 800;

const EARTH_RADIUS_METERS = 6371000;

export function haversineWalkMeters(a: WalkedLatLng, b: WalkedLatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function roundCoord(val: number): number {
  return Math.round(val * 1_000_000) / 1_000_000;
}

export function computeStrokeLengthMeters(points: readonly WalkedLatLng[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineWalkMeters(points[i - 1], points[i]);
  }
  return Math.round(total);
}

export function computeTrackDistanceMeters(strokes: readonly WalkedStroke[]): number {
  return strokes.reduce((sum, stroke) => sum + computeStrokeLengthMeters(stroke.points), 0);
}

export function inferTrackRecordMode(strokes: readonly WalkedStroke[]): 'gps' | 'manual' | 'mixed' {
  let hasGps = false;
  let hasManual = false;
  for (const s of strokes) {
    if (s.points.length < 2) continue;
    if (s.source === 'gps') hasGps = true;
    else hasManual = true;
  }
  if (hasGps && hasManual) return 'mixed';
  if (hasManual) return 'manual';
  return 'gps';
}

function projectToLocalMeters(origin: WalkedLatLng, p: WalkedLatLng): { x: number; y: number } {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const y = (p.lat - origin.lat) * 111320;
  const x = (p.lng - origin.lng) * 111320 * cosLat;
  return { x, y };
}

export function pointToSegmentDistanceMeters(
  p: WalkedLatLng,
  a: WalkedLatLng,
  b: WalkedLatLng,
): number {
  const pa = projectToLocalMeters(a, p);
  const ba = projectToLocalMeters(a, b);
  const lenSq = ba.x * ba.x + ba.y * ba.y;
  if (lenSq <= 0.0001) {
    return Math.hypot(pa.x, pa.y);
  }
  const t = Math.max(0, Math.min(1, (pa.x * ba.x + pa.y * ba.y) / lenSq));
  const projX = ba.x * t;
  const projY = ba.y * t;
  return Math.hypot(pa.x - projX, pa.y - projY);
}

/**
 * Ramer-Douglas-Peucker polyline simplification in meters.
 * Keeps stroke endpoints exact while eliminating collinear/redundant GPS & finger-drag samples.
 */
export function simplifyStrokePoints(
  points: readonly WalkedLatLng[],
  toleranceMeters = 4,
): WalkedLatLng[] {
  if (points.length <= 2) {
    return points.map((p) => ({ lat: roundCoord(p.lat), lng: roundCoord(p.lng) }));
  }

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDist = -1;
    let maxIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const dist = pointToSegmentDistanceMeters(points[i], points[start], points[end]);
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }

    if (maxDist > toleranceMeters && maxIdx > start && maxIdx < end) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const simplified: WalkedLatLng[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) {
      simplified.push({ lat: roundCoord(points[i].lat), lng: roundCoord(points[i].lng) });
    }
  }
  return simplified;
}

export function appendGpsPointToDraft(
  draft: ActiveDraftTrackState,
  sample: { lat: number; lng: number; timestamp: number; accuracy?: number | null },
  options?: {
    maxAccuracyMeters?: number;
    minStepMeters?: number;
    maxSpeedMps?: number;
    splitGapMeters?: number;
    splitGapSeconds?: number;
  },
): { draft: ActiveDraftTrackState; accepted: boolean; addedMeters: number } {
  const maxAccuracy = options?.maxAccuracyMeters ?? 55;
  const minStep = options?.minStepMeters ?? 5;
  const maxSpeedMps = options?.maxSpeedMps ?? 25;
  const splitGapMeters = options?.splitGapMeters ?? 140;
  const splitGapSeconds = options?.splitGapSeconds ?? 180;

  if (!Number.isFinite(sample.lat) || !Number.isFinite(sample.lng)) {
    return { draft, accepted: false, addedMeters: 0 };
  }
  if (typeof sample.accuracy === 'number' && Number.isFinite(sample.accuracy) && sample.accuracy > maxAccuracy) {
    return { draft, accepted: false, addedMeters: 0 };
  }

  const nextPt: WalkedLatLng = {
    lat: roundCoord(sample.lat),
    lng: roundCoord(sample.lng),
  };

  if (draft.lastGpsPoint && draft.lastGpsTimestamp !== null) {
    const dist = haversineWalkMeters(draft.lastGpsPoint, nextPt);
    const dtSec = Math.max(0.5, (sample.timestamp - draft.lastGpsTimestamp) / 1000);
    if (dist < minStep) {
      return { draft, accepted: false, addedMeters: 0 };
    }
    if (dist > 40 && dist / dtSec > maxSpeedMps) {
      return { draft, accepted: false, addedMeters: 0 };
    }
  }

  const strokes = draft.strokes.map((s) => ({ ...s, points: [...s.points] }));
  const lastStroke = strokes[strokes.length - 1];
  const lastPtInStroke = lastStroke?.points[lastStroke.points.length - 1];
  const gapMeters = lastPtInStroke ? haversineWalkMeters(lastPtInStroke, nextPt) : Infinity;
  const gapSec =
    draft.lastGpsTimestamp !== null ? (sample.timestamp - draft.lastGpsTimestamp) / 1000 : 0;

  const shouldStartNewStroke =
    !lastStroke ||
    lastStroke.source !== 'gps' ||
    gapMeters > splitGapMeters ||
    gapSec > splitGapSeconds;

  let addedMeters = 0;
  if (shouldStartNewStroke) {
    strokes.push({
      id: `stroke-gps-${sample.timestamp.toString(36)}-${strokes.length}`,
      source: 'gps',
      points: [nextPt],
    });
  } else {
    lastStroke.points.push(nextPt);
    addedMeters = Math.round(gapMeters);
  }

  return {
    draft: {
      startedAt: draft.startedAt ?? new Date(sample.timestamp).toISOString(),
      strokes,
      lastGpsTimestamp: sample.timestamp,
      lastGpsPoint: nextPt,
    },
    accepted: true,
    addedMeters,
  };
}

/**
 * Flattens multi-stroke walked paths into a compact, Firestore-safe array of point maps
 * guaranteed to stay within MAX_FIRESTORE_TRACK_POINTS.
 */
export function flattenStrokesForFirestore(
  strokes: readonly WalkedStroke[],
  maxPoints = MAX_FIRESTORE_TRACK_POINTS,
): SerializedWalkedPoint[] {
  const validStrokes = strokes.filter((s) => s.points.length >= 2);
  if (validStrokes.length === 0) return [];

  const tolerances = [4, 7, 12, 20, 35, 60];
  let best: SerializedWalkedPoint[] = [];

  for (const tol of tolerances) {
    const out: SerializedWalkedPoint[] = [];
    validStrokes.forEach((stroke, strokeIdx) => {
      const simplified = simplifyStrokePoints(stroke.points, tol);
      const src: 'g' | 'm' = stroke.source === 'manual' ? 'm' : 'g';
      for (const pt of simplified) {
        out.push({
          lat: roundCoord(pt.lat),
          lng: roundCoord(pt.lng),
          stroke: strokeIdx,
          src,
        });
      }
    });
    best = out;
    if (out.length <= maxPoints) {
      return out;
    }
  }

  // Final deterministic downsample if track is exceptionally long
  const step = Math.ceil(best.length / maxPoints);
  const sampled: SerializedWalkedPoint[] = [];
  for (let i = 0; i < best.length; i++) {
    const isStrokeBoundary =
      i === 0 ||
      i === best.length - 1 ||
      best[i].stroke !== best[i - 1].stroke ||
      best[i].stroke !== best[i + 1].stroke;
    if (isStrokeBoundary || i % step === 0) {
      sampled.push(best[i]);
    }
  }
  return sampled.slice(0, maxPoints);
}

export function hydrateStrokesFromFirestore(
  points: readonly Partial<SerializedWalkedPoint>[],
): WalkedStroke[] {
  const grouped = new Map<number, WalkedStroke>();
  for (const raw of points) {
    const lat = Number(raw?.lat);
    const lng = Number(raw?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const strokeIdx = Number.isFinite(Number(raw?.stroke)) ? Math.max(0, Math.floor(Number(raw?.stroke))) : 0;
    const source: 'gps' | 'manual' = raw?.src === 'm' ? 'manual' : 'gps';

    let stroke = grouped.get(strokeIdx);
    if (!stroke) {
      stroke = {
        id: `stroke-${strokeIdx}`,
        source,
        points: [],
      };
      grouped.set(strokeIdx, stroke);
    }
    stroke.points.push({ lat: roundCoord(lat), lng: roundCoord(lng) });
  }

  return Array.from(grouped.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, stroke]) => stroke)
    .filter((s) => s.points.length >= 2);
}

export function computeTrackBounds(strokes: readonly WalkedStroke[]): WalkedBounds | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const stroke of strokes) {
    for (const p of stroke.points) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
  }

  if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) return null;

  return {
    minLat,
    maxLat,
    minLng,
    maxLng,
    center: {
      lat: roundCoord((minLat + maxLat) / 2),
      lng: roundCoord((minLng + maxLng) / 2),
    },
  };
}

export function findNearestStrokeIndex(
  strokes: readonly WalkedStroke[],
  point: WalkedLatLng,
  thresholdMeters = 28,
): number {
  let bestIdx = -1;
  let bestDist = thresholdMeters;

  for (let sIdx = 0; sIdx < strokes.length; sIdx++) {
    const pts = strokes[sIdx].points;
    if (pts.length === 1) {
      const d = haversineWalkMeters(point, pts[0]);
      if (d <= bestDist) {
        bestDist = d;
        bestIdx = sIdx;
      }
      continue;
    }
    for (let i = 1; i < pts.length; i++) {
      const d = pointToSegmentDistanceMeters(point, pts[i - 1], pts[i]);
      if (d <= bestDist) {
        bestDist = d;
        bestIdx = sIdx;
      }
    }
  }

  return bestIdx;
}

export function buildDefaultTrackTitle(isoDate?: string): string {
  const d = isoDate ? new Date(isoDate) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const month = safe.getMonth() + 1;
  const day = safe.getDate();
  const hour = safe.getHours();
  const period = hour < 11 ? '朝' : hour < 15 ? '昼' : hour < 18 ? '夕方' : '夜';
  return `${month}/${day} ${period}の調査`;
}

export function formatWalkDistance(meters: number): string {
  const safe = Math.max(0, Math.round(meters));
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(2)}km`;
  }
  return `${safe}m`;
}

export function createEmptyDraftTrack(): ActiveDraftTrackState {
  return {
    startedAt: null,
    strokes: [],
    lastGpsTimestamp: null,
    lastGpsPoint: null,
  };
}

export function loadLocalWalkedTracks(): WalkedTrack[] {
  try {
    const raw = window.localStorage.getItem(WALKED_TRACKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as WalkedTrack[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t) =>
        t &&
        typeof t.id === 'string' &&
        Array.isArray(t.strokes) &&
        t.strokes.some((s) => Array.isArray(s.points) && s.points.length >= 2),
    );
  } catch {
    return [];
  }
}

export function saveLocalWalkedTracks(tracks: readonly WalkedTrack[]): void {
  try {
    window.localStorage.setItem(WALKED_TRACKS_STORAGE_KEY, JSON.stringify(tracks.slice(0, 120)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveDraftTrack(): ActiveDraftTrackState {
  try {
    const raw = window.localStorage.getItem(WALKED_DRAFT_STORAGE_KEY);
    if (!raw) return createEmptyDraftTrack();
    const parsed = JSON.parse(raw) as ActiveDraftTrackState;
    if (parsed && Array.isArray(parsed.strokes)) {
      return {
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
        strokes: parsed.strokes,
        lastGpsTimestamp:
          typeof parsed.lastGpsTimestamp === 'number' ? parsed.lastGpsTimestamp : null,
        lastGpsPoint: parsed.lastGpsPoint ?? null,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return createEmptyDraftTrack();
}

export function saveActiveDraftTrack(draft: ActiveDraftTrackState): void {
  try {
    if (draft.strokes.length === 0) {
      window.localStorage.removeItem(WALKED_DRAFT_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(WALKED_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors
  }
}
