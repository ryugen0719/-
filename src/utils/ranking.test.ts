import test from 'node:test';
import assert from 'node:assert/strict';
import type { LitterReport, UserProfile } from '../types/litter';
import type { WalkedTrack } from './walkedTracks';
import {
  computeCommunityRanking,
  computeParticipantBadges,
  computeScoreBreakdown,
  getPeriodStartMs,
  resolveParticipantLabel,
} from './ranking';

function makeReport(overrides: Partial<LitterReport>): LitterReport {
  return {
    id: overrides.id ?? 'rep-1',
    userId: overrides.userId ?? 'user-a',
    anonymousReporterId: overrides.anonymousReporterId ?? 'SURV-AAAA',
    reporterDisplayName: overrides.reporterDisplayName ?? 'アリス',
    latitude: 35.68,
    longitude: 139.76,
    category: 'pet_bottle',
    count: 2,
    quantityLevel: 'low',
    countType: 'measured',
    condition: 'scattered',
    environment: 'road',
    spotType: 'roadside',
    areaId: 'area-1',
    comment: '',
    observedAt: '2026-12-18T10:00:00.000Z',
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
    status: 'published',
    revisionCount: 0,
    ...overrides,
  };
}

function makeTrack(overrides: Partial<WalkedTrack>): WalkedTrack {
  return {
    id: overrides.id ?? 'trk-1',
    userId: overrides.userId ?? 'user-a',
    recorderDisplayName: overrides.recorderDisplayName ?? 'アリス',
    title: '朝の調査',
    startedAt: '2026-12-18T09:00:00.000Z',
    endedAt: '2026-12-18T09:20:00.000Z',
    durationMinutes: 20,
    distanceMeters: 600,
    recordMode: 'gps',
    visibility: 'shared',
    strokes: [
      {
        id: 'stroke-1',
        source: 'gps',
        points: [
          { lat: 35.68, lng: 139.76 },
          { lat: 35.685, lng: 139.765 },
        ],
      },
    ],
    createdAt: '2026-12-18T09:20:00.000Z',
    updatedAt: '2026-12-18T09:20:00.000Z',
    ...overrides,
  };
}

test('computeScoreBreakdown follows transparent citizen-science point formula', () => {
  const b = computeScoreBreakdown({
    reportCount: 3,
    photoReportCount: 2,
    walkedMeters: 650,
    activeDays: 2,
  });
  // 3*10 + 2*5 + floor(650/100)*5 + 2*20 = 30 + 10 + 30 + 40 = 110
  assert.equal(b.reportPoints, 30);
  assert.equal(b.photoBonusPoints, 10);
  assert.equal(b.distancePoints, 30);
  assert.equal(b.activeDayPoints, 40);
  assert.equal(b.total, 110);
});

test('getPeriodStartMs calculates Monday-start week and 1st-of-month boundaries', () => {
  // Friday Dec 18, 2026
  const now = new Date(2026, 11, 18, 15, 30, 0);
  const weekStart = getPeriodStartMs('week', now);
  const monthStart = getPeriodStartMs('month', now);
  const allStart = getPeriodStartMs('all', now);

  assert.equal(allStart, null);
  assert.notEqual(weekStart, null);
  assert.notEqual(monthStart, null);
  assert.equal(new Date(weekStart!).getDay(), 1); // Monday
  assert.equal(new Date(weekStart!).getDate(), 14); // Dec 14, 2026
  assert.equal(new Date(monthStart!).getDate(), 1); // Dec 1, 2026
});

test('computeCommunityRanking ranks participants across overall, reports, distance, and activeDays with next-rank gaps', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');
  const reports: LitterReport[] = [
    // User A: 2 reports (1 photo) on 2 days = 20 + 5 + 40 = 65 pt (+ 600m track -> +30 = 95 pt)
    makeReport({
      id: 'r1',
      userId: 'user-a',
      reporterDisplayName: 'アリス',
      anonymousReporterId: 'SURV-ALIC',
      imageUrl: 'https://example.com/a.jpg',
      observedAt: '2026-12-18T08:00:00.000Z',
    }),
    makeReport({
      id: 'r2',
      userId: 'user-a',
      reporterDisplayName: 'アリス',
      anonymousReporterId: 'SURV-ALIC',
      observedAt: '2026-12-17T08:00:00.000Z',
    }),
    // User B: 1 report (no photo) on 1 day = 10 + 20 = 30 pt (+ 1500m track -> +75 = 105 pt)
    makeReport({
      id: 'r3',
      userId: 'user-b',
      reporterDisplayName: 'ボブ',
      anonymousReporterId: 'SURV-BOBB',
      observedAt: '2026-12-18T09:00:00.000Z',
    }),
    // Archived report should be ignored
    makeReport({
      id: 'r-arch',
      userId: 'user-b',
      status: 'archived',
      observedAt: '2026-12-18T09:30:00.000Z',
    }),
  ];

  const tracks: WalkedTrack[] = [
    makeTrack({
      id: 't1',
      userId: 'user-a',
      recorderDisplayName: 'アリス',
      distanceMeters: 600,
      startedAt: '2026-12-18T07:00:00.000Z',
    }),
    makeTrack({
      id: 't2',
      userId: 'user-b',
      recorderDisplayName: 'ボブ',
      distanceMeters: 1500,
      startedAt: '2026-12-18T07:30:00.000Z',
    }),
    // Private track of user-a should be excluded from public ranking and counted
    makeTrack({
      id: 't-priv',
      userId: 'user-a',
      recorderDisplayName: 'アリス',
      distanceMeters: 900,
      visibility: 'private',
      startedAt: '2026-12-18T06:00:00.000Z',
    }),
  ];

  const profileA: UserProfile = {
    uid: 'user-a',
    displayName: 'アリス',
    anonymousId: 'SURV-ALIC',
    role: 'participant',
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  const overall = computeCommunityRanking({
    reports,
    walkedTracks: tracks,
    period: 'week',
    metric: 'overall',
    currentUserId: 'user-a',
    currentUserProfile: profileA,
    now,
  });

  assert.equal(overall.entries.length, 2);
  assert.equal(overall.entries[0].userId, 'user-b');
  assert.equal(overall.entries[0].score, 105);
  assert.equal(overall.entries[0].rank, 1);
  assert.equal(overall.entries[1].userId, 'user-a');
  assert.equal(overall.entries[1].score, 95);
  assert.equal(overall.entries[1].rank, 2);
  assert.equal(overall.excludedPrivateTrackCount, 1);
  assert.equal(overall.nextRankGap.isTopRank, false);
  assert.equal(overall.nextRankGap.gapToPass, 11); // 105 - 95 + 1 = 11 pt

  // Switch metric to reports: user-a should now be #1
  const byReports = computeCommunityRanking({
    reports,
    walkedTracks: tracks,
    period: 'week',
    metric: 'reports',
    currentUserId: 'user-a',
    currentUserProfile: profileA,
    now,
  });
  assert.equal(byReports.entries[0].userId, 'user-a');
  assert.equal(byReports.nextRankGap.isTopRank, true);
  assert.equal(byReports.nextRankGap.leadOverNext, 1);
});

test('computeParticipantBadges and resolveParticipantLabel handle milestones and anonymous preference', () => {
  const badges = computeParticipantBadges({
    reportCount: 12,
    photoReportCount: 10,
    walkedMeters: 1250,
    trackCount: 3,
    activeDays: 4,
    drainSpotCount: 5,
  });

  const unlockedIds = badges.filter((b) => b.unlocked).map((b) => b.id);
  assert.deepEqual(unlockedIds, [
    'first_step',
    'walker_1km',
    'photo_master',
    'waterway_guardian',
    'steady_3d',
  ]);

  const entry = { displayName: 'たろう', anonymousId: 'SURV-1234', isCurrentUser: true };
  assert.equal(resolveParticipantLabel(entry, 'nickname', false), 'たろう');
  assert.equal(resolveParticipantLabel(entry, 'anonymous', false), 'SURV-1234');
  assert.equal(resolveParticipantLabel(entry, 'nickname', true), 'SURV-1234');
});
