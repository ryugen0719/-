import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACTIVE_SURVEY_STALE_MS,
  classifyTrackFreshness,
  detectSurveyOverlap,
  extractRecentTrailPoints,
  filterFreshActiveSurveys,
  formatRelativeFreshnessLabel,
  getFreshnessLineStyle,
  LIVE_PRESENCE_HEARTBEAT_MS,
  matchesFreshnessFilter,
  shouldPublishPresenceUpdate,
  type ActiveSurveyPresence,
} from './surveyOverlap';
import type { WalkedTrack } from './walkedTracks';

const BASE_NOW = Date.parse('2026-12-18T12:00:00.000Z');
const MS_DAY = 86_400_000;

function makeTrack(
  id: string,
  daysAgo: number,
  options?: { userId?: string; displayName?: string; lat?: number; lng?: number },
): WalkedTrack {
  const iso = new Date(BASE_NOW - daysAgo * MS_DAY).toISOString();
  const lat = options?.lat ?? 35.6138;
  const lng = options?.lng ?? 139.6285;
  return {
    id,
    userId: options?.userId ?? 'other-user',
    recorderDisplayName: options?.displayName ?? '田中',
    title: `調査 ${id}`,
    startedAt: iso,
    endedAt: iso,
    durationMinutes: 15,
    distanceMeters: 120,
    recordMode: 'gps',
    visibility: 'shared',
    strokes: [
      {
        id: 's1',
        source: 'gps',
        points: [
          { lat, lng },
          { lat, lng: lng + 0.0012 }, // ~108m east
        ],
      },
    ],
    createdAt: iso,
    updatedAt: iso,
    source: 'cloud',
  };
}

function makeLiveSurvey(
  userId: string,
  displayName: string,
  minutesAgo: number,
  lat: number,
  lng: number,
): ActiveSurveyPresence {
  const updatedIso = new Date(BASE_NOW - minutesAgo * 60_000).toISOString();
  return {
    userId,
    displayName,
    status: 'active',
    latitude: lat,
    longitude: lng,
    recentTrail: [
      { lat, lng: lng - 0.0003 },
      { lat, lng },
    ],
    startedAt: new Date(BASE_NOW - (minutesAgo + 8) * 60_000).toISOString(),
    updatedAt: updatedIso,
  };
}

test('classifyTrackFreshness respects 0-3d fresh, 4-30d monthly, 31d+ stale boundaries', () => {
  assert.equal(classifyTrackFreshness(makeTrack('t0', 0), BASE_NOW), 'fresh');
  assert.equal(classifyTrackFreshness(makeTrack('t3', 3), BASE_NOW), 'fresh');
  assert.equal(classifyTrackFreshness(makeTrack('t4', 3.1), BASE_NOW), 'monthly');
  assert.equal(classifyTrackFreshness(makeTrack('t30', 30), BASE_NOW), 'monthly');
  assert.equal(classifyTrackFreshness(makeTrack('t31', 30.2), BASE_NOW), 'stale');

  assert.equal(getFreshnessLineStyle('fresh').dashArray, undefined);
  assert.equal(getFreshnessLineStyle('stale').dashArray, '6 8');
  assert.equal(formatRelativeFreshnessLabel(0.2), '今日');
  assert.equal(formatRelativeFreshnessLabel(1.5), '昨日');
  assert.equal(formatRelativeFreshnessLabel(14.3), '14日前');
  assert.equal(formatRelativeFreshnessLabel(35.1), '35日前（再調査目安）');
});

test('matchesFreshnessFilter filters 7d, 30d, and all cleanly', () => {
  const t2 = makeTrack('t2', 2);
  const t12 = makeTrack('t12', 12);
  const t45 = makeTrack('t45', 45);

  assert.equal(matchesFreshnessFilter(t2, '7d', BASE_NOW), true);
  assert.equal(matchesFreshnessFilter(t12, '7d', BASE_NOW), false);
  assert.equal(matchesFreshnessFilter(t12, '30d', BASE_NOW), true);
  assert.equal(matchesFreshnessFilter(t45, '30d', BASE_NOW), false);
  assert.equal(matchesFreshnessFilter(t45, 'all', BASE_NOW), true);
});

test('filterFreshActiveSurveys drops stale (>15min) entries and excludes self', () => {
  const activeOther = makeLiveSurvey('u2', '佐藤', 4, 35.6138, 139.6285);
  const staleOther = makeLiveSurvey(
    'u3',
    '古い調査員',
    ACTIVE_SURVEY_STALE_MS / 60_000 + 2,
    35.6138,
    139.6285,
  );
  const activeSelf = makeLiveSurvey('me', '自分', 1, 35.6138, 139.6285);

  const visible = filterFreshActiveSurveys([activeOther, staleOther, activeSelf], 'me', BASE_NOW);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].userId, 'u2');
});

test('shouldPublishPresenceUpdate throttles by time (25s) or distance (35m)', () => {
  const p0 = { lat: 35.6138, lng: 139.6285 };
  assert.equal(shouldPublishPresenceUpdate(null, p0, BASE_NOW), true);
  // 5 seconds later, moved only ~9m -> skip
  assert.equal(
    shouldPublishPresenceUpdate(
      { point: p0, sentAtMs: BASE_NOW },
      { lat: 35.6138, lng: 139.6286 },
      BASE_NOW + 5000,
    ),
    false,
  );
  // 26 seconds later, stationary -> publish heartbeat
  assert.equal(
    shouldPublishPresenceUpdate(
      { point: p0, sentAtMs: BASE_NOW },
      p0,
      BASE_NOW + LIVE_PRESENCE_HEARTBEAT_MS + 1000,
    ),
    true,
  );
  // 4 seconds later, moved ~55m -> publish immediately
  assert.equal(
    shouldPublishPresenceUpdate(
      { point: p0, sentAtMs: BASE_NOW },
      { lat: 35.6143, lng: 139.6285 },
      BASE_NOW + 4000,
    ),
    true,
  );
});

test('extractRecentTrailPoints caps array length to 15 points', () => {
  const pts = Array.from({ length: 24 }, (_, idx) => ({
    lat: 35.6138 + idx * 0.0001,
    lng: 139.6285,
  }));
  const trail = extractRecentTrailPoints([{ id: 's1', source: 'gps', points: pts }], null, 15);
  assert.equal(trail.length, 15);
  assert.equal(trail[trail.length - 1].lat, 35.6161);
});

test('detectSurveyOverlap prioritizes live surveyor > fresh track (0-3d) > monthly track (4-30d) and respects dismissals', () => {
  const point = { lat: 35.61385, lng: 139.6290 }; // ~5m north of the test road segment
  const freshTrack = makeTrack('t-fresh', 1, { userId: 'u2', displayName: '佐藤' });
  const monthlyTrack = makeTrack('t-month', 15, { userId: 'u3', displayName: '鈴木' });
  const staleTrack = makeTrack('t-stale', 45, { userId: 'u4', displayName: '高橋' });
  const live = makeLiveSurvey('u5', '山本', 2, 35.6143, 139.6290); // ~50m north

  // 1. Live surveyor wins first
  const hit1 = detectSurveyOverlap({
    point,
    tracks: [freshTrack, monthlyTrack, staleTrack],
    activeSurveys: [live],
    currentUserId: 'me',
    nowMs: BASE_NOW,
  });
  assert.equal(hit1?.kind, 'live_surveyor');
  assert.equal(hit1?.id, 'live:u5');

  // 2. Dismissing live surveyor falls through to fresh track
  const hit2 = detectSurveyOverlap({
    point,
    tracks: [freshTrack, monthlyTrack, staleTrack],
    activeSurveys: [live],
    currentUserId: 'me',
    nowMs: BASE_NOW,
    dismissedIds: new Set(['live:u5']),
  });
  assert.equal(hit2?.kind, 'recent_track');
  assert.equal(hit2?.id, 'track:t-fresh');
  assert.match(hit2?.title ?? '', /佐藤さんが昨日/);

  // 3. Dismissing fresh track falls through to monthly track
  const hit3 = detectSurveyOverlap({
    point,
    tracks: [freshTrack, monthlyTrack, staleTrack],
    activeSurveys: [live],
    currentUserId: 'me',
    nowMs: BASE_NOW,
    dismissedIds: new Set(['live:u5', 'track:t-fresh']),
  });
  assert.equal(hit3?.kind, 'monthly_track');
  assert.equal(hit3?.id, 'track:t-month');

  // 4. Stale (>30d) track alone produces NO alert
  const hit4 = detectSurveyOverlap({
    point,
    tracks: [staleTrack],
    activeSurveys: [],
    currentUserId: 'me',
    nowMs: BASE_NOW,
  });
  assert.equal(hit4, null);
});
