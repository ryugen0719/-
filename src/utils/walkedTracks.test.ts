import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendGpsPointToDraft,
  computeTrackBounds,
  computeTrackDistanceMeters,
  createEmptyDraftTrack,
  findNearestStrokeIndex,
  flattenStrokesForFirestore,
  formatWalkDistance,
  hydrateStrokesFromFirestore,
  inferTrackRecordMode,
  simplifyStrokePoints,
  type WalkedStroke,
} from './walkedTracks';

test('appendGpsPointToDraft filters noise, teleports, and splits gaps cleanly', () => {
  let draft = createEmptyDraftTrack();
  const t0 = Date.UTC(2026, 11, 18, 9, 0, 0);

  // Poor accuracy (>55m) is rejected
  const badAcc = appendGpsPointToDraft(draft, {
    lat: 35.6895,
    lng: 139.6917,
    timestamp: t0,
    accuracy: 80,
  });
  assert.equal(badAcc.accepted, false);

  // First valid point starts stroke 0
  const p1 = appendGpsPointToDraft(draft, {
    lat: 35.6895,
    lng: 139.6917,
    timestamp: t0 + 1000,
    accuracy: 8,
  });
  assert.equal(p1.accepted, true);
  assert.equal(p1.draft.strokes.length, 1);
  draft = p1.draft;

  // Tiny jitter (<5m) is ignored
  const jitter = appendGpsPointToDraft(draft, {
    lat: 35.68951,
    lng: 139.69171,
    timestamp: t0 + 3000,
    accuracy: 8,
  });
  assert.equal(jitter.accepted, false);

  // Teleport spike (>25 m/s) is ignored
  const spike = appendGpsPointToDraft(draft, {
    lat: 35.695,
    lng: 139.695,
    timestamp: t0 + 4000,
    accuracy: 10,
  });
  assert.equal(spike.accepted, false);

  // Smooth walking step (~22m in 15s) appends to same stroke
  const p2 = appendGpsPointToDraft(draft, {
    lat: 35.6897,
    lng: 139.6917,
    timestamp: t0 + 16000,
    accuracy: 7,
  });
  assert.equal(p2.accepted, true);
  assert.equal(p2.draft.strokes.length, 1);
  assert.equal(p2.draft.strokes[0].points.length, 2);
  assert.ok(p2.addedMeters >= 18 && p2.addedMeters <= 26);
  draft = p2.draft;

  // Long pause (>180s) at another location starts a new disconnected stroke
  const p3 = appendGpsPointToDraft(draft, {
    lat: 35.6915,
    lng: 139.6925,
    timestamp: t0 + 260000,
    accuracy: 9,
  });
  assert.equal(p3.accepted, true);
  assert.equal(p3.draft.strokes.length, 2);
});

test('simplifyStrokePoints and Firestore flatten/hydrate preserve multi-stroke geometry within point budget', () => {
  // Straight line with 20 redundant intermediate points collapses to 2 endpoints
  const straight = Array.from({ length: 20 }, (_, i) => ({
    lat: 35.689 + i * 0.0001,
    lng: 139.691,
  }));
  const simplified = simplifyStrokePoints(straight, 4);
  assert.equal(simplified.length, 2);

  const strokes: WalkedStroke[] = [
    {
      id: 's1',
      source: 'gps',
      points: [
        { lat: 35.689, lng: 139.691 },
        { lat: 35.6895, lng: 139.691 },
        { lat: 35.6895, lng: 139.6918 },
      ],
    },
    {
      id: 's2',
      source: 'manual',
      points: [
        { lat: 35.6902, lng: 139.692 },
        { lat: 35.6908, lng: 139.6928 },
      ],
    },
  ];

  assert.equal(inferTrackRecordMode(strokes), 'mixed');
  assert.ok(computeTrackDistanceMeters(strokes) > 150);

  const flat = flattenStrokesForFirestore(strokes, 50);
  assert.ok(flat.length >= 5 && flat.length <= 50);

  const hydrated = hydrateStrokesFromFirestore(flat);
  assert.equal(hydrated.length, 2);
  assert.equal(hydrated[0].source, 'gps');
  assert.equal(hydrated[1].source, 'manual');
  assert.equal(hydrated[0].points.length, 3);
  assert.equal(hydrated[1].points.length, 2);

  const bounds = computeTrackBounds(hydrated);
  assert.ok(bounds);
  assert.ok(bounds.maxLat > bounds.minLat);
  assert.equal(formatWalkDistance(450), '450m');
  assert.equal(formatWalkDistance(1250), '1.25km');
});

test('findNearestStrokeIndex detects tapped stroke accurately for manual erase', () => {
  const strokes: WalkedStroke[] = [
    {
      id: 'south',
      source: 'manual',
      points: [
        { lat: 35.689, lng: 139.691 },
        { lat: 35.689, lng: 139.692 },
      ],
    },
    {
      id: 'north',
      source: 'gps',
      points: [
        { lat: 35.691, lng: 139.691 },
        { lat: 35.691, lng: 139.692 },
      ],
    },
  ];

  assert.equal(findNearestStrokeIndex(strokes, { lat: 35.68905, lng: 139.6915 }, 25), 0);
  assert.equal(findNearestStrokeIndex(strokes, { lat: 35.69102, lng: 139.6914 }, 25), 1);
  assert.equal(findNearestStrokeIndex(strokes, { lat: 35.695, lng: 139.695 }, 25), -1);
});
