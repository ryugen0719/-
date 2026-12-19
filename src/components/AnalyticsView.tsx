import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Download,
  Lightbulb,
  MapPin,
  PlusCircle,
  RotateCcw,
} from 'lucide-react';
import {
  CATEGORY_GROUP_LIST,
  CATEGORY_LIST,
  CATEGORY_META,
  type LitterCategory,
  type LitterReport,
  type SurveyArea,
  type SurveySession,
  type UserProfile,
} from '../types/litter';
import { computeAnalyticsSummary } from '../utils/litterAnalytics';
import type { WalkedTrack } from '../utils/walkedTracks';
import {
  DEFAULT_ANALYTICS_SLICE,
  sliceAnalyticsReports,
  type AnalyticsDateRange,
  type AnalyticsMetricBasis,
  type AnalyticsSliceFilter,
} from '../utils/multiAnalytics';
import {
  CompareEffortLens,
  CrossTabFactorsLens,
  TemporalCleanupLens,
} from './AnalyticsDetailPanels';
import { RankingPanel } from './RankingPanel';

export type AnalyticsLensTab = 'overview' | 'crosstab' | 'temporal' | 'compare' | 'ranking';

const LENS_TABS: Array<{ id: AnalyticsLensTab; label: string }> = [
  { id: 'overview', label: '全体傾向・分布' },
  { id: 'ranking', label: 'ランキング' },
  { id: 'crosstab', label: 'クロス集計・要因' },
  { id: 'temporal', label: '時系列・清掃効果' },
  { id: 'compare', label: '比較・調査効率' },
];

const DATE_RANGE_OPTIONS: Array<{ id: AnalyticsDateRange; label: string }> = [
  { id: 'all', label: '全期間' },
  { id: '7d', label: '直近7日間' },
  { id: '30d', label: '直近30日間' },
  { id: '90d', label: '直近90日間' },
];

interface AnalyticsViewProps {
  reports: LitterReport[];
  areas: SurveyArea[];
  sessions: SurveySession[];
  walkedTracks?: WalkedTrack[];
  currentUserId?: string;
  currentUserProfile?: UserProfile | null;
  isSignedIn?: boolean;
  onSignIn?: () => Promise<void>;
  onExportCsv: (subset?: LitterReport[]) => void;
  onFocusLocationOnMap: (lat: number, lng: number) => void;
  onNavigateRegister?: () => void;
  onStartSurvey?: () => void;
  initialLens?: AnalyticsLensTab;
  initialLensSignal?: number;
}

export function AnalyticsView({
  reports,
  areas,
  sessions,
  walkedTracks = [],
  currentUserId = 'local-participant',
  currentUserProfile = null,
  isSignedIn = false,
  onSignIn,
  onExportCsv,
  onFocusLocationOnMap,
  onNavigateRegister,
  onStartSurvey,
  initialLens = 'overview',
  initialLensSignal = 0,
}: AnalyticsViewProps) {
  const [activeLens, setActiveLens] = useState<AnalyticsLensTab>(initialLens);
  const [slice, setSlice] = useState<AnalyticsSliceFilter>(DEFAULT_ANALYTICS_SLICE);
  const [metric, setMetric] = useState<AnalyticsMetricBasis>('items');

  useEffect(() => {
    setActiveLens(initialLens);
  }, [initialLens, initialLensSignal]);

  const totalActiveCount = useMemo(
    () => reports.filter((r) => r.status !== 'archived').length,
    [reports],
  );

  const isSliced =
    slice.areaId !== 'all' || slice.dateRange !== 'all' || slice.category !== 'all';

  const slicedReports = useMemo(
    () => sliceAnalyticsReports(reports, slice),
    [reports, slice],
  );

  const slicedSessions = useMemo(() => {
    const nowMs = Date.now();
    let cutoffMs = 0;
    if (slice.dateRange === '7d') cutoffMs = nowMs - 7 * 24 * 60 * 60 * 1000;
    else if (slice.dateRange === '30d') cutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000;
    else if (slice.dateRange === '90d') cutoffMs = nowMs - 90 * 24 * 60 * 60 * 1000;

    return sessions.filter((s) => {
      if (slice.areaId !== 'all' && s.areaId !== slice.areaId) return false;
      if (cutoffMs > 0) {
        const startMs = Date.parse(s.startedAt);
        if (Number.isNaN(startMs) || startMs < cutoffMs) return false;
      }
      return true;
    });
  }, [sessions, slice.areaId, slice.dateRange]);

  const summary = useMemo(
    () => computeAnalyticsSummary(slicedReports, areas, slicedSessions),
    [slicedReports, areas, slicedSessions],
  );

  const metricKey = metric === 'items' ? 'estimatedItems' : 'count';
  const metricLabel = metric === 'items' ? '推定個数' : '登録件数';
  const unitLabel = metric === 'items' ? '個' : '件';

  const sortedSpotGroups = useMemo(() => {
    const sorted = [...summary.bySpotGroup].sort((a, b) => b[metricKey] - a[metricKey]);
    const denom = sorted.reduce((acc, g) => acc + g[metricKey], 0);
    return sorted.map((g) => ({
      ...g,
      metricShare: denom > 0 ? Math.round((g[metricKey] / denom) * 1000) / 10 : 0,
    }));
  }, [summary.bySpotGroup, metricKey]);

  const sortedCategoryGroups = useMemo(() => {
    const sorted = [...summary.byCategoryGroup].sort((a, b) => b[metricKey] - a[metricKey]);
    const denom = sorted.reduce((acc, g) => acc + g[metricKey], 0);
    return sorted.map((g) => ({
      ...g,
      metricShare: denom > 0 ? Math.round((g[metricKey] / denom) * 1000) / 10 : 0,
    }));
  }, [summary.byCategoryGroup, metricKey]);

  const nonZeroSpots = useMemo(
    () =>
      summary.bySpotType
        .filter((s) => s.count > 0)
        .sort((a, b) => b[metricKey] - a[metricKey]),
    [summary.bySpotType, metricKey],
  );

  const nonZeroCategories = useMemo(() => {
    const filtered = summary.byCategory
      .filter((c) => c.count > 0)
      .sort((a, b) => b[metricKey] - a[metricKey]);
    const denom = filtered.reduce((acc, c) => acc + c[metricKey], 0);
    return filtered.map((c) => ({
      ...c,
      metricShare: denom > 0 ? Math.round((c[metricKey] / denom) * 1000) / 10 : 0,
    }));
  }, [summary.byCategory, metricKey]);

  const nonZeroEnvs = useMemo(
    () =>
      summary.byEnvironment
        .filter((e) => e.count > 0)
        .sort((a, b) => b[metricKey] - a[metricKey]),
    [summary.byEnvironment, metricKey],
  );

  const avgItemsPerReport =
    summary.totalReports > 0
      ? Math.round((summary.totalEstimatedItems / summary.totalReports) * 10) / 10
      : 0;

  const sliceCoveragePct =
    totalActiveCount > 0 ? Math.round((summary.totalReports / totalActiveCount) * 100) : 0;

  const resetSlice = () => setSlice(DEFAULT_ANALYTICS_SLICE);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
      {/* Header + CSV Export */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">多角統計・分布分析</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            エリア・期間・種類でデータを絞り込み、クロス集計・清掃効果・時間帯傾向・2グループ比較を横断分析します。
          </p>
        </div>
        <button
          type="button"
          onClick={() => onExportCsv(slicedReports)}
          disabled={slicedReports.length === 0}
          className="self-start sm:self-auto inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-xl transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4 shrink-0" />
          {isSliced ? `絞り込みCSV出力（${slicedReports.length}件）` : '匿名化CSVを出力'}
        </button>
      </div>

      {/* Top Analytical & Ranking Lens Tabs (always reachable, even before first litter report) */}
      <div
        role="tablist"
        aria-label="分析ビュー切替"
        className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto"
      >
        {LENS_TABS.map((tab) => {
          const active = activeLens === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`analytics-tab-${tab.id}`}
              onClick={() => setActiveLens(tab.id)}
              className={`px-4 py-2.5 min-h-[44px] text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-teal-700 text-teal-800'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeLens === 'ranking' ? (
        <RankingPanel
          reports={reports}
          walkedTracks={walkedTracks}
          currentUserId={currentUserId}
          currentUserProfile={currentUserProfile}
          isSignedIn={isSignedIn}
          onSignIn={onSignIn}
          onNavigateRegister={onNavigateRegister}
          onStartSurvey={onStartSurvey}
        />
      ) : (
        <>
      {/* Persistent Global Slice & Metric Bar */}
      {totalActiveCount > 0 && (
        <section
          aria-label="分析データ絞り込みと指標切替"
          className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4"
        >
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <span className="font-semibold whitespace-nowrap">エリア</span>
                <select
                  aria-label="調査エリアで絞り込み"
                  value={slice.areaId}
                  onChange={(e) => setSlice((prev) => ({ ...prev, areaId: e.target.value }))}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">全エリア</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <span className="font-semibold whitespace-nowrap">期間</span>
                <select
                  aria-label="期間で絞り込み"
                  value={slice.dateRange}
                  onChange={(e) =>
                    setSlice((prev) => ({
                      ...prev,
                      dateRange: e.target.value as AnalyticsDateRange,
                    }))
                  }
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 border border-slate-300 rounded-lg bg-white"
                >
                  {DATE_RANGE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <span className="font-semibold whitespace-nowrap">種類</span>
                <select
                  aria-label="ゴミの種類で絞り込み"
                  value={slice.category}
                  onChange={(e) =>
                    setSlice((prev) => ({
                      ...prev,
                      category: e.target.value as LitterCategory | 'all',
                    }))
                  }
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">全種類</option>
                  {CATEGORY_GROUP_LIST.map((group) => (
                    <optgroup key={group.id} label={group.label}>
                      {CATEGORY_LIST.filter((c) => c.group === group.id).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              {isSliced && (
                <button
                  type="button"
                  onClick={resetSlice}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  絞り込みをリセット
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between xl:justify-end gap-3 pt-2 xl:pt-0 border-t xl:border-t-0 border-slate-100">
              <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                対象 <strong className="text-slate-900">{summary.totalReports}</strong> /{' '}
                {totalActiveCount}件{isSliced ? `（${sliceCoveragePct}%）` : ''}
              </span>

              <div
                role="group"
                aria-label="集計指標の切替"
                className="inline-flex bg-slate-100 p-0.5 rounded-lg"
              >
                <button
                  type="button"
                  aria-pressed={metric === 'items'}
                  onClick={() => setMetric('items')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    metric === 'items'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  推定個数ベース
                </button>
                <button
                  type="button"
                  aria-pressed={metric === 'count'}
                  onClick={() => setMetric('count')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    metric === 'count'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  登録件数ベース
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">対象調査データ</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {summary.totalReports}
            <span className="text-xs font-normal text-slate-500 ml-1">件</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            参加チーム {summary.participantCount}組 · 実測 {summary.measuredCount}件
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">推定ゴミ総数</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {summary.totalEstimatedItems.toLocaleString()}
            <span className="text-xs font-normal text-slate-500 ml-1">個</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            1件あたり平均 {avgItemsPerReport}個
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">排水溝・水辺付近の割合</div>
          <div className="text-2xl font-bold text-teal-800 mt-1 tabular-nums">
            {summary.nearDrainRatio}%
          </div>
          <div className="text-[11px] text-slate-500 mt-1">海洋流出リスク経路の分布</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 font-medium">近くにゴミ箱なしの割合</div>
          <div className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
            {summary.noTrashBinRatio}%
          </div>
          <div className="text-[11px] text-slate-500 mt-1">環境設備との関連指標</div>
        </div>
      </div>

      {/* Empty States */}
      {totalActiveCount === 0 ? (
        <section className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <h2 className="text-base font-bold text-slate-900">まだ集計対象の調査データがありません</h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
            「登録」画面から歩きながらゴミを記録すると、落ちていた場所別・種類別のグラフ、クロス集計、清掃効果、比較分析が自動で可視化されます。
          </p>
          {onNavigateRegister && (
            <div className="pt-2">
              <button
                type="button"
                onClick={onNavigateRegister}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 min-h-[44px] text-xs sm:text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors"
              >
                <PlusCircle className="w-4 h-4 shrink-0" />
                歩きながら記録をはじめる
              </button>
            </div>
          )}
        </section>
      ) : summary.totalReports === 0 ? (
        <section className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            現在の絞り込み条件に一致する記録がありません
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
            エリア・期間・種類の条件を広げるか、絞り込みをリセットして全データを表示してください。
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={resetSlice}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              絞り込みをリセット
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Lens 1: Overview & Distribution */}
          {activeLens === 'overview' && (
            <div className="space-y-6">
              {/* Auto-computed Key Research Insights (flat surface, hairline dividers) */}
              <section className="bg-teal-50/70 rounded-2xl p-4 sm:p-5">
                <div className="flex items-center gap-2 text-sm font-bold text-teal-950 mb-3">
                  <Lightbulb className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                  <span>現在のデータから見える傾向（{metricLabel}ベース）</span>
                </div>
                <ul className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-teal-200/80 text-xs text-teal-950/90 leading-relaxed">
                  <li className="pb-3 md:pb-0 md:pr-4">
                    最多の場所カテゴリーは{' '}
                    <strong className="text-teal-900 tabular-nums">
                      {sortedSpotGroups[0]?.name ?? '集計中'}（
                      {sortedSpotGroups[0]?.metricShare ?? 0}%）
                    </strong>
                    。{sortedSpotGroups[0]?.actionHint ?? '構造的な滞留箇所への重点対策が有効です'}。
                  </li>
                  <li className="py-3 md:py-0 md:px-4">
                    最多のゴミ大分類は{' '}
                    <strong className="text-teal-900 tabular-nums">
                      {sortedCategoryGroups[0]?.name ?? '集計中'}（
                      {sortedCategoryGroups[0]?.metricShare ?? 0}%）
                    </strong>
                    、細分類では{' '}
                    <strong className="text-teal-900 tabular-nums">
                      {nonZeroCategories[0]?.name ?? '集計中'}（
                      {nonZeroCategories[0]?.metricShare ?? 0}%）
                    </strong>
                    が最多です。
                  </li>
                  <li className="pt-3 md:pt-0 md:pl-4">
                    全体の{' '}
                    <strong className="text-teal-900 tabular-nums">
                      {summary.nearDrainRatio}%
                    </strong>{' '}
                    が排水溝・河川周辺に分布し、
                    <strong className="text-teal-900 tabular-nums">
                      {summary.noTrashBinRatio}%
                    </strong>{' '}
                    は周囲にゴミ箱がない地点で記録されています。
                  </li>
                </ul>
              </section>

              {/* Row 0: Analytical 4-Group Place Categories & 4-Group Litter Taxonomy */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      場所カテゴリー別分析（発生・蓄積メカニズム4区分）
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      落ちていた場所を「水辺流出・吹き溜まり・滞留発生点・動線」の4区分で集約し、有効な対策に直結させます。
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {sortedSpotGroups.map((group) => (
                      <div key={group.id} className="py-3 space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: group.color }}
                              aria-hidden="true"
                            />
                            <span className="font-bold text-slate-900 truncate">{group.name}</span>
                          </div>
                          <div className="flex items-baseline gap-2 shrink-0 tabular-nums">
                            <span className="text-slate-600">
                              {group[metricKey].toLocaleString()}
                              {unitLabel}
                            </span>
                            <span className="font-bold text-slate-900 w-11 text-right">
                              {group.metricShare}%
                            </span>
                          </div>
                        </div>
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.min(100, group.metricShare)}%`,
                              backgroundColor: group.color,
                            }}
                          />
                        </div>
                        <p className="text-[11px] text-slate-500">対策目安：{group.actionHint}</p>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      ゴミ大分類別の構成（4区分）
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      飲料容器・プラ包装破片・喫煙日常・衛生その他の4系統で発生源を把握します。
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {sortedCategoryGroups.map((group) => (
                      <div key={group.id} className="py-3 space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: group.color }}
                              aria-hidden="true"
                            />
                            <span className="font-bold text-slate-900 truncate">{group.name}</span>
                          </div>
                          <div className="flex items-baseline gap-2 shrink-0 tabular-nums">
                            <span className="text-slate-600">
                              {group[metricKey].toLocaleString()}
                              {unitLabel}
                            </span>
                            <span className="font-bold text-slate-900 w-11 text-right">
                              {group.metricShare}%
                            </span>
                          </div>
                        </div>
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.min(100, group.metricShare)}%`,
                              backgroundColor: group.color,
                            }}
                          />
                        </div>
                        <p className="text-[11px] text-slate-500">{group.description}</p>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              {/* Row 1: Micro-spot Bar + Category Donut */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5">
                  <h2 className="text-base font-bold text-slate-900">
                    落ちていた場所別の分布（{metricLabel}）
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 mb-4">
                    具体的な溜まり場所を把握し、清掃や流出防止対策の優先箇所を特定します。
                  </p>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={nonZeroSpots}
                        layout="vertical"
                        margin={{ top: 4, right: 24, left: 12, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={122}
                          tick={{ fontSize: 11, fill: '#334155' }}
                        />
                        <Tooltip
                          formatter={(value) => [
                            `${Number(value ?? 0).toLocaleString()} ${unitLabel}`,
                            metricLabel,
                          ]}
                          contentStyle={{ fontSize: '12px', borderRadius: '10px' }}
                        />
                        <Bar dataKey={metricKey} radius={[0, 6, 6, 0]} isAnimationActive={false}>
                          {nonZeroSpots.map((entry) => (
                            <Cell key={entry.id} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5">
                  <h2 className="text-base font-bold text-slate-900">ゴミの種類別構成比</h2>
                  <p className="text-xs text-slate-500 mt-0.5 mb-4">{metricLabel}ベースの種類別割合</p>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={nonZeroCategories}
                          dataKey={metricKey}
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={48}
                          outerRadius={82}
                          paddingAngle={2}
                          isAnimationActive={false}
                        >
                          {nonZeroCategories.map((entry) => (
                            <Cell key={entry.id} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value, name) => [
                            `${Number(value ?? 0).toLocaleString()} ${unitLabel}`,
                            String(name ?? ''),
                          ]}
                          contentStyle={{ fontSize: '12px', borderRadius: '10px' }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 mt-2 text-xs">
                    {nonZeroCategories.map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-slate-700 truncate">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: c.color }}
                          />
                          {c.name}
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums shrink-0">
                          {c.metricShare}%
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              {/* Row 2: Environment Bar + Quantity Distribution */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5">
                  <h2 className="text-base font-bold text-slate-900">
                    周辺環境別の分布（{metricLabel}）
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 mb-4">
                    河川・水路・商業地・学校周辺など土地利用別のボリュームを比較します。
                  </p>
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={nonZeroEnvs}
                        margin={{ top: 4, right: 12, left: -12, bottom: 8 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip
                          formatter={(value) => [
                            `${Number(value ?? 0).toLocaleString()} ${unitLabel}`,
                            metricLabel,
                          ]}
                          contentStyle={{ fontSize: '12px', borderRadius: '10px' }}
                        />
                        <Bar
                          dataKey={metricKey}
                          fill="#0F766E"
                          radius={[6, 6, 0, 0]}
                          isAnimationActive={false}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5">
                  <h2 className="text-base font-bold text-slate-900">量の区分別分布（少量〜大量）</h2>
                  <p className="text-xs text-slate-500 mt-0.5 mb-4">
                    1地点あたりの規模感（登録件数）を把握します。
                  </p>
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={summary.byQuantity}
                        margin={{ top: 4, right: 12, left: -16, bottom: 8 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip
                          formatter={(value) => [`${value ?? 0} 件`, '登録件数']}
                          contentStyle={{ fontSize: '12px', borderRadius: '10px' }}
                        />
                        <Bar
                          dataKey="count"
                          fill="#0284C7"
                          radius={[6, 6, 0, 0]}
                          isAnimationActive={false}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              </div>

              {/* Row 3: Priority Marine Outflow Hotspots */}
              <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">海洋流出リスク・高密度地点</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    120m圏内の近接記録を統合し、推定個数と水辺・排水溝の近接度から優先対応地点を抽出しています。
                  </p>
                </div>
                <div className="divide-y divide-slate-100">
                  {summary.hotspots.map((h) => (
                    <div
                      key={h.id}
                      className="py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{h.label}</div>
                        <div className="text-slate-500 mt-0.5 tabular-nums">
                          {h.reportCount}件 · 推定{h.estimatedItems.toLocaleString()}個 · 主に
                          {CATEGORY_META[h.dominantCategory].label} · 流出スコア{' '}
                          <strong className="text-teal-800">{h.marineRiskScore}</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onFocusLocationOnMap(h.latitude, h.longitude)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50 rounded-lg shrink-0 whitespace-nowrap"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        地図で確認
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* Lens 2: Cross-Tabulation & Site Factors */}
          {activeLens === 'crosstab' && (
            <CrossTabFactorsLens reports={slicedReports} areas={areas} metric={metric} />
          )}

          {/* Lens 3: Temporal Trends & Cleanup Effectiveness */}
          {activeLens === 'temporal' && (
            <TemporalCleanupLens reports={slicedReports} metric={metric} />
          )}

          {/* Lens 4: 2-Group Comparison & Survey Efficiency */}
          {activeLens === 'compare' && (
            <CompareEffortLens
              reports={slicedReports}
              areas={areas}
              sessions={slicedSessions}
              byAreaEffort={summary.byAreaEffort}
            />
          )}
        </>
      )}
        </>
      )}
    </div>
  );
}
