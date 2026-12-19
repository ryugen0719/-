import {
  QUANTITY_META,
  type LitterReport,
  type UserProfile,
} from '../types/litter';
import { generateAnonymousId } from './litterAnalytics';
import { formatWalkDistance, type WalkedTrack } from './walkedTracks';

export type RankingPeriod = 'week' | 'month' | 'all';
export type RankingMetric = 'overall' | 'reports' | 'distance' | 'activeDays';
export type RankingNameMode = 'nickname' | 'anonymous';

export const RANKING_SCORE_RULES = {
  perReport: 10,
  perPhotoBonus: 5,
  per100mWalked: 5,
  perActiveDay: 20,
} as const;

export const RANKING_PERIOD_LABELS: Record<RankingPeriod, string> = {
  week: '今週',
  month: '今月',
  all: '全期間',
};

export const RANKING_METRIC_META: Record<
  RankingMetric,
  { id: RankingMetric; label: string; shortLabel: string; unit: string }
> = {
  overall: { id: 'overall', label: '総合スコア', shortLabel: '総合', unit: 'pt' },
  reports: { id: 'reports', label: '記録件数', shortLabel: '件数', unit: '件' },
  distance: { id: 'distance', label: '歩いた距離', shortLabel: '距離', unit: 'm' },
  activeDays: { id: 'activeDays', label: '調査日数', shortLabel: '日数', unit: '日' },
};

export type BadgeId =
  | 'first_step'
  | 'walker_1km'
  | 'walker_5km'
  | 'photo_master'
  | 'waterway_guardian'
  | 'steady_3d'
  | 'watcher_7d'
  | 'report_expert';

export interface AchievementBadge {
  id: BadgeId;
  title: string;
  description: string;
  unlocked: boolean;
  currentValue: number;
  targetValue: number;
  progressPct: number;
  progressText: string;
}

export interface ScoreBreakdown {
  reportPoints: number;
  photoBonusPoints: number;
  distancePoints: number;
  activeDayPoints: number;
  total: number;
}

export interface RankingEntry {
  userId: string;
  displayName: string;
  anonymousId: string;
  rank: number;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  reportCount: number;
  photoReportCount: number;
  estimatedItems: number;
  walkedMeters: number;
  trackCount: number;
  activeDays: number;
  currentStreakDays: number;
  drainSpotCount: number;
  latestActivityMs: number;
  isCurrentUser: boolean;
  badges: AchievementBadge[];
  unlockedBadgeCount: number;
}

export interface NextRankGap {
  isRanked: boolean;
  isTopRank: boolean;
  currentRank: number | null;
  totalParticipants: number;
  targetRank: number | null;
  targetDisplayName: string | null;
  metric: RankingMetric;
  /** Positive gap required to tie/pass the next rank above (strictly > 0 when not top rank). */
  gapToPass: number;
  /** Positive margin ahead of 2nd place when current user is #1 alone. */
  leadOverNext: number;
  /** Concrete user-friendly Japanese guidance string. */
  summaryText: string;
  /** Secondary concrete action hint (e.g. "記録あと3件 または 600m歩行"). */
  actionHint: string;
}

export interface RankingComputationResult {
  period: RankingPeriod;
  metric: RankingMetric;
  entries: RankingEntry[];
  currentUserEntry: RankingEntry | null;
  nextRankGap: NextRankGap;
  allTimeCurrentUserBadges: AchievementBadge[];
  nextClosestBadge: AchievementBadge | null;
  excludedPrivateTrackCount: number;
  totals: {
    participants: number;
    reports: number;
    walkedMeters: number;
  };
}

/**
 * Computes the local calendar start timestamp (ms) for the requested period.
 * - 'week': Monday 00:00:00.000 of the current week (local time)
 * - 'month': 1st day 00:00:00.000 of the current month (local time)
 * - 'all': null (no lower bound)
 */
export function getPeriodStartMs(period: RankingPeriod, now: Date = new Date()): number | null {
  if (period === 'all') return null;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  if (period === 'month') {
    start.setDate(1);
    return start.getTime();
  }
  // Monday-based week start (Sun = 0 -> offset 6, Mon = 1 -> offset 0, ..., Sat = 6 -> offset 5)
  const dayOfWeek = start.getDay();
  const offsetToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  start.setDate(start.getDate() - offsetToMonday);
  return start.getTime();
}

function toLocalDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeStreakDays(dayKeys: Set<string>, now: Date): number {
  if (dayKeys.size === 0) return 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const todayKey = toLocalDateKey(cursor.getTime());
  if (!dayKeys.has(todayKey)) {
    // Allow streak to continue if user was active yesterday
    cursor.setDate(cursor.getDate() - 1);
    if (!dayKeys.has(toLocalDateKey(cursor.getTime()))) {
      return 0;
    }
  }
  let streak = 0;
  while (dayKeys.has(toLocalDateKey(cursor.getTime()))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function computeScoreBreakdown(stats: {
  reportCount: number;
  photoReportCount: number;
  walkedMeters: number;
  activeDays: number;
}): ScoreBreakdown {
  const reportPoints = stats.reportCount * RANKING_SCORE_RULES.perReport;
  const photoBonusPoints = stats.photoReportCount * RANKING_SCORE_RULES.perPhotoBonus;
  const distancePoints =
    Math.floor(Math.max(0, stats.walkedMeters) / 100) * RANKING_SCORE_RULES.per100mWalked;
  const activeDayPoints = stats.activeDays * RANKING_SCORE_RULES.perActiveDay;
  return {
    reportPoints,
    photoBonusPoints,
    distancePoints,
    activeDayPoints,
    total: reportPoints + photoBonusPoints + distancePoints + activeDayPoints,
  };
}

export function computeParticipantBadges(stats: {
  reportCount: number;
  photoReportCount: number;
  walkedMeters: number;
  trackCount: number;
  activeDays: number;
  drainSpotCount: number;
}): AchievementBadge[] {
  const totalActions = stats.reportCount + stats.trackCount;
  const make = (
    id: BadgeId,
    title: string,
    description: string,
    currentValue: number,
    targetValue: number,
    unitFormatter: (cur: number, target: number) => string,
  ): AchievementBadge => {
    const safeCur = Math.max(0, currentValue);
    const unlocked = safeCur >= targetValue;
    const progressPct = Math.min(100, Math.round((safeCur / targetValue) * 100));
    return {
      id,
      title,
      description,
      unlocked,
      currentValue: safeCur,
      targetValue,
      progressPct,
      progressText: unlocked ? '達成済' : unitFormatter(safeCur, targetValue),
    };
  };

  return [
    make(
      'first_step',
      'はじめの一歩',
      'ゴミ記録または歩行調査を1回以上行う',
      totalActions,
      1,
      (c, t) => `${c}/${t}回`,
    ),
    make(
      'walker_1km',
      '街の探索者',
      '通った道の累計距離 1km を達成',
      Math.round(stats.walkedMeters),
      1000,
      (c, t) => `${formatWalkDistance(c)} / ${formatWalkDistance(t)}`,
    ),
    make(
      'walker_5km',
      '健脚リサーチャー',
      '通った道の累計距離 5km を達成',
      Math.round(stats.walkedMeters),
      5000,
      (c, t) => `${formatWalkDistance(c)} / ${formatWalkDistance(t)}`,
    ),
    make(
      'photo_master',
      '写真記録マスター',
      '写真付きのゴミ記録を 10件 以上登録',
      stats.photoReportCount,
      10,
      (c, t) => `${c}/${t}件`,
    ),
    make(
      'waterway_guardian',
      '水辺の守り手',
      '排水溝・河川敷のゴミ記録を 5件 以上登録',
      stats.drainSpotCount,
      5,
      (c, t) => `${c}/${t}件`,
    ),
    make(
      'steady_3d',
      'コツコツ継続',
      '累計 3日 以上、調査や記録を行う',
      stats.activeDays,
      3,
      (c, t) => `${c}/${t}日`,
    ),
    make(
      'watcher_7d',
      '地域ウォッチャー',
      '累計 7日 以上、調査や記録を行う',
      stats.activeDays,
      7,
      (c, t) => `${c}/${t}日`,
    ),
    make(
      'report_expert',
      '記録エキスパート',
      '累計 20件 以上のゴミ記録を登録',
      stats.reportCount,
      20,
      (c, t) => `${c}/${t}件`,
    ),
  ];
}

export function getMetricValue(entry: RankingEntry, metric: RankingMetric): number {
  switch (metric) {
    case 'overall':
      return entry.score;
    case 'reports':
      return entry.reportCount;
    case 'distance':
      return Math.round(entry.walkedMeters);
    case 'activeDays':
      return entry.activeDays;
  }
}

export function formatRankingMetricValue(entry: RankingEntry, metric: RankingMetric): string {
  switch (metric) {
    case 'overall':
      return `${entry.score.toLocaleString()} pt`;
    case 'reports':
      return `${entry.reportCount.toLocaleString()} 件`;
    case 'distance':
      return formatWalkDistance(entry.walkedMeters);
    case 'activeDays':
      return `${entry.activeDays} 日`;
  }
}

export function resolveParticipantLabel(
  entry: Pick<RankingEntry, 'displayName' | 'anonymousId' | 'isCurrentUser'>,
  nameMode: RankingNameMode,
  currentUserPreferAnonymous = false,
): string {
  if (nameMode === 'anonymous') {
    return entry.anonymousId;
  }
  if (entry.isCurrentUser && currentUserPreferAnonymous) {
    return entry.anonymousId;
  }
  return entry.displayName || entry.anonymousId;
}

interface RawParticipantAccumulator {
  userId: string;
  displayName: string;
  displayNameUpdatedMs: number;
  anonymousId: string;
  reportCount: number;
  photoReportCount: number;
  estimatedItems: number;
  walkedMeters: number;
  trackCount: number;
  activeDayKeys: Set<string>;
  drainSpotCount: number;
  latestActivityMs: number;
}

function accumulateParticipants(
  reports: readonly LitterReport[],
  walkedTracks: readonly WalkedTrack[],
  cutoffMs: number | null,
  currentUserId: string,
  currentUserProfile: UserProfile | null,
): {
  map: Map<string, RawParticipantAccumulator>;
  excludedPrivateTrackCount: number;
} {
  const map = new Map<string, RawParticipantAccumulator>();
  let excludedPrivateTrackCount = 0;

  const ensure = (userId: string, fallbackName: string, fallbackAnon?: string) => {
    let acc = map.get(userId);
    if (!acc) {
      acc = {
        userId,
        displayName: fallbackName || '調査参加者',
        displayNameUpdatedMs: -1,
        anonymousId: fallbackAnon || generateAnonymousId(userId),
        reportCount: 0,
        photoReportCount: 0,
        estimatedItems: 0,
        walkedMeters: 0,
        trackCount: 0,
        activeDayKeys: new Set<string>(),
        drainSpotCount: 0,
        latestActivityMs: 0,
      };
      map.set(userId, acc);
    }
    return acc;
  };

  for (const r of reports) {
    if (r.status === 'archived') continue;
    const observedMs = Date.parse(r.observedAt || r.createdAt);
    if (Number.isNaN(observedMs)) continue;
    if (cutoffMs !== null && observedMs < cutoffMs) continue;

    const acc = ensure(r.userId, r.reporterDisplayName, r.anonymousReporterId);
    if (r.reporterDisplayName && observedMs >= acc.displayNameUpdatedMs) {
      acc.displayName = r.reporterDisplayName;
      acc.displayNameUpdatedMs = observedMs;
    }
    if (r.anonymousReporterId) {
      acc.anonymousId = r.anonymousReporterId;
    }
    acc.reportCount += 1;
    if (r.imageUrl) {
      acc.photoReportCount += 1;
    }
    const items =
      typeof r.count === 'number' && Number.isFinite(r.count) && r.count > 0
        ? r.count
        : QUANTITY_META[r.quantityLevel]?.midpoint ?? 1;
    acc.estimatedItems += items;
    if (
      r.nearDrain ||
      r.spotType === 'drain' ||
      r.spotType === 'riverbank' ||
      r.environment === 'river' ||
      r.environment === 'waterway'
    ) {
      acc.drainSpotCount += 1;
    }
    acc.activeDayKeys.add(toLocalDateKey(observedMs));
    if (observedMs > acc.latestActivityMs) {
      acc.latestActivityMs = observedMs;
    }
  }

  for (const t of walkedTracks) {
    const startMs = Date.parse(t.startedAt || t.createdAt);
    if (Number.isNaN(startMs)) continue;
    if (cutoffMs !== null && startMs < cutoffMs) continue;

    if (t.visibility === 'private') {
      if (t.userId === currentUserId) {
        excludedPrivateTrackCount += 1;
      }
      continue;
    }

    const acc = ensure(t.userId, t.recorderDisplayName);
    if (t.recorderDisplayName && startMs >= acc.displayNameUpdatedMs) {
      acc.displayName = t.recorderDisplayName;
      acc.displayNameUpdatedMs = startMs;
    }
    acc.walkedMeters += Math.max(0, Number(t.distanceMeters) || 0);
    acc.trackCount += 1;
    acc.activeDayKeys.add(toLocalDateKey(startMs));
    if (startMs > acc.latestActivityMs) {
      acc.latestActivityMs = startMs;
    }
  }

  // Keep current user's latest profile displayName & anonymousId synced on their row
  const self = map.get(currentUserId);
  if (self && currentUserProfile) {
    self.displayName = currentUserProfile.displayName || self.displayName;
    self.anonymousId = currentUserProfile.anonymousId || self.anonymousId;
  }

  return { map, excludedPrivateTrackCount };
}

function compareByMetric(a: RankingEntry, b: RankingEntry, metric: RankingMetric): number {
  const diff = getMetricValue(b, metric) - getMetricValue(a, metric);
  if (diff !== 0) return diff;
  if (b.score !== a.score) return b.score - a.score;
  if (b.reportCount !== a.reportCount) return b.reportCount - a.reportCount;
  if (Math.round(b.walkedMeters) !== Math.round(a.walkedMeters)) {
    return Math.round(b.walkedMeters) - Math.round(a.walkedMeters);
  }
  if (b.activeDays !== a.activeDays) return b.activeDays - a.activeDays;
  return b.latestActivityMs - a.latestActivityMs;
}

export function computeNextRankGap(
  entries: readonly RankingEntry[],
  currentUserId: string,
  metric: RankingMetric,
): NextRankGap {
  const totalParticipants = entries.length;
  const selfIdx = entries.findIndex((e) => e.userId === currentUserId);

  if (selfIdx === -1) {
    return {
      isRanked: false,
      isTopRank: false,
      currentRank: null,
      totalParticipants,
      targetRank: totalParticipants > 0 ? totalParticipants : 1,
      targetDisplayName: null,
      metric,
      gapToPass: 1,
      leadOverNext: 0,
      summaryText: 'この期間の記録がまだありません',
      actionHint: 'ゴミを1件記録するか道を歩くとランキングに参加できます',
    };
  }

  const self = entries[selfIdx];
  const selfVal = getMetricValue(self, metric);

  // Find the nearest entry strictly ahead in rank (higher primary metric value)
  let targetAbove: RankingEntry | null = null;
  for (let i = selfIdx - 1; i >= 0; i -= 1) {
    if (getMetricValue(entries[i], metric) > selfVal) {
      targetAbove = entries[i];
      break;
    }
  }

  if (!targetAbove) {
    // Current user is #1 (either solo or tied for 1st)
    const nextBelow = entries.find((e) => e.userId !== currentUserId && getMetricValue(e, metric) < selfVal);
    const tiedOthers = entries.filter(
      (e) => e.userId !== currentUserId && getMetricValue(e, metric) === selfVal,
    ).length;

    if (tiedOthers > 0) {
      return {
        isRanked: true,
        isTopRank: true,
        currentRank: 1,
        totalParticipants,
        targetRank: 1,
        targetDisplayName: null,
        metric,
        gapToPass: 1,
        leadOverNext: 0,
        summaryText: `現在 同率1位（全${totalParticipants}人）`,
        actionHint: 'あと1回の記録や歩行で単独トップに立てます',
      };
    }

    const lead = nextBelow ? selfVal - getMetricValue(nextBelow, metric) : 0;
    let leadLabel = '';
    if (nextBelow) {
      if (metric === 'overall') leadLabel = `2位と +${lead.toLocaleString()} pt 差`;
      else if (metric === 'reports') leadLabel = `2位と +${lead} 件差`;
      else if (metric === 'distance') leadLabel = `2位と +${formatWalkDistance(lead)} 差`;
      else leadLabel = `2位と +${lead} 日差`;
    }

    return {
      isRanked: true,
      isTopRank: true,
      currentRank: 1,
      totalParticipants,
      targetRank: null,
      targetDisplayName: null,
      metric,
      gapToPass: 0,
      leadOverNext: lead,
      summaryText: nextBelow ? `現在トップ！ ${leadLabel}` : '現在 1位をキープ中',
      actionHint: nextBelow
        ? 'このペースで調査を続けて首位をキープしましょう'
        : '調査を続けて実績バッジを増やしましょう',
    };
  }

  const targetVal = getMetricValue(targetAbove, metric);
  const diffToTie = Math.max(1, targetVal - selfVal);
  const gapToPass = diffToTie + 1;

  if (metric === 'overall') {
    const reportsNeeded = Math.ceil(gapToPass / RANKING_SCORE_RULES.perReport);
    const metersNeeded = Math.ceil(gapToPass / RANKING_SCORE_RULES.per100mWalked) * 100;
    return {
      isRanked: true,
      isTopRank: false,
      currentRank: self.rank,
      totalParticipants,
      targetRank: targetAbove.rank,
      targetDisplayName: targetAbove.displayName,
      metric,
      gapToPass,
      leadOverNext: 0,
      summaryText: `${targetAbove.rank}位まで あと ${gapToPass.toLocaleString()} pt`,
      actionHint: `記録あと${reportsNeeded}件 または ${formatWalkDistance(metersNeeded)}歩行で逆転`,
    };
  }

  if (metric === 'reports') {
    return {
      isRanked: true,
      isTopRank: false,
      currentRank: self.rank,
      totalParticipants,
      targetRank: targetAbove.rank,
      targetDisplayName: targetAbove.displayName,
      metric,
      gapToPass,
      leadOverNext: 0,
      summaryText: `${targetAbove.rank}位まで あと ${gapToPass} 件`,
      actionHint: `あと ${gapToPass} 件記録すると ${targetAbove.rank}位に上がります`,
    };
  }

  if (metric === 'distance') {
    return {
      isRanked: true,
      isTopRank: false,
      currentRank: self.rank,
      totalParticipants,
      targetRank: targetAbove.rank,
      targetDisplayName: targetAbove.displayName,
      metric,
      gapToPass,
      leadOverNext: 0,
      summaryText: `${targetAbove.rank}位まで あと ${formatWalkDistance(gapToPass)}`,
      actionHint: `あと ${formatWalkDistance(gapToPass)} 歩いて記録すると逆転`,
    };
  }

  return {
    isRanked: true,
    isTopRank: false,
    currentRank: self.rank,
    totalParticipants,
    targetRank: targetAbove.rank,
    targetDisplayName: targetAbove.displayName,
    metric,
    gapToPass,
    leadOverNext: 0,
    summaryText: `${targetAbove.rank}位まで あと ${gapToPass} 日`,
    actionHint: `別の日にもう ${gapToPass} 日調査すると順位が上がります`,
  };
}

export function computeCommunityRanking(input: {
  reports: readonly LitterReport[];
  walkedTracks: readonly WalkedTrack[];
  period: RankingPeriod;
  metric: RankingMetric;
  currentUserId: string;
  currentUserProfile: UserProfile | null;
  now?: Date;
}): RankingComputationResult {
  const now = input.now ?? new Date();
  const cutoffMs = getPeriodStartMs(input.period, now);

  // All-time stats for lifetime achievement badges
  const allTimeAcc = accumulateParticipants(
    input.reports,
    input.walkedTracks,
    null,
    input.currentUserId,
    input.currentUserProfile,
  );

  const periodAcc =
    cutoffMs === null
      ? allTimeAcc
      : accumulateParticipants(
          input.reports,
          input.walkedTracks,
          cutoffMs,
          input.currentUserId,
          input.currentUserProfile,
        );

  const entries: RankingEntry[] = [];
  let totalReports = 0;
  let totalWalkedMeters = 0;

  for (const acc of periodAcc.map.values()) {
    const activeDays = acc.activeDayKeys.size;
    const scoreBreakdown = computeScoreBreakdown({
      reportCount: acc.reportCount,
      photoReportCount: acc.photoReportCount,
      walkedMeters: acc.walkedMeters,
      activeDays,
    });

    const lifetime = allTimeAcc.map.get(acc.userId) ?? acc;
    const badges = computeParticipantBadges({
      reportCount: lifetime.reportCount,
      photoReportCount: lifetime.photoReportCount,
      walkedMeters: lifetime.walkedMeters,
      trackCount: lifetime.trackCount,
      activeDays: lifetime.activeDayKeys.size,
      drainSpotCount: lifetime.drainSpotCount,
    });

    const entry: RankingEntry = {
      userId: acc.userId,
      displayName: acc.displayName,
      anonymousId: acc.anonymousId,
      rank: 1,
      score: scoreBreakdown.total,
      scoreBreakdown,
      reportCount: acc.reportCount,
      photoReportCount: acc.photoReportCount,
      estimatedItems: acc.estimatedItems,
      walkedMeters: Math.round(acc.walkedMeters),
      trackCount: acc.trackCount,
      activeDays,
      currentStreakDays: computeStreakDays(lifetime.activeDayKeys, now),
      drainSpotCount: acc.drainSpotCount,
      latestActivityMs: acc.latestActivityMs,
      isCurrentUser: acc.userId === input.currentUserId,
      badges,
      unlockedBadgeCount: badges.filter((b) => b.unlocked).length,
    };

    // Exclude zero-activity entries in specific metric tabs only if they have 0 total activity
    if (entry.reportCount === 0 && entry.trackCount === 0) continue;

    totalReports += entry.reportCount;
    totalWalkedMeters += entry.walkedMeters;
    entries.push(entry);
  }

  entries.sort((a, b) => compareByMetric(a, b, input.metric));

  // Standard competition ranking (1, 2, 2, 4) based on the active primary metric
  for (let i = 0; i < entries.length; i += 1) {
    if (i === 0) {
      entries[i].rank = 1;
    } else {
      const prevVal = getMetricValue(entries[i - 1], input.metric);
      const curVal = getMetricValue(entries[i], input.metric);
      entries[i].rank = curVal === prevVal ? entries[i - 1].rank : i + 1;
    }
  }

  const currentUserEntry = entries.find((e) => e.isCurrentUser) ?? null;
  const nextRankGap = computeNextRankGap(entries, input.currentUserId, input.metric);

  const selfLifetime = allTimeAcc.map.get(input.currentUserId);
  const allTimeCurrentUserBadges = computeParticipantBadges({
    reportCount: selfLifetime?.reportCount ?? 0,
    photoReportCount: selfLifetime?.photoReportCount ?? 0,
    walkedMeters: selfLifetime?.walkedMeters ?? 0,
    trackCount: selfLifetime?.trackCount ?? 0,
    activeDays: selfLifetime?.activeDayKeys.size ?? 0,
    drainSpotCount: selfLifetime?.drainSpotCount ?? 0,
  });

  const lockedBadges = allTimeCurrentUserBadges
    .filter((b) => !b.unlocked)
    .sort((a, b) => b.progressPct - a.progressPct);
  const nextClosestBadge = lockedBadges[0] ?? null;

  return {
    period: input.period,
    metric: input.metric,
    entries,
    currentUserEntry,
    nextRankGap,
    allTimeCurrentUserBadges,
    nextClosestBadge,
    excludedPrivateTrackCount: periodAcc.excludedPrivateTrackCount,
    totals: {
      participants: entries.length,
      reports: totalReports,
      walkedMeters: totalWalkedMeters,
    },
  };
}
