import { useMemo, useRef, useState } from 'react';
import {
  Award,
  CalendarDays,
  Camera,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  EyeOff,
  Flame,
  Footprints,
  Info,
  LogIn,
  Medal,
  PlusCircle,
  Sparkles,
  Target,
  Trophy,
  Waves,
} from 'lucide-react';
import type { LitterReport, UserProfile } from '../types/litter';
import { formatWalkDistance, type WalkedTrack } from '../utils/walkedTracks';
import {
  computeCommunityRanking,
  formatRankingMetricValue,
  RANKING_METRIC_META,
  RANKING_PERIOD_LABELS,
  RANKING_SCORE_RULES,
  resolveParticipantLabel,
  type AchievementBadge,
  type BadgeId,
  type RankingEntry,
  type RankingMetric,
  type RankingNameMode,
  type RankingPeriod,
} from '../utils/ranking';

const PERIOD_OPTIONS: RankingPeriod[] = ['week', 'month', 'all'];
const METRIC_OPTIONS: RankingMetric[] = ['overall', 'reports', 'distance', 'activeDays'];

function BadgeIcon({ id, className }: { id: BadgeId; className?: string }) {
  switch (id) {
    case 'first_step':
      return <Sparkles className={className} aria-hidden="true" />;
    case 'walker_1km':
      return <Footprints className={className} aria-hidden="true" />;
    case 'walker_5km':
      return <Compass className={className} aria-hidden="true" />;
    case 'photo_master':
      return <Camera className={className} aria-hidden="true" />;
    case 'waterway_guardian':
      return <Waves className={className} aria-hidden="true" />;
    case 'steady_3d':
      return <CalendarDays className={className} aria-hidden="true" />;
    case 'watcher_7d':
      return <Flame className={className} aria-hidden="true" />;
    case 'report_expert':
      return <Award className={className} aria-hidden="true" />;
  }
}

function getRankTone(rank: number): {
  surface: string;
  badgeBg: string;
  badgeText: string;
  label: string;
} {
  if (rank === 1) {
    return {
      surface: 'bg-amber-50/60 border-amber-300/80',
      badgeBg: 'bg-amber-500 text-white',
      badgeText: 'text-amber-800',
      label: '1位',
    };
  }
  if (rank === 2) {
    return {
      surface: 'bg-slate-50 border-slate-300',
      badgeBg: 'bg-slate-600 text-white',
      badgeText: 'text-slate-700',
      label: '2位',
    };
  }
  return {
    surface: 'bg-orange-50/40 border-orange-200/90',
    badgeBg: 'bg-orange-700 text-white',
    badgeText: 'text-orange-800',
    label: '3位',
  };
}

export interface RankingPanelProps {
  reports: LitterReport[];
  walkedTracks: WalkedTrack[];
  currentUserId: string;
  currentUserProfile: UserProfile | null;
  isSignedIn: boolean;
  onSignIn?: () => Promise<void>;
  onNavigateRegister?: () => void;
  onStartSurvey?: () => void;
  defaultPeriod?: RankingPeriod;
}

export function RankingPanel({
  reports,
  walkedTracks,
  currentUserId,
  currentUserProfile,
  isSignedIn,
  onSignIn,
  onNavigateRegister,
  onStartSurvey,
  defaultPeriod = 'month',
}: RankingPanelProps) {
  const [period, setPeriod] = useState<RankingPeriod>(defaultPeriod);
  const [metric, setMetric] = useState<RankingMetric>('overall');
  const [nameMode, setNameMode] = useState<RankingNameMode>(
    currentUserProfile?.preferAnonymousRanking ? 'anonymous' : 'nickname',
  );
  const [showFormula, setShowFormula] = useState(false);
  const [highlightMyRow, setHighlightMyRow] = useState(false);

  const myRowRef = useRef<HTMLLIElement | null>(null);

  const ranking = useMemo(
    () =>
      computeCommunityRanking({
        reports,
        walkedTracks,
        period,
        metric,
        currentUserId,
        currentUserProfile,
      }),
    [reports, walkedTracks, period, metric, currentUserId, currentUserProfile],
  );

  const preferAnonSelf = Boolean(currentUserProfile?.preferAnonymousRanking);
  const topThree = ranking.entries.slice(0, 3);
  const unlockedBadges = ranking.allTimeCurrentUserBadges.filter((b) => b.unlocked);

  const scrollToMyRow = () => {
    if (!myRowRef.current) return;
    myRowRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightMyRow(true);
    window.setTimeout(() => setHighlightMyRow(false), 1600);
  };

  // Desktop podium order: 2nd - 1st - 3rd when at least 3 participants exist
  const desktopPodiumOrder: RankingEntry[] =
    topThree.length === 3 ? [topThree[1], topThree[0], topThree[2]] : topThree;

  return (
    <div className="space-y-5 pb-20 md:pb-4" data-testid="ranking-panel">
      {/* Control Toolbar: Period + Name Privacy + Metric Tabs */}
      <section className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Period Segmented Switch */}
          <div
            role="group"
            aria-label="集計期間"
            className="inline-flex bg-slate-100 p-1 rounded-xl self-start"
          >
            {PERIOD_OPTIONS.map((p) => {
              const active = period === p;
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPeriod(p)}
                  className={`px-3.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {RANKING_PERIOD_LABELS[p]}
                </button>
              );
            })}
          </div>

          {/* Right Controls: Name Display Mode + Formula Toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNameMode((m) => (m === 'nickname' ? 'anonymous' : 'nickname'))}
              aria-pressed={nameMode === 'anonymous'}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              {nameMode === 'anonymous' ? (
                <EyeOff className="w-3.5 h-3.5 text-teal-700 shrink-0" aria-hidden="true" />
              ) : (
                <Eye className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              )}
              <span>{nameMode === 'anonymous' ? '匿名ID表示中' : 'ニックネーム表示'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowFormula((v) => !v)}
              aria-expanded={showFormula}
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>計算ルール</span>
              {showFormula ? (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* 4 Metric Tabs */}
        <div
          role="tablist"
          aria-label="ランキング項目"
          className="grid grid-cols-4 gap-1.5 bg-slate-100 p-1 rounded-xl"
        >
          {METRIC_OPTIONS.map((m) => {
            const meta = RANKING_METRIC_META[m];
            const active = metric === m;
            return (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMetric(m)}
                className={`px-2 py-2.5 min-h-[44px] text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap truncate ${
                  active
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <span className="sm:hidden">{meta.shortLabel}</span>
                <span className="hidden sm:inline">{meta.label}</span>
              </button>
            );
          })}
        </div>

        {/* Transparent Scoring Formula Explanation */}
        {showFormula && (
          <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 space-y-2">
            <div className="font-semibold text-slate-900">総合スコアの配点ルール（公開記録・共有軌跡を対象）</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-500 text-[11px]">ゴミ記録 1件</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  +{RANKING_SCORE_RULES.perReport} pt
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-500 text-[11px]">写真付きボーナス</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  +{RANKING_SCORE_RULES.perPhotoBonus} pt / 件
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-500 text-[11px]">歩いた道 100mごと</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  +{RANKING_SCORE_RULES.per100mWalked} pt
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50">
                <div className="text-slate-500 text-[11px]">活動日数 1日ごと</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  +{RANKING_SCORE_RULES.perActiveDay} pt
                </div>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              ゴミが見つからなかった道を歩いた調査距離や、別日に継続して参加した日数もしっかりスコアに反映されます。
            </p>
          </div>
        )}
      </section>

      {/* Guest Mode Notice */}
      {!isSignedIn && (
        <section className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-700 leading-relaxed">
            <strong className="text-slate-900">現在はローカル記録で表示中：</strong>
            Googleアカウントでログインすると、地域のみんなの調査記録とリアルタイムに順位を比べられます。
          </div>
          {onSignIn && (
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
              ログインして参加
            </button>
          )}
        </section>
      )}

      {/* Excluded Private Walked Tracks Hint */}
      {ranking.excludedPrivateTrackCount > 0 && (
        <div className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
          非公開設定の歩行軌跡が {ranking.excludedPrivateTrackCount} 件あります。ランキングには「共有」設定の軌跡のみ集計されます。
        </div>
      )}

      {/* Main Responsive Split: Left Leaderboard (8 cols) + Right Self Status & Badges (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Podium & Full Ranking List */}
        <div className="lg:col-span-8 space-y-5">
          {ranking.entries.length === 0 ? (
            <section className="bg-white border border-slate-200 rounded-2xl p-7 text-center space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
                <Trophy className="w-5 h-5" aria-hidden="true" />
              </div>
              <h2 className="text-base font-bold text-slate-900">
                {RANKING_PERIOD_LABELS[period]}のランキングデータはまだありません
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
                ゴミを1件記録するか「通った道」を共有保存すると、{RANKING_PERIOD_LABELS[period]}最初の調査員としてランクインします。
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                {period !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setPeriod('all')}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap"
                  >
                    全期間のランキングを見る
                  </button>
                )}
                {onNavigateRegister && (
                  <button
                    type="button"
                    onClick={onNavigateRegister}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors whitespace-nowrap"
                  >
                    <PlusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    ゴミを記録する
                  </button>
                )}
                {onStartSurvey && (
                  <button
                    type="button"
                    onClick={onStartSurvey}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-xl transition-colors whitespace-nowrap"
                  >
                    <Footprints className="w-4 h-4 shrink-0" aria-hidden="true" />
                    通った道を記録
                  </button>
                )}
              </div>
            </section>
          ) : (
            <>
              {/* Top 3 Podium */}
              <section
                aria-label="上位3名"
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      {RANKING_PERIOD_LABELS[period]}のトップ調査員
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      参加 {ranking.totals.participants}人 · 累計記録 {ranking.totals.reports}件 ·
                      歩行 {formatWalkDistance(ranking.totals.walkedMeters)}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-teal-800 whitespace-nowrap shrink-0">
                    {RANKING_METRIC_META[metric].label}順
                  </span>
                </div>

                {/* Desktop 3-column podium (2nd - 1st - 3rd), Mobile clean ordered list */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  {desktopPodiumOrder.map((entry) => {
                    const tone = getRankTone(entry.rank);
                    const displayName = resolveParticipantLabel(entry, nameMode, preferAnonSelf);
                    const isFirst = entry.rank === 1;
                    // On mobile keep 1st at top via order classes
                    const mobileOrderClass =
                      entry.rank === 1
                        ? 'order-1 sm:order-none'
                        : entry.rank === 2
                          ? 'order-2 sm:order-none'
                          : 'order-3 sm:order-none';

                    return (
                      <div
                        key={entry.userId}
                        className={`${mobileOrderClass} rounded-2xl border p-4 transition-colors ${tone.surface} ${
                          isFirst ? 'sm:py-5' : ''
                        } ${entry.isCurrentUser ? 'ring-2 ring-teal-600/35' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold tabular-nums ${tone.badgeBg}`}
                          >
                            {isFirst ? (
                              <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Medal className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {entry.rank}位
                          </span>
                          {entry.isCurrentUser && (
                            <span className="text-[11px] font-bold text-teal-800">あなた</span>
                          )}
                        </div>

                        <div className="mt-3 min-w-0">
                          <div className="text-sm font-bold text-slate-900 truncate">
                            {displayName}
                          </div>
                          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                            {formatRankingMetricValue(entry, metric)}
                          </div>
                        </div>

                        <div className="mt-2.5 pt-2.5 border-t border-slate-200/70 text-[11px] text-slate-600 tabular-nums leading-relaxed">
                          <span>記録 {entry.reportCount}件</span>
                          <span aria-hidden="true"> · </span>
                          <span>{formatWalkDistance(entry.walkedMeters)}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{entry.activeDays}日</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Full Ranked List */}
              <section
                aria-label="参加者ランキング一覧"
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
              >
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900">全体ランキング</h2>
                  <span className="text-xs text-slate-500 tabular-nums">
                    全 {ranking.entries.length} 人
                  </span>
                </div>

                <ol className="divide-y divide-slate-100">
                  {ranking.entries.map((entry) => {
                    const displayName = resolveParticipantLabel(entry, nameMode, preferAnonSelf);
                    const topBadges = entry.badges.filter((b) => b.unlocked).slice(0, 3);
                    const isSelf = entry.isCurrentUser;

                    return (
                      <li
                        key={entry.userId}
                        ref={isSelf ? myRowRef : undefined}
                        className={`px-4 sm:px-5 py-3.5 flex items-center gap-3 transition-colors ${
                          isSelf ? 'bg-teal-50/70' : 'hover:bg-slate-50/80'
                        } ${highlightMyRow && isSelf ? 'ring-2 ring-inset ring-teal-600' : ''}`}
                      >
                        {/* Rank Number */}
                        <div
                          className={`w-8 text-center font-bold tabular-nums shrink-0 ${
                            entry.rank === 1
                              ? 'text-base text-amber-700'
                              : entry.rank === 2
                                ? 'text-base text-slate-700'
                                : entry.rank === 3
                                  ? 'text-base text-orange-800'
                                  : 'text-sm text-slate-500'
                          }`}
                        >
                          {entry.rank}
                        </div>

                        {/* Participant Info & Sub-metrics */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-bold text-slate-900 truncate">
                              {displayName}
                            </span>
                            {isSelf && (
                              <span className="text-[11px] font-bold text-teal-800 shrink-0">
                                （あなた）
                              </span>
                            )}
                            {topBadges.length > 0 && (
                              <span
                                className="hidden sm:inline-flex items-center gap-1 text-teal-700 shrink-0"
                                title={`獲得バッジ ${entry.unlockedBadgeCount}個`}
                              >
                                {topBadges.map((b) => (
                                  <BadgeIcon key={b.id} id={b.id} className="w-3.5 h-3.5" />
                                ))}
                                {entry.unlockedBadgeCount > 3 && (
                                  <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                                    +{entry.unlockedBadgeCount - 3}
                                  </span>
                                )}
                              </span>
                            )}
                          </div>

                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums truncate">
                            {metric !== 'overall' && (
                              <>
                                <span>{entry.score.toLocaleString()} pt</span>
                                <span aria-hidden="true"> · </span>
                              </>
                            )}
                            <span>記録 {entry.reportCount}件</span>
                            <span aria-hidden="true"> · </span>
                            <span>歩行 {formatWalkDistance(entry.walkedMeters)}</span>
                            <span aria-hidden="true"> · </span>
                            <span>{entry.activeDays}日</span>
                            {entry.currentStreakDays >= 2 && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span className="text-amber-700 font-medium">
                                  連続{entry.currentStreakDays}日
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Primary Metric Value */}
                        <div className="text-right shrink-0">
                          <div className="text-sm sm:text-base font-bold text-slate-900 tabular-nums">
                            {formatRankingMetricValue(entry, metric)}
                          </div>
                          {metric === 'overall' && entry.photoReportCount > 0 && (
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              写真 {entry.photoReportCount}枚
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            </>
          )}
        </div>

        {/* Right Column: My Rank Summary + Next-Rank Target + Achievement Badges */}
        <aside className="lg:col-span-4 space-y-5">
          {/* My Current Standing & Next-Rank Challenge */}
          <section
            aria-label="あなたの現在順位"
            className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                <h2 className="text-sm font-bold text-slate-900">あなたの現在順位</h2>
              </div>
              <span className="text-xs text-slate-500">
                {RANKING_PERIOD_LABELS[period]} · {RANKING_METRIC_META[metric].shortLabel}
              </span>
            </div>

            {ranking.currentUserEntry ? (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-3xl font-bold text-teal-800">
                      {ranking.currentUserEntry.rank}
                    </span>
                    <span className="text-sm font-semibold text-slate-600">
                      位 / {ranking.totals.participants}人
                    </span>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {formatRankingMetricValue(ranking.currentUserEntry, metric)}
                    </div>
                  </div>
                </div>

                {/* Next-rank gap callout */}
                <div className="p-3.5 rounded-xl bg-teal-50/70 border border-teal-200/70 space-y-1">
                  <div className="text-xs font-bold text-teal-950 tabular-nums">
                    {ranking.nextRankGap.summaryText}
                  </div>
                  <div className="text-[11px] text-teal-900/80 leading-relaxed">
                    {ranking.nextRankGap.actionHint}
                  </div>
                </div>

                {/* Score Breakdown */}
                <dl className="grid grid-cols-2 gap-2 text-xs pt-1 tabular-nums">
                  <div className="p-2.5 rounded-xl bg-slate-50">
                    <dt className="text-[11px] text-slate-500">記録 / 写真</dt>
                    <dd className="font-bold text-slate-900 mt-0.5">
                      {ranking.currentUserEntry.reportCount}件 / {ranking.currentUserEntry.photoReportCount}枚
                    </dd>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50">
                    <dt className="text-[11px] text-slate-500">歩いた道 / 日数</dt>
                    <dd className="font-bold text-slate-900 mt-0.5">
                      {formatWalkDistance(ranking.currentUserEntry.walkedMeters)} /{' '}
                      {ranking.currentUserEntry.activeDays}日
                    </dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 leading-relaxed">
                  {RANKING_PERIOD_LABELS[period]}のあなたの記録はまだありません。1件記録するか歩いた道を共有すると順位が表示されます。
                </p>
                <div className="flex flex-wrap gap-2">
                  {onNavigateRegister && (
                    <button
                      type="button"
                      onClick={onNavigateRegister}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors whitespace-nowrap"
                    >
                      <PlusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      ゴミを記録
                    </button>
                  )}
                  {onStartSurvey && (
                    <button
                      type="button"
                      onClick={onStartSurvey}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-xl transition-colors whitespace-nowrap"
                    >
                      <Footprints className="w-4 h-4 shrink-0" aria-hidden="true" />
                      道を記録
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Achievement Badges (All-Time Milestones) */}
          <section
            aria-label="実績バッジ"
            className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                <h2 className="text-sm font-bold text-slate-900">実績バッジ</h2>
              </div>
              <span className="text-xs font-semibold text-slate-600 tabular-nums">
                {unlockedBadges.length} / {ranking.allTimeCurrentUserBadges.length} 獲得
              </span>
            </div>

            {/* Next Closest Badge Progress */}
            {ranking.nextClosestBadge && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 truncate">
                    次のバッジ：{ranking.nextClosestBadge.title}
                  </span>
                  <span className="text-slate-600 tabular-nums shrink-0">
                    {ranking.nextClosestBadge.progressText}
                  </span>
                </div>
                <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-teal-700 rounded-full transition-all"
                    style={{ width: `${Math.max(4, ranking.nextClosestBadge.progressPct)}%` }}
                  />
                </div>
              </div>
            )}

            {/* 8 Milestone Badges */}
            <ul className="grid grid-cols-2 gap-2.5">
              {ranking.allTimeCurrentUserBadges.map((badge: AchievementBadge) => (
                <li
                  key={badge.id}
                  className={`p-3 rounded-xl border transition-colors ${
                    badge.unlocked
                      ? 'bg-teal-50/60 border-teal-200/90'
                      : 'bg-slate-50/70 border-slate-200/70 opacity-80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        badge.unlocked
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-200 text-slate-500'
                      }`}
                    >
                      <BadgeIcon id={badge.id} className="w-4 h-4" />
                    </span>
                    <span
                      className={`text-[10px] font-semibold tabular-nums ${
                        badge.unlocked ? 'text-teal-800' : 'text-slate-500'
                      }`}
                    >
                      {badge.progressText}
                    </span>
                  </div>
                  <div className="text-xs font-bold text-slate-900 mt-2 leading-snug">
                    {badge.title}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                    {badge.description}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      {/* Mobile Sticky "My Rank" Bar (compact, respects 15% mobile sticky cap & safe-area) */}
      {ranking.entries.length > 0 && (
        <div
          data-testid="mobile-my-rank-bar"
          className="lg:hidden sticky sticky-above-mobile-nav z-20"
        >
          <button
            type="button"
            onClick={ranking.currentUserEntry ? scrollToMyRow : onNavigateRegister}
            className="w-full min-h-[52px] px-4 py-2.5 rounded-2xl bg-slate-900/95 backdrop-blur-md text-white shadow-lg flex items-center justify-between gap-3 active:scale-[0.98] transition-transform text-left"
          >
            {ranking.currentUserEntry ? (
              <>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-sm font-bold text-teal-300 tabular-nums whitespace-nowrap shrink-0">
                    あなた {ranking.currentUserEntry.rank}位
                  </span>
                  <span className="text-xs text-slate-200 truncate tabular-nums">
                    {ranking.nextRankGap.summaryText}
                  </span>
                </div>
                <span className="text-xs font-bold text-white tabular-nums whitespace-nowrap shrink-0">
                  {formatRankingMetricValue(ranking.currentUserEntry, metric)}
                </span>
              </>
            ) : (
              <>
                <span className="text-xs font-semibold text-slate-100 truncate">
                  {RANKING_PERIOD_LABELS[period]}はまだ圏外 · 1件記録して参加しよう
                </span>
                <span className="text-xs font-bold text-teal-300 whitespace-nowrap shrink-0">
                  記録する →
                </span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
