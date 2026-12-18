import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTeamSegmentAction,
  autoSplitSegmentsAcrossMembers,
  computeTeamMemberStats,
  createInitialSegmentStates,
  generateRoomCode,
  mergeTeamReports,
  normalizeRoomCode,
  pickMemberColor,
  selectNextSegmentForMember,
  type TeamMember,
  type TeamSurveyRoom,
} from './teamSurvey';
import type { SurveyCoveragePlan } from './surveyCoveragePlanner';
import type { LitterReport } from '../types/litter';

function makePlan(lengths: number[]): SurveyCoveragePlan {
  const segments = lengths.map((len, idx) => ({
    id: `seg-${idx + 1}`,
    name: `通り ${idx + 1}`,
    highway: 'residential',
    points: [
      { lat: 35.61 + idx * 0.0005, lng: 139.62 },
      { lat: 35.61 + (idx + 1) * 0.0005, lng: 139.62 },
    ],
    lengthMeters: len,
    midpoint: { lat: 35.61 + (idx + 0.5) * 0.0005, lng: 139.62 },
    orderIndex: idx + 1,
    bearingLabel: '北',
    visited: false,
  }));
  const totalLengthMeters = lengths.reduce((a, b) => a + b, 0);
  return {
    id: 'plan-test',
    name: '駅前テスト範囲',
    boundary: { mode: 'radius', center: { lat: 35.6138, lng: 139.6285 }, radiusMeters: 250 },
    source: 'osm_roads',
    segments,
    totalLengthMeters,
    estimatedWalkMinutes: Math.max(3, Math.round(totalLengthMeters / 50)),
    createdAt: '2026-12-18T00:00:00.000Z',
  };
}

function makeMember(id: string, name: string, isHost: boolean, index: number): TeamMember {
  return {
    memberId: id,
    displayName: name,
    color: pickMemberColor(index),
    isHost,
    online: true,
    joinedAt: `2026-12-18T00:0${index}:00.000Z`,
    lastActiveAt: `2026-12-18T00:0${index}:00.000Z`,
  };
}

function makeRoom(lengths: number[], members: TeamMember[]): TeamSurveyRoom {
  const plan = makePlan(lengths);
  return {
    code: 'MT4K9P',
    name: plan.name,
    hostMemberId: members[0].memberId,
    divisionMode: 'free_claim',
    plan,
    members,
    segmentStates: createInitialSegmentStates(plan, members[0].memberId, members[0].displayName),
    sharedReports: [],
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  };
}

test('generateRoomCode and normalizeRoomCode produce valid 6-char codes and strip formatting', () => {
  const code = generateRoomCode();
  assert.equal(code.length, 6);
  assert.equal(normalizeRoomCode(code), code);
  assert.equal(normalizeRoomCode(' mt-4k9p '), 'MT4K9P');
  assert.equal(normalizeRoomCode('short'), null);
  assert.equal(normalizeRoomCode('TOO_LONG_999'), null);
});

test('autoSplitSegmentsAcrossMembers divides unvisited streets contiguously and fairly across teammates', () => {
  const plan = makePlan([100, 100, 100, 100, 100, 100]);
  const members = [
    makeMember('m1', '田中', true, 0),
    makeMember('m2', '佐藤', false, 1),
    makeMember('m3', '鈴木', false, 2),
  ];
  const initial = createInitialSegmentStates(plan);
  const split = autoSplitSegmentsAcrossMembers(plan, initial, members);

  const byMember = new Map<string, string[]>();
  for (const seg of plan.segments) {
    const owner = split[seg.id].assignedMemberId;
    assert.ok(owner, `segment ${seg.id} must be assigned`);
    byMember.set(owner, [...(byMember.get(owner) ?? []), seg.id]);
  }

  // Each of 3 members gets 2 contiguous segments (200m each)
  assert.deepEqual(byMember.get('m1'), ['seg-1', 'seg-2']);
  assert.deepEqual(byMember.get('m2'), ['seg-3', 'seg-4']);
  assert.deepEqual(byMember.get('m3'), ['seg-5', 'seg-6']);
});

test('autoSplitSegmentsAcrossMembers preserves already-visited segments and redistributes only remaining streets', () => {
  const members = [makeMember('m1', '田中', true, 0), makeMember('m2', '佐藤', false, 1)];
  let room = makeRoom([100, 100, 100, 100], members);

  // Member 1 completes seg-1
  room = applyTeamSegmentAction(room, {
    type: 'complete',
    segmentId: 'seg-1',
    memberId: 'm1',
    nowIso: '2026-12-18T01:00:00.000Z',
  });
  assert.equal(room.segmentStates['seg-1'].visited, true);
  assert.equal(room.segmentStates['seg-1'].visitedByMemberId, 'm1');

  // Auto-split remaining 3 segments across m1 and m2
  room = applyTeamSegmentAction(room, { type: 'auto_split' });
  assert.equal(room.segmentStates['seg-1'].visited, true);
  assert.equal(room.segmentStates['seg-1'].visitedByName, '田中');
  assert.equal(room.divisionMode, 'auto_split');

  // Next segment for m1 should be one of m1's assigned segments, and m2's should be distinct
  const nextM1 = selectNextSegmentForMember(room.plan, room.segmentStates, 'm1');
  const nextM2 = selectNextSegmentForMember(room.plan, room.segmentStates, 'm2');
  assert.ok(nextM1.segment);
  assert.ok(nextM2.segment);
  assert.notEqual(nextM1.segment.id, nextM2.segment.id);
  assert.equal(nextM1.isOwnAssignment, true);
  assert.equal(nextM2.isOwnAssignment, true);
});

test('selectNextSegmentForMember falls back to helping teammates once own segments are done', () => {
  const members = [makeMember('m1', '田中', true, 0), makeMember('m2', '佐藤', false, 1)];
  let room = makeRoom([100, 100], members);
  room = applyTeamSegmentAction(room, { type: 'auto_split' });

  // m1 completes seg-1 (m1's only assigned segment)
  room = applyTeamSegmentAction(room, {
    type: 'complete',
    segmentId: 'seg-1',
    memberId: 'm1',
  });

  const nextForM1 = selectNextSegmentForMember(room.plan, room.segmentStates, 'm1');
  assert.equal(nextForM1.segment?.id, 'seg-2');
  assert.equal(nextForM1.isHelpingTeammate, true);
});

test('computeTeamMemberStats and mergeTeamReports aggregate completions and deduplicate reports', () => {
  const members = [makeMember('m1', '田中', true, 0), makeMember('m2', '佐藤', false, 1)];
  let room = makeRoom([80, 120, 90], members);
  room = applyTeamSegmentAction(room, { type: 'auto_split' });
  room = applyTeamSegmentAction(room, { type: 'complete', segmentId: 'seg-1', memberId: 'm1' });
  room = applyTeamSegmentAction(room, { type: 'complete', segmentId: 'seg-3', memberId: 'm2' });

  const repA: LitterReport = {
    id: 'rep-1',
    userId: 'm1',
    anonymousReporterId: 'SURV-M1',
    reporterDisplayName: '田中',
    latitude: 35.611,
    longitude: 139.62,
    category: 'pet_bottle',
    count: 2,
    quantityLevel: 'low',
    countType: 'measured',
    condition: 'scattered',
    environment: 'road',
    spotType: 'drain',
    areaId: 'area-1',
    comment: '',
    observedAt: '2026-12-18T02:00:00.000Z',
    createdAt: '2026-12-18T02:00:00.000Z',
    updatedAt: '2026-12-18T02:00:00.000Z',
    status: 'published',
    revisionCount: 0,
  };

  room = { ...room, sharedReports: [repA] };

  // Deduplicates when repA is in both base and sharedReports
  const merged = mergeTeamReports([repA], room.sharedReports);
  assert.equal(merged.length, 1);

  const stats = computeTeamMemberStats(room, [repA]);
  const s1 = stats.find((s) => s.memberId === 'm1');
  const s2 = stats.find((s) => s.memberId === 'm2');
  assert.equal(s1?.completedSegments, 1);
  assert.equal(s1?.completedMeters, 80);
  assert.equal(s1?.reportCount, 1);
  assert.equal(s2?.completedSegments, 1);
  assert.equal(s2?.completedMeters, 90);
  assert.equal(s2?.reportCount, 0);
});

test('applyTeamSegmentAction handles skip, unskip, and clean-reason completion cleanly', () => {
  const members = [makeMember('m1', '田中', true, 0), makeMember('m2', '佐藤', false, 1)];
  let room = makeRoom([100, 100, 100], members);
  room = applyTeamSegmentAction(room, { type: 'auto_split' });

  // m1 skips seg-1 due to construction -> skipped synced to plan and excluded from next selection
  room = applyTeamSegmentAction(room, {
    type: 'skip',
    segmentId: 'seg-1',
    memberId: 'm1',
    reason: 'construction',
    nowIso: '2026-12-18T03:00:00.000Z',
  });
  assert.equal(room.segmentStates['seg-1'].skipped, true);
  assert.equal(room.segmentStates['seg-1'].skipReason, 'construction');
  assert.equal(room.plan.segments[0].skipped, true);

  const nextAfterSkip = selectNextSegmentForMember(room.plan, room.segmentStates, 'm1');
  assert.notEqual(nextAfterSkip.segment?.id, 'seg-1');

  // Unskipping restores seg-1 as available
  room = applyTeamSegmentAction(room, {
    type: 'unskip',
    segmentId: 'seg-1',
    memberId: 'm1',
  });
  assert.equal(room.segmentStates['seg-1'].skipped, false);
  assert.equal(room.plan.segments[0].skipped, false);

  // Completing with cleanReasonTag and cleanNote persists metadata on segmentState and merged plan
  room = applyTeamSegmentAction(room, {
    type: 'complete',
    segmentId: 'seg-2',
    memberId: 'm2',
    cleanReasonTag: 'recent_cleanup',
    cleanNote: '町内会清掃直後できれい',
  });
  assert.equal(room.segmentStates['seg-2'].visited, true);
  assert.equal(room.segmentStates['seg-2'].cleanReasonTag, 'recent_cleanup');
  assert.equal(room.plan.segments[1].cleanReasonTag, 'recent_cleanup');
  assert.equal(room.plan.segments[1].cleanNote, '町内会清掃直後できれい');
});

test('applyTeamSegmentAction expand_segments appends new streets without resetting team completions', () => {
  const members = [makeMember('m1', '田中', true, 0), makeMember('m2', '佐藤', false, 1)];
  let room = makeRoom([100, 100], members);
  room = applyTeamSegmentAction(room, {
    type: 'complete',
    segmentId: 'seg-1',
    memberId: 'm1',
  });

  const extraPlan = {
    ...room.plan,
    id: 'extra-plan',
    segments: [
      // Duplicate of seg-1
      room.plan.segments[0],
      // New far segment
      {
        id: 'seg-new-1',
        name: '拡張先通り',
        highway: 'residential',
        points: [
          { lat: 35.695, lng: 139.698 },
          { lat: 35.695, lng: 139.699 },
        ],
        lengthMeters: 90,
        midpoint: { lat: 35.695, lng: 139.6985 },
        orderIndex: 1,
        bearingLabel: '東',
        visited: false,
      },
    ],
  };

  room = applyTeamSegmentAction(room, {
    type: 'expand_segments',
    incomingPlan: extraPlan,
  });

  assert.equal(room.plan.segments.length, 3);
  assert.equal(room.segmentStates['seg-1'].visited, true);
  assert.equal(room.segmentStates['seg-1'].visitedByMemberId, 'm1');
  assert.equal(room.segmentStates['seg-new-1'].visited, false);
});
