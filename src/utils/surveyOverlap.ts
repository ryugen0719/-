import {
  haversineWalkMeters,
  pointToSegmentDistanceMeters,
  roundCoord,
  type WalkedLatLng,
  type WalkedStroke,
  type WalkedTrack,
} from './walkedTracks';

export type TrackFreshnessTier = 'fresh' | 'monthly' | 'stale';
export type TrackFreshnessFilter = '30d' | '7d' | 'all';

export interface ActiveSurveyPresence {
  userId: string;
  displayName: string;
  status: 'active';
  latitude: number;
  longitude: number;
  recentTrail: WalkedLatLng[];
  startedAt: string;
  updatedAt: string;
}

export type SurveyOverlapKind = 'live_surveyor' | 'recent_track' | 'monthly_track';

export interface SurveyOverlapAlert {
  id: string;
  kind: SurveyOverlapKind;
  title: string;
  detail: string;
  actorName: string;
  isOwnTrack?: boolean;
  distanceMeters: number;
  ageDays?: number;
  targetLocation: WalkedLatLng;
}

export interface FreshnessLineStyle {
  tier: TrackFreshnessTier;
  color: string;
  weight: number;
  opacity: number;
  haloOpacity: number;
  dashArray?: string;
  shortLabel: string;
  rangeLabel: string;
}

export const FRESH_DAYS_THRESHOLD = 3;
export const MONTHLY_DAYS_THRESHOLD = 30;
export const ACTIVE_SURVEY_STALE_MS = 15 * 60 * 1000;
export const LIVE_PRESENCE_HEARTBEAT_MS = 25 * 1000;
export const LIVE_PRESENCE_MIN_MOVE_METERS = 35;
export const MAX_ACTIVE_SURVEY_TRAIL_POINTS = 15;
export const LIVE_SURVEYOR_ALERT_RADIUS_METERS = 120;
export const TRACK_OVERLAP_THRESHOLD_METERS = 25;

const FRESHNESS_FILTER_STORAGE_KEY = 'gomilog_track_freshness_filter_v1';
const SHARE_LIVE_PRESENCE_STORAGE_KEY = 'gomilog_share_live_presence_v1';
const MS_PER_DAY = 86_400_000;

export function getTrackReferenceTimestampMs(track: Pick<WalkedTrack, 'startedAt' | 'endedAt' | 'updatedAt' | 'createdAt'>): number {
  const candidates = [track.endedAt, track.startedAt, track.updatedAt, track.createdAt];
  for (const iso of candidates) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) return ms;
  }
  return Number.NaN;
}

export function computeTrackAgeDays(
  track: Pick<WalkedTrack, 'startedAt' | 'endedAt' | 'updatedAt' | 'createdAt'>,
  nowMs = Date.now(),
): number {
  const refMs = getTrackReferenceTimestampMs(track);
  if (!Number.isFinite(refMs)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (nowMs - refMs) / MS_PER_DAY);
}

export function classifyTrackFreshness(
  track: Pick<WalkedTrack, 'startedAt' | 'endedAt' | 'updatedAt' | 'createdAt'>,
  nowMs = Date.now(),
): TrackFreshnessTier {
  const ageDays = computeTrackAgeDays(track, nowMs);
  if (ageDays <= FRESH_DAYS_THRESHOLD) return 'fresh';
  if (ageDays <= MONTHLY_DAYS_THRESHOLD) return 'monthly';
  return 'stale';
}

export function matchesFreshnessFilter(
  track: Pick<WalkedTrack, 'startedAt' | 'endedAt' | 'updatedAt' | 'createdAt'>,
  filter: TrackFreshnessFilter,
  nowMs = Date.now(),
): boolean {
  if (filter === 'all') return true;
  const ageDays = computeTrackAgeDays(track, nowMs);
  if (!Number.isFinite(ageDays)) return false;
  if (filter === '7d') return ageDays <= 7;
  return ageDays <= MONTHLY_DAYS_THRESHOLD;
}

export function formatRelativeFreshnessLabel(ageDays: number): string {
  if (!Number.isFinite(ageDays)) return '日時不明';
  if (ageDays < 1) return '今日';
  if (ageDays < 2) return '昨日';
  const wholeDays = Math.floor(ageDays);
  if (wholeDays <= MONTHLY_DAYS_THRESHOLD) return `${wholeDays}日前`;
  return `${wholeDays}日前（再調査目安）`;
}

export function getFreshnessLineStyle(tier: TrackFreshnessTier): FreshnessLineStyle {
  if (tier === 'fresh') {
    return {
      tier: 'fresh',
      color: '#047857', // rich emerald-700
      weight: 7,
      opacity: 0.78,
      haloOpacity: 0.72,
      shortLabel: '直近の調査',
      rangeLabel: '0〜3日以内',
    };
  }
  if (tier === 'monthly') {
    return {
      tier: 'monthly',
      color: '#0284C7', // calm sky-600
      weight: 5.5,
      opacity: 0.48,
      haloOpacity: 0.5,
      shortLabel: '今月カバー済',
      rangeLabel: '4〜30日以内',
    };
  }
  return {
    tier: 'stale',
    color: '#64748B', // neutral slate-500
    weight: 4,
    opacity: 0.36,
    haloOpacity: 0.3,
    dashArray: '6 8',
    shortLabel: '再調査おすすめ',
    rangeLabel: '31日以上前',
  };
}

export function isActiveSurveyFresh(
  survey: ActiveSurveyPresence,
  nowMs = Date.now(),
  staleMs = ACTIVE_SURVEY_STALE_MS,
): boolean {
  if (survey.status !== 'active') return false;
  if (!Number.isFinite(survey.latitude) || !Number.isFinite(survey.longitude)) return false;
  const updatedMs = Date.parse(survey.updatedAt || survey.startedAt);
  if (!Number.isFinite(updatedMs)) return false;
  const ageMs = nowMs - updatedMs;
  // Allow up to 2 minutes of future clock skew
  return ageMs <= staleMs && ageMs >= -120_000;
}

export function filterFreshActiveSurveys(
  surveys: readonly ActiveSurveyPresence[],
  excludeUserId?: string,
  nowMs = Date.now(),
): ActiveSurveyPresence[] {
  return surveys
    .filter((s) => {
      if (excludeUserId && s.userId === excludeUserId) return false;
      return isActiveSurveyFresh(s, nowMs);
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function shouldPublishPresenceUpdate(
  lastSent: { point: WalkedLatLng; sentAtMs: number } | null,
  nextPoint: WalkedLatLng,
  nowMs = Date.now(),
): boolean {
  if (!Number.isFinite(nextPoint.lat) || !Number.isFinite(nextPoint.lng)) return false;
  if (!lastSent) return true;
  if (nowMs - lastSent.sentAtMs >= LIVE_PRESENCE_HEARTBEAT_MS) return true;
  if (haversineWalkMeters(lastSent.point, nextPoint) >= LIVE_PRESENCE_MIN_MOVE_METERS) return true;
  return false;
}

export function extractRecentTrailPoints(
  strokes: readonly WalkedStroke[],
  fallbackPoint?: WalkedLatLng | null,
  maxPoints = MAX_ACTIVE_SURVEY_TRAIL_POINTS,
): WalkedLatLng[] {
  const flat: WalkedLatLng[] = [];
  for (const stroke of strokes) {
    for (const pt of stroke.points) {
      if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
      flat.push({ lat: roundCoord(pt.lat), lng: roundCoord(pt.lng) });
    }
  }
  if (flat.length === 0 && fallbackPoint && Number.isFinite(fallbackPoint.lat) && Number.isFinite(fallbackPoint.lng)) {
    return [{ lat: roundCoord(fallbackPoint.lat), lng: roundCoord(fallbackPoint.lng) }];
  }
  return flat.slice(-Math.max(1, maxPoints));
}

export function distancePointToPolylineMeters(
  point: WalkedLatLng,
  polyline: readonly WalkedLatLng[],
): number {
  if (polyline.length === 0) return Number.POSITIVE_INFINITY;
  if (polyline.length === 1) return haversineWalkMeters(point, polyline[0]);
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 1; i < polyline.length; i += 1) {
    const d = pointToSegmentDistanceMeters(point, polyline[i - 1], polyline[i]);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function distancePointToTrackMeters(
  point: WalkedLatLng,
  track: Pick<WalkedTrack, 'strokes'>,
): number {
  let minDist = Number.POSITIVE_INFINITY;
  for (const stroke of track.strokes) {
    const d = distancePointToPolylineMeters(point, stroke.points);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function nearestPointOnTrack(
  point: WalkedLatLng,
  track: Pick<WalkedTrack, 'strokes'>,
): WalkedLatLng {
  let best = point;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const stroke of track.strokes) {
    for (const pt of stroke.points) {
      const d = haversineWalkMeters(point, pt);
      if (d < bestDist) {
        bestDist = d;
        best = pt;
      }
    }
  }
  return best;
}

export interface DetectSurveyOverlapParams {
  point: WalkedLatLng | null;
  tracks: readonly WalkedTrack[];
  activeSurveys: readonly ActiveSurveyPresence[];
  currentUserId: string;
  nowMs?: number;
  dismissedIds?: ReadonlySet<string>;
  liveRadiusMeters?: number;
  trackThresholdMeters?: number;
}

/**
 * Evaluates a geographic location against live active surveyors and recently walked tracks,
 * returning at most ONE highest-priority non-blocking overlap alert:
 *   1. Live surveyor nearby (<= 120m)
 *   2. Freshly surveyed track (0-3 days, <= 25m) — other surveyors prioritized over self
 *   3. Monthly covered track (4-30 days, <= 25m) — other surveyors prioritized over self
 */
export function detectSurveyOverlap(params: DetectSurveyOverlapParams): SurveyOverlapAlert | null {
  const {
    point,
    tracks,
    activeSurveys,
    currentUserId,
    nowMs = Date.now(),
    dismissedIds,
    liveRadiusMeters = LIVE_SURVEYOR_ALERT_RADIUS_METERS,
    trackThresholdMeters = TRACK_OVERLAP_THRESHOLD_METERS,
  } = params;

  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) {
    return null;
  }

  // Priority 1: Active live surveyors nearby
  const liveCandidates = filterFreshActiveSurveys(activeSurveys, currentUserId, nowMs);
  let bestLive: { survey: ActiveSurveyPresence; dist: number } | null = null;
  for (const survey of liveCandidates) {
    const alertId = `live:${survey.userId}`;
    if (dismissedIds?.has(alertId)) continue;
    const headDist = haversineWalkMeters(point, {
      lat: survey.latitude,
      lng: survey.longitude,
    });
    const trailDist =
      survey.recentTrail.length >= 2
        ? distancePointToPolylineMeters(point, survey.recentTrail)
        : headDist;
    const dist = Math.min(headDist, trailDist);
    if (dist <= liveRadiusMeters && (!bestLive || dist < bestLive.dist)) {
      bestLive = { survey, dist };
    }
  }

  if (bestLive) {
    const roundedDist = Math.max(5, Math.round(bestLive.dist / 5) * 5);
    return {
      id: `live:${bestLive.survey.userId}`,
      kind: 'live_surveyor',
      title: `約${roundedDist}m先で ${bestLive.survey.displayName}さんがいま調査中です`,
      detail: '別の通りへ回ると効率よく分担できます（このまま調査を続けることも可）',
      actorName: bestLive.survey.displayName,
      distanceMeters: Math.round(bestLive.dist),
      targetLocation: {
        lat: bestLive.survey.latitude,
        lng: bestLive.survey.longitude,
      },
    };
  }

  // Priority 2 & 3: Recently walked tracks (fresh <= 3d, then monthly 4-30d)
  type TrackHit = {
    track: WalkedTrack;
    tier: 'fresh' | 'monthly';
    ageDays: number;
    dist: number;
    isOwn: boolean;
  };
  let bestFresh: TrackHit | null = null;
  let bestMonthly: TrackHit | null = null;

  const isBetterHit = (candidate: TrackHit, current: TrackHit | null): boolean => {
    if (!current) return true;
    // Prefer another person's recent track over own track when both overlap
    if (candidate.isOwn !== current.isOwn) return !candidate.isOwn;
    // Otherwise prefer the fresher one, breaking ties by closer distance
    if (Math.abs(candidate.ageDays - current.ageDays) > 0.25) {
      return candidate.ageDays < current.ageDays;
    }
    return candidate.dist < current.dist;
  };

  for (const track of tracks) {
    const alertId = `track:${track.id}`;
    if (dismissedIds?.has(alertId)) continue;
    const ageDays = computeTrackAgeDays(track, nowMs);
    if (ageDays > MONTHLY_DAYS_THRESHOLD) continue;

    const dist = distancePointToTrackMeters(point, track);
    if (dist > trackThresholdMeters) continue;

    const isOwn = track.userId === currentUserId || track.source === 'local';
    const tier: 'fresh' | 'monthly' = ageDays <= FRESH_DAYS_THRESHOLD ? 'fresh' : 'monthly';
    const hit: TrackHit = { track, tier, ageDays, dist, isOwn };

    if (tier === 'fresh') {
      if (isBetterHit(hit, bestFresh)) bestFresh = hit;
    } else if (isBetterHit(hit, bestMonthly)) {
      bestMonthly = hit;
    }
  }

  const chosen = bestFresh ?? bestMonthly;
  if (!chosen) return null;

  const relLabel = formatRelativeFreshnessLabel(chosen.ageDays);
  const actorName = chosen.isOwn ? 'あなた' : chosen.track.recorderDisplayName;

  if (chosen.tier === 'fresh') {
    return {
      id: `track:${chosen.track.id}`,
      kind: 'recent_track',
      title: chosen.isOwn
        ? `この道はあなたが${relLabel}に調査済みです`
        : `この道は ${chosen.track.recorderDisplayName}さんが${relLabel}に調査済みです`,
      detail: 'このまま再調査やゴミ記録を続けることもできます',
      actorName,
      isOwnTrack: chosen.isOwn,
      distanceMeters: Math.round(chosen.dist),
      ageDays: Math.floor(chosen.ageDays),
      targetLocation: nearestPointOnTrack(point, chosen.track),
    };
  }

  return {
    id: `track:${chosen.track.id}`,
    kind: 'monthly_track',
    title: chosen.isOwn
      ? `この道は${relLabel}に調査済みです（今月カバー済）`
      : `この道は ${chosen.track.recorderDisplayName}さんが${relLabel}に調査済み（今月カバー済）`,
    detail: '未調査の通りを優先すると月間の網羅が広がります（そのまま記録も可）',
    actorName,
    isOwnTrack: chosen.isOwn,
    distanceMeters: Math.round(chosen.dist),
    ageDays: Math.floor(chosen.ageDays),
    targetLocation: nearestPointOnTrack(point, chosen.track),
  };
}

export function formatLiveElapsedLabel(startedAt: string, nowMs = Date.now()): string {
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return '調査中';
  const diffMin = Math.max(0, Math.round((nowMs - startMs) / 60_000));
  if (diffMin < 1) return '開始したばかり';
  return `開始から約${diffMin}分`;
}

export function loadFreshnessFilterPref(): TrackFreshnessFilter {
  try {
    const raw = window.localStorage.getItem(FRESHNESS_FILTER_STORAGE_KEY);
    if (raw === '30d' || raw === '7d' || raw === 'all') return raw;
  } catch {
    // Ignore storage errors
  }
  return '30d';
}

export function saveFreshnessFilterPref(filter: TrackFreshnessFilter): void {
  try {
    window.localStorage.setItem(FRESHNESS_FILTER_STORAGE_KEY, filter);
  } catch {
    // Ignore storage errors
  }
}

export function loadShareLivePresencePref(): boolean {
  try {
    const raw = window.localStorage.getItem(SHARE_LIVE_PRESENCE_STORAGE_KEY);
    if (raw === 'false') return false;
  } catch {
    // Ignore storage errors
  }
  return true;
}

export function saveShareLivePresencePref(enabled: boolean): void {
  try {
    window.localStorage.setItem(SHARE_LIVE_PRESENCE_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}
