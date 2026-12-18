import { useMemo } from 'react';
import {
  ArrowRight,
  BarChart3,
  MapPin,
  PlusCircle,
  Route,
  Users,
  Waves,
} from 'lucide-react';
import {
  CATEGORY_META,
  ENVIRONMENT_META,
  MICRO_SPOT_META,
  QUANTITY_META,
  type LitterReport,
  type MicroSpotType,
  type NavTab,
  type SurveyArea,
  type SurveySession,
} from '../types/litter';
import { computeAnalyticsSummary } from '../utils/litterAnalytics';
import type { TeamSurveyRoom } from '../utils/teamSurvey';
import { CategoryIcon, MicroSpotIcon } from './CategoryIcon';
import { ReportImage } from './ReportImage';

interface HomeViewProps {
  reports: LitterReport[];
  areas: SurveyArea[];
  sessions: SurveySession[];
  activeTeamRoom?: TeamSurveyRoom | null;
  onNavigate: (tab: NavTab) => void;
  onStartSurvey: () => void;
  onSelectReport: (report: LitterReport) => void;
  onFocusLocationOnMap: (lat: number, lng: number) => void;
  onFilterSpotOnMap?: (spot: MicroSpotType) => void;
}

export function HomeView({
  reports,
  areas,
  sessions,
  activeTeamRoom,
  onNavigate,
  onStartSurvey,
  onSelectReport,
  onFocusLocationOnMap,
  onFilterSpotOnMap,
}: HomeViewProps) {
  const summary = useMemo(
    () => computeAnalyticsSummary(reports, areas, sessions),
    [reports, areas, sessions],
  );

  const recentReports = useMemo(
    () =>
      [...reports]
        .filter((r) => r.status !== 'archived')
        .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))
        .slice(0, 6),
    [reports],
  );

  const topCategories = summary.byCategory.filter((c) => c.count > 0).slice(0, 5);
  const topSpots = summary.bySpotType.filter((s) => s.count > 0).slice(0, 5);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Hero Summary Band */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-7 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              地域のゴミ調査と分布の全体概要
            </h1>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              道なり案内と複数人分担で抜け漏れなく街を調査し、写真AI分析で種類・場所・回収規模を記録。蓄積傾向や水辺への流出リスクを一目で把握できます。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onStartSurvey}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors whitespace-nowrap"
            >
              {activeTeamRoom ? (
                <>
                  <Users className="w-4 h-4 shrink-0" />
                  チーム調査へ戻る（{activeTeamRoom.members.length}名）
                </>
              ) : (
                <>
                  <Route className="w-4 h-4 shrink-0" />
                  調査をはじめる
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('register')}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[44px] text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap"
            >
              <PlusCircle className="w-4 h-4 shrink-0" />
              写真を一括登録
            </button>
          </div>
        </div>

        {/* 4 Core KPI Tiles */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-6 pt-6 border-t border-slate-100">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="text-xs font-medium text-slate-500">累計登録件数</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {summary.totalReports}
              <span className="text-xs font-medium text-slate-500 ml-1">件</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="text-xs font-medium text-slate-500">推定ゴミ総数</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {summary.totalEstimatedItems.toLocaleString()}
              <span className="text-xs font-medium text-slate-500 ml-1">個</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="text-xs font-medium text-slate-500">調査参加者・エリア</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {summary.participantCount}
              <span className="text-xs font-medium text-slate-500 ml-1">名</span>
              <span className="text-xs font-normal text-slate-400 mx-1.5">/</span>
              <span className="text-base font-bold text-slate-800">{areas.length}</span>
              <span className="text-xs font-medium text-slate-500 ml-0.5">エリア</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-teal-50/70 border border-teal-200/70">
            <div className="text-xs font-medium text-teal-800 flex items-center gap-1">
              <Waves className="w-3.5 h-3.5" />
              排水溝・水辺付近の割合
            </div>
            <div className="text-2xl font-bold text-teal-900 mt-1 tabular-nums">
              {summary.nearDrainRatio}
              <span className="text-xs font-medium text-teal-700 ml-0.5">%</span>
            </div>
          </div>
        </div>
      </section>

      {/* Main Grid: Category + Micro-Spot Breakdown & Hotspots */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Category & Micro-Spot Summary */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">種類別・落ちていた場所別の傾向</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                どの種類のゴミが、どの場所に溜まりやすいかを一覧化しています。
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="self-start sm:self-auto inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap shrink-0"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              詳しい分析を見る
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Categories */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-slate-700">ゴミの種類別割合</h3>
              {topCategories.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  まだデータがありません。記録すると種類別の割合が表示されます。
                </p>
              ) : (
                topCategories.map((cat) => (
                  <div key={cat.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        {cat.name}
                      </span>
                      <span className="text-slate-600 tabular-nums">
                        {cat.count}件（{cat.percentage}%）
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(4, cat.percentage)}%`,
                          backgroundColor: cat.color,
                        }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Micro-spots */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-700">
                落ちていた場所（タップで地図絞り込み）
              </h3>
              {topSpots.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  排水溝・草むら・路肩などの場所別集計がここに表示されます。
                </p>
              ) : (
                topSpots.map((spot) => {
                  const ratio =
                    summary.totalReports > 0
                      ? Math.round((spot.count / summary.totalReports) * 100)
                      : 0;
                  return (
                    <button
                      key={spot.id}
                      type="button"
                      onClick={() => onFilterSpotOnMap?.(spot.id)}
                      className="w-full text-left p-1.5 -mx-1.5 rounded-lg hover:bg-slate-50 transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800 flex items-center gap-1.5">
                          <MicroSpotIcon spotType={spot.id} className="w-3.5 h-3.5 text-teal-700" />
                          {spot.name}
                        </span>
                        <span className="text-slate-600 tabular-nums">
                          {spot.count}件 · 約{spot.estimatedItems}個
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.max(6, ratio)}%`,
                            backgroundColor: spot.color,
                          }}
                        />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </section>

        {/* Right: Top Hotspots */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-4">
            <h2 className="text-base font-bold text-slate-900">ゴミが多い注目地点</h2>
            <span className="text-xs text-slate-500">半径120m圏内の集積上位</span>
          </div>

          <div className="space-y-2.5">
            {summary.hotspots.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 text-xs text-slate-500 leading-relaxed">
                調査データが登録されると、ゴミが集中している地点や海洋流出リスクの高いエリアが自動でランキング表示されます。
              </div>
            ) : (
              summary.hotspots.slice(0, 4).map((spot, idx) => (
                <button
                  key={spot.id}
                  type="button"
                  onClick={() => onFocusLocationOnMap(spot.latitude, spot.longitude)}
                  className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-teal-400 hover:bg-teal-50/40 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {idx + 1}. {spot.label}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {spot.reportCount}件 · 推定{spot.estimatedItems}個 · 主に
                      {CATEGORY_META[spot.dominantCategory].shortLabel}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 shrink-0 whitespace-nowrap">
                    <MapPin className="w-3.5 h-3.5" />
                    地図
                  </span>
                </button>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Recent Survey Submissions */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">最近登録された調査記録</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              カードをタップすると写真・周辺条件・同一地点の履歴を確認できます。
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('map')}
            className="self-start sm:self-auto text-xs font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap"
          >
            すべてマップで見る →
          </button>
        </div>

        {recentReports.length === 0 ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-xl bg-slate-50 border border-slate-100">
            <div>
              <div className="text-sm font-bold text-slate-800">まだ調査記録がありません</div>
              <p className="text-xs text-slate-600 mt-1">
                「ゴミを登録する」から写真をまとめて選ぶだけで、AI分析された記録と写真がここに一覧表示されます。
              </p>
            </div>
            <button
              type="button"
              onClick={onStartSurvey}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap shrink-0"
            >
              <Route className="w-4 h-4 shrink-0" />
              調査をはじめる
            </button>
          </div>
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {recentReports.map((report) => {
            const cat = CATEGORY_META[report.category];
            const env = ENVIRONMENT_META[report.environment];
            const qty = QUANTITY_META[report.quantityLevel];
            const spot = report.spotType ? MICRO_SPOT_META[report.spotType] : null;
            return (
              <button
                key={report.id}
                type="button"
                onClick={() => onSelectReport(report)}
                className="text-left group bg-white border border-slate-200 hover:border-teal-400 rounded-xl overflow-hidden transition-all flex flex-col"
              >
                <ReportImage
                  src={report.imageUrl}
                  alt={`${cat.label}の現場写真`}
                  className="w-full h-36 object-cover group-hover:scale-[1.02] transition-transform"
                />
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-5 h-5 rounded-md flex items-center justify-center shrink-0"
                        style={{ backgroundColor: cat.bgSoft, color: cat.textColor }}
                      >
                        <CategoryIcon category={report.category} className="w-3.5 h-3.5" />
                      </span>
                      <span className="text-sm font-bold text-slate-900 truncate">
                        {cat.label}
                        {report.subCategory ? `（${report.subCategory}）` : ''}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1.5 line-clamp-2 leading-relaxed">
                      {report.comment || '現地メモなし'}
                    </p>
                  </div>
                  <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 tabular-nums truncate">
                    {spot ? `${spot.label} · ` : ''}
                    {env.label} · {qty.label} · {report.observedAt.slice(5, 10)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
        )}
      </section>
    </div>
  );
}
