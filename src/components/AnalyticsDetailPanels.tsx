import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CATEGORY_GROUP_LIST,
  CATEGORY_LIST,
  type LitterCategory,
  type LitterReport,
  type SurveyArea,
  type SurveySession,
} from '../types/litter';
import type { AreaEffortStat } from '../utils/litterAnalytics';
import {
  CROSS_TAB_AXES,
  EXTENDED_COMPARISON_PRESETS,
  buildCrossTabMatrix,
  compareCustomGroups,
  computeCleanupEffect,
  computeSiteFactorImpacts,
  computeTeamCoverage,
  computeTemporalPatterns,
  type AnalyticsMetricBasis,
  type CrossTabAxisId,
} from '../utils/multiAnalytics';

interface CrossTabFactorsLensProps {
  reports: LitterReport[];
  areas: SurveyArea[];
  metric: AnalyticsMetricBasis;
}

export function CrossTabFactorsLens({ reports, areas, metric }: CrossTabFactorsLensProps) {
  const [axisId, setAxisId] = useState<CrossTabAxisId>('spot_group_category_group');

  const matrix = useMemo(
    () => buildCrossTabMatrix(reports, areas, axisId, metric),
    [reports, areas, axisId, metric],
  );

  const factors = useMemo(() => computeSiteFactorImpacts(reports), [reports]);
  const maxFactorAvg = useMemo(
    () => Math.max(1, ...factors.map((f) => f.avgItems)),
    [factors],
  );

  const activeAxisMeta = CROSS_TAB_AXES.find((a) => a.id === axisId) ?? CROSS_TAB_AXES[0];
  const unitLabel = metric === 'items' ? '個' : '件';

  return (
    <div className="space-y-6">
      {/* Cross-Tabulation Heat Matrix */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">クロス集計ヒートマトリクス</h2>
            <p className="text-xs text-slate-500 mt-0.5">{activeAxisMeta.description}</p>
          </div>
          <div
            role="group"
            aria-label="クロス集計の軸切替"
            className="flex flex-wrap items-center gap-1.5"
          >
            {CROSS_TAB_AXES.map((axis) => {
              const active = axis.id === axisId;
              return (
                <button
                  key={axis.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAxisId(axis.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {axis.label}
                </button>
              );
            })}
          </div>
        </div>

        {matrix.topPair && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-teal-50/70 rounded-xl text-xs text-teal-950">
            <span>
              最多の組み合わせ：
              <strong className="font-bold text-teal-900 ml-1">
                {matrix.topPair.rowLabel} × {matrix.topPair.colLabel}
              </strong>
              <span className="ml-2 tabular-nums font-semibold text-teal-800">
                {matrix.topPair.value.toLocaleString()}
                {unitLabel}（全体の {matrix.topPair.share}%）
              </span>
            </span>
            <span className="text-[11px] text-teal-800/80 tabular-nums">
              色の濃さ＝{metric === 'items' ? '推定個数' : '登録件数'}の集中度（最大{' '}
              {matrix.maxCellValue.toLocaleString()}
              {unitLabel}）
            </span>
          </div>
        )}

        {matrix.rows.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            該当するクロス集計データがありません。
          </p>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-xs border-collapse min-w-[640px]">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 pr-3 text-left font-semibold sticky left-0 bg-white z-10 min-w-[148px]">
                    区分
                  </th>
                  {matrix.columns.map((col) => (
                    <th
                      key={col.key}
                      className="py-2.5 px-2 text-right font-semibold whitespace-nowrap"
                      title={col.label}
                    >
                      <span className="inline-flex items-center justify-end gap-1.5">
                        {col.color && (
                          <span
                            className="w-2 h-2 rounded-xs shrink-0"
                            style={{ backgroundColor: col.color }}
                            aria-hidden="true"
                          />
                        )}
                        <span>{col.shortLabel}</span>
                      </span>
                    </th>
                  ))}
                  <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap border-l border-slate-200">
                    合計
                  </th>
                  <th className="py-2.5 pl-2 text-right font-semibold whitespace-nowrap">構成比</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {matrix.rows.map((row) => (
                  <tr key={row.rowKey} className="hover:bg-slate-50/70">
                    <td className="py-2 pr-3 font-semibold text-slate-900 sticky left-0 bg-white z-10 whitespace-nowrap">
                      {row.rowLabel}
                    </td>
                    {row.cells.map((cell) => {
                      const hasVal = cell.value > 0;
                      const alpha = hasVal ? 0.1 + cell.intensity * 0.78 : 0;
                      const textClass =
                        cell.intensity >= 0.56
                          ? 'text-white font-bold'
                          : hasVal
                            ? 'text-slate-900 font-semibold'
                            : 'text-slate-300';

                      return (
                        <td
                          key={cell.colKey}
                          className="p-1 text-right"
                          title={
                            hasVal
                              ? `${row.rowLabel} × ${cell.colKey}: ${cell.reportCount}件 / 推定${cell.estimatedItems.toLocaleString()}個`
                              : `${row.rowLabel}: 0`
                          }
                        >
                          <div
                            className={`rounded-md px-2 py-1.5 text-right transition-colors ${textClass}`}
                            style={{
                              backgroundColor: hasVal
                                ? `rgba(15, 118, 110, ${alpha.toFixed(3)})`
                                : 'transparent',
                            }}
                          >
                            {hasVal ? cell.value.toLocaleString() : '—'}
                          </div>
                        </td>
                      );
                    })}
                    <td className="py-2 px-2.5 text-right font-bold text-slate-900 border-l border-slate-200 whitespace-nowrap">
                      {row.rowTotal.toLocaleString()}
                      <span className="text-[10px] font-normal text-slate-500 ml-0.5">
                        {unitLabel}
                      </span>
                    </td>
                    <td className="py-2 pl-2 text-right text-slate-600 whitespace-nowrap">
                      {row.rowShare}%
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50/80 font-bold text-slate-900 tabular-nums">
                  <td className="py-2.5 pr-3 sticky left-0 bg-slate-50/95 z-10">合計</td>
                  {matrix.columns.map((col) => (
                    <td key={col.key} className="py-2.5 px-2 text-right whitespace-nowrap">
                      {col.total.toLocaleString()}
                    </td>
                  ))}
                  <td className="py-2.5 px-2.5 text-right border-l border-slate-200 whitespace-nowrap">
                    {matrix.grandTotal.toLocaleString()}
                    <span className="text-[10px] font-normal text-slate-500 ml-0.5">
                      {unitLabel}
                    </span>
                  </td>
                  <td className="py-2.5 pl-2 text-right">100%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* Site-Factor Risk Impact Table */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">環境・現場要因別の蓄積リスク比較</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            排水溝・ゴミ箱の有無・蓄積状態・人通りごとに、1件あたりの平均規模と多量・大量発生率を比較します。
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[560px]">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-semibold whitespace-nowrap">要因カテゴリ</th>
                <th className="py-2 px-3 font-semibold whitespace-nowrap">条件</th>
                <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">件数</th>
                <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">推定個数</th>
                <th className="py-2 px-3 font-semibold whitespace-nowrap min-w-[160px]">
                  平均個数 / 件
                </th>
                <th className="py-2 pl-2 text-right font-semibold whitespace-nowrap">
                  多量・大量比率
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {factors.map((row) => {
                const barPct = Math.min(100, Math.round((row.avgItems / maxFactorAvg) * 100));
                return (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap">{row.group}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      {row.label}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-700 whitespace-nowrap">
                      {row.reportCount}件
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-700 whitespace-nowrap">
                      {row.estimatedItems.toLocaleString()}個
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2.5">
                        <span className="font-bold text-slate-900 w-12 text-right shrink-0">
                          {row.avgItems}個
                        </span>
                        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-teal-600 rounded-full"
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td
                      className={`py-2.5 pl-2 text-right font-bold whitespace-nowrap ${
                        row.highSeverityShare >= 35 ? 'text-amber-700' : 'text-slate-700'
                      }`}
                    >
                      {row.highSeverityShare}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

interface TemporalCleanupLensProps {
  reports: LitterReport[];
  metric: AnalyticsMetricBasis;
}

export function TemporalCleanupLens({ reports, metric }: TemporalCleanupLensProps) {
  const [trendMode, setTrendMode] = useState<'daily' | 'cumulative'>('daily');

  const temporal = useMemo(() => computeTemporalPatterns(reports), [reports]);
  const cleanup = useMemo(() => computeCleanupEffect(reports), [reports]);

  const metricKey = metric === 'items' ? 'estimatedItems' : 'reports';
  const metricLabel = metric === 'items' ? '推定個数' : '登録件数';
  const unitLabel = metric === 'items' ? '個' : '件';

  const peakWeekdayValue = useMemo(
    () => Math.max(0, ...temporal.byWeekday.map((w) => w[metricKey])),
    [temporal.byWeekday, metricKey],
  );
  const peakTodValue = useMemo(
    () => Math.max(0, ...temporal.byTimeOfDay.map((t) => t[metricKey])),
    [temporal.byTimeOfDay, metricKey],
  );
  const maxStageAvg = useMemo(
    () => Math.max(1, ...cleanup.stages.map((s) => s.avgItems)),
    [cleanup.stages],
  );

  const peakWeekday = temporal.byWeekday.find(
    (w) => w[metricKey] === peakWeekdayValue && peakWeekdayValue > 0,
  );
  const peakTod = temporal.byTimeOfDay.find(
    (t) => t[metricKey] === peakTodValue && peakTodValue > 0,
  );

  return (
    <div className="space-y-6">
      {/* Row 1: Daily / Cumulative Trend + Cleanup Effectiveness */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {trendMode === 'daily' ? '調査日別の推移' : '累計蓄積カーブ'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {trendMode === 'daily'
                  ? '各調査日の推定個数（左軸）と登録件数（右軸）の変動を確認します。'
                  : '期間を通じた調査件数と発見ゴミ総数の累積推移を確認します。'}
              </p>
            </div>
            <div
              role="group"
              aria-label="推移表示切替"
              className="inline-flex bg-slate-100 p-0.5 rounded-lg self-start sm:self-auto"
            >
              <button
                type="button"
                aria-pressed={trendMode === 'daily'}
                onClick={() => setTrendMode('daily')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  trendMode === 'daily'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                日別推移
              </button>
              <button
                type="button"
                aria-pressed={trendMode === 'cumulative'}
                onClick={() => setTrendMode('cumulative')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  trendMode === 'cumulative'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                累計蓄積
              </button>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={temporal.dailySeries}
                margin={{ top: 6, right: 8, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis
                  yAxisId="left"
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#0F766E' }}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#EA580C' }}
                />
                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '10px' }} />
                <Area
                  yAxisId="left"
                  type="monotone"
                  dataKey={trendMode === 'daily' ? 'estimatedItems' : 'cumulativeItems'}
                  name={trendMode === 'daily' ? '推定個数' : '累計推定個数'}
                  stroke="#0F766E"
                  strokeWidth={2.5}
                  fill="#CCFBF1"
                  fillOpacity={0.55}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey={trendMode === 'daily' ? 'reports' : 'cumulativeReports'}
                  name={trendMode === 'daily' ? '登録件数' : '累計登録件数'}
                  stroke="#EA580C"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center gap-4 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-teal-700 inline-block" />
              {trendMode === 'daily' ? '推定個数（左軸）' : '累計推定個数（左軸）'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-orange-600 inline-block" />
              {trendMode === 'daily' ? '登録件数（右軸）' : '累計登録件数（右軸）'}
            </span>
          </div>
        </section>

        {/* Cleanup Before / After / Routine Effectiveness */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">清掃活動の効果・再蓄積分析</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              清掃前・清掃後・通常調査の1件あたり平均個数から清掃効果と再堆積の傾向を評価します。
            </p>
          </div>

          {cleanup.hasBeforeAfterData ? (
            <div className="grid grid-cols-2 divide-x divide-slate-200 py-3 bg-slate-50/80 rounded-xl tabular-nums">
              <div className="px-4">
                <div className="text-[11px] text-slate-500 font-medium">清掃前→後の減少率</div>
                <div
                  className={`text-2xl font-bold mt-0.5 ${
                    (cleanup.reductionRatePct ?? 0) >= 0 ? 'text-teal-800' : 'text-amber-700'
                  }`}
                >
                  {cleanup.reductionRatePct !== null
                    ? `${cleanup.reductionRatePct >= 0 ? '-' : '+'}${Math.abs(cleanup.reductionRatePct)}%`
                    : '—'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">1件あたり平均個数ベース</div>
              </div>
              <div className="px-4">
                <div className="text-[11px] text-slate-500 font-medium">通常時の再蓄積水準</div>
                <div className="text-2xl font-bold text-slate-900 mt-0.5">
                  {cleanup.reaccumulationRatioPct !== null
                    ? `${cleanup.reaccumulationRatioPct}%`
                    : '—'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">清掃前の平均規模を100%として</div>
              </div>
            </div>
          ) : (
            <div className="px-4 py-3 bg-slate-50 rounded-xl text-xs text-slate-600">
              現在の絞り込み範囲には「清掃前」「清掃後」の両方の記録が揃っていません。
            </div>
          )}

          <div className="divide-y divide-slate-100 tabular-nums">
            {cleanup.stages.map((s) => {
              const barPct =
                s.reportCount > 0 ? Math.min(100, Math.round((s.avgItems / maxStageAvg) * 100)) : 0;
              const barColor =
                s.stage === 'before_cleanup'
                  ? 'bg-amber-600'
                  : s.stage === 'after_cleanup'
                    ? 'bg-teal-600'
                    : 'bg-sky-600';
              return (
                <div key={s.stage} className="py-3 space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-900">{s.label}</span>
                    <span className="text-slate-600">
                      {s.reportCount}件 · 推定{s.estimatedItems.toLocaleString()}個 · 多量率{' '}
                      {s.highSeverityShare}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                    <span className="text-xs font-bold text-slate-900 w-16 text-right shrink-0">
                      {s.avgItems}個/件
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Row 2: Weekday & Time-of-Day Breakdown (JST) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">曜日別の発見傾向（{metricLabel}）</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                週末のレジャー利用や平日通学など、曜日による発生リズムを把握します（日本時間）。
              </p>
            </div>
            {peakWeekday && (
              <span className="text-xs font-semibold text-teal-800 whitespace-nowrap tabular-nums">
                最多：{peakWeekday.label}曜（{peakWeekday[metricKey].toLocaleString()}
                {unitLabel}）
              </span>
            )}
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={temporal.byWeekday}
                margin={{ top: 6, right: 10, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip
                  formatter={(value) => [
                    `${Number(value ?? 0).toLocaleString()} ${unitLabel}`,
                    metricLabel,
                  ]}
                  contentStyle={{ fontSize: '12px', borderRadius: '10px' }}
                />
                <Bar dataKey={metricKey} radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  {temporal.byWeekday.map((entry) => (
                    <Cell
                      key={entry.label}
                      fill={
                        entry[metricKey] === peakWeekdayValue && peakWeekdayValue > 0
                          ? '#0F766E'
                          : '#99D5CF'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                時間帯別の発見傾向（{metricLabel}）
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                早朝〜夜間の調査時間帯ごとの発見ボリュームを比較します（日本時間）。
              </p>
            </div>
            {peakTod && (
              <span className="text-xs font-semibold text-teal-800 whitespace-nowrap tabular-nums">
                最多：{peakTod.label}（{peakTod.rangeLabel}）
              </span>
            )}
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={temporal.byTimeOfDay}
                margin={{ top: 6, right: 10, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip
                  formatter={(value) => [
                    `${Number(value ?? 0).toLocaleString()} ${unitLabel}`,
                    metricLabel,
                  ]}
                  labelFormatter={(label) => {
                    const found = temporal.byTimeOfDay.find((t) => t.label === label);
                    return found ? `${found.label}（${found.rangeLabel}）` : String(label);
                  }}
                  contentStyle={{ fontSize: '12px', borderRadius: '10px' }}
                />
                <Bar dataKey={metricKey} radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  {temporal.byTimeOfDay.map((entry) => (
                    <Cell
                      key={entry.id}
                      fill={
                        entry[metricKey] === peakTodValue && peakTodValue > 0
                          ? '#0369A1'
                          : '#93C5FD'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
    </div>
  );
}

interface CompareEffortLensProps {
  reports: LitterReport[];
  areas: SurveyArea[];
  sessions: SurveySession[];
  byAreaEffort: AreaEffortStat[];
}

export function CompareEffortLens({
  reports,
  areas,
  sessions,
  byAreaEffort,
}: CompareEffortLensProps) {
  const [compareMode, setCompareMode] = useState<'preset' | 'area' | 'category'>('preset');
  const [presetId, setPresetId] = useState<string>(EXTENDED_COMPARISON_PRESETS[0].id);
  const [areaA, setAreaA] = useState<string>(areas[0]?.id ?? '');
  const [areaB, setAreaB] = useState<string>(areas[1]?.id ?? areas[0]?.id ?? '');
  const [catA, setCatA] = useState<LitterCategory>('plastic');
  const [catB, setCatB] = useState<LitterCategory>('tobacco');

  const resolvedAreaA = areas.some((a) => a.id === areaA) ? areaA : (areas[0]?.id ?? '');
  const resolvedAreaB = areas.some((a) => a.id === areaB)
    ? areaB
    : (areas[1]?.id ?? areas[0]?.id ?? '');

  const comparison = useMemo(() => {
    if (compareMode === 'preset') {
      return compareCustomGroups(reports, areas, { mode: 'preset', presetId });
    }
    if (compareMode === 'area') {
      return compareCustomGroups(reports, areas, {
        mode: 'area',
        areaA: resolvedAreaA,
        areaB: resolvedAreaB,
      });
    }
    return compareCustomGroups(reports, areas, { mode: 'category', catA, catB });
  }, [reports, areas, compareMode, presetId, resolvedAreaA, resolvedAreaB, catA, catB]);

  const teamCoverage = useMemo(
    () => computeTeamCoverage(reports, areas, sessions),
    [reports, areas, sessions],
  );

  const comparisonRows = [
    {
      label: '登録件数',
      valA: `${comparison.groupA.count.toLocaleString()}件`,
      valB: `${comparison.groupB.count.toLocaleString()}件`,
      diff: comparison.groupA.count - comparison.groupB.count,
      unit: '件',
    },
    {
      label: '推定ゴミ総数',
      valA: `${comparison.groupA.totalItems.toLocaleString()}個`,
      valB: `${comparison.groupB.totalItems.toLocaleString()}個`,
      diff: comparison.groupA.totalItems - comparison.groupB.totalItems,
      unit: '個',
    },
    {
      label: '1件あたり平均個数',
      valA: `${comparison.groupA.avgItems}個/件`,
      valB: `${comparison.groupB.avgItems}個/件`,
      diff: Math.round((comparison.groupA.avgItems - comparison.groupB.avgItems) * 10) / 10,
      unit: '個',
    },
    {
      label: 'プラスチック関連比率',
      valA: `${comparison.groupA.plasticShare}%`,
      valB: `${comparison.groupB.plasticShare}%`,
      diff: comparison.groupA.plasticShare - comparison.groupB.plasticShare,
      unit: 'pt',
    },
    {
      label: '多量・大量比率',
      valA: `${comparison.groupA.highSeverityShare}%`,
      valB: `${comparison.groupB.highSeverityShare}%`,
      diff: comparison.groupA.highSeverityShare - comparison.groupB.highSeverityShare,
      unit: 'pt',
    },
    {
      label: '排水溝・水辺付近の割合',
      valA: `${comparison.groupA.nearDrainShare}%`,
      valB: `${comparison.groupB.nearDrainShare}%`,
      diff: comparison.groupA.nearDrainShare - comparison.groupB.nearDrainShare,
      unit: 'pt',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Flexible 2-Group Comparison Builder */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">2グループ比較分析</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              条件プリセット、任意の2エリア間、または2つのゴミ種類間を並べて差分を検証します。
            </p>
          </div>
          <div
            role="group"
            aria-label="比較モード切替"
            className="inline-flex bg-slate-100 p-0.5 rounded-lg self-start lg:self-auto"
          >
            {[
              { id: 'preset', label: 'プリセット比較' },
              { id: 'area', label: 'エリア間比較' },
              { id: 'category', label: '種類間比較' },
            ].map((m) => {
              const active = compareMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCompareMode(m.id as 'preset' | 'area' | 'category')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Dynamic Selector Row */}
        <div className="flex flex-wrap items-center gap-3 pb-1">
          {compareMode === 'preset' && (
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold whitespace-nowrap">比較軸</span>
              <select
                aria-label="比較プリセット"
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
                className="px-3 py-2 text-xs font-medium text-slate-900 border border-slate-300 rounded-xl bg-white"
              >
                {EXTENDED_COMPARISON_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {compareMode === 'area' && (
            <>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <span className="font-semibold text-teal-800 whitespace-nowrap">グループA</span>
                <select
                  aria-label="比較エリアA"
                  value={resolvedAreaA}
                  onChange={(e) => setAreaA(e.target.value)}
                  className="px-3 py-2 text-xs font-medium text-slate-900 border border-slate-300 rounded-xl bg-white"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-xs font-bold text-slate-400">vs</span>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <span className="font-semibold text-slate-700 whitespace-nowrap">グループB</span>
                <select
                  aria-label="比較エリアB"
                  value={resolvedAreaB}
                  onChange={(e) => setAreaB(e.target.value)}
                  className="px-3 py-2 text-xs font-medium text-slate-900 border border-slate-300 rounded-xl bg-white"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}

          {compareMode === 'category' && (
            <>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <span className="font-semibold text-teal-800 whitespace-nowrap">グループA</span>
                <select
                  aria-label="比較種類A"
                  value={catA}
                  onChange={(e) => setCatA(e.target.value as LitterCategory)}
                  className="px-3 py-2 text-xs font-medium text-slate-900 border border-slate-300 rounded-xl bg-white"
                >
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
              <span className="text-xs font-bold text-slate-400">vs</span>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <span className="font-semibold text-slate-700 whitespace-nowrap">グループB</span>
                <select
                  aria-label="比較種類B"
                  value={catB}
                  onChange={(e) => setCatB(e.target.value as LitterCategory)}
                  className="px-3 py-2 text-xs font-medium text-slate-900 border border-slate-300 rounded-xl bg-white"
                >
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
            </>
          )}

          {comparison.avgItemsDeltaPct !== null && (
            <span className="ml-auto text-xs text-slate-600 tabular-nums">
              平均個数差（A vs B）：
              <strong
                className={`ml-1 font-bold ${
                  comparison.avgItemsDeltaPct > 0
                    ? 'text-amber-700'
                    : comparison.avgItemsDeltaPct < 0
                      ? 'text-teal-800'
                      : 'text-slate-700'
                }`}
              >
                {comparison.avgItemsDeltaPct > 0 ? '+' : ''}
                {comparison.avgItemsDeltaPct}%
              </strong>
            </span>
          )}
        </div>

        {/* Comparison Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[480px]">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-3 text-left font-semibold">指標</th>
                <th className="py-2.5 px-3 text-right font-bold text-teal-900 bg-teal-50/50 rounded-tl-lg">
                  A：{comparison.groupA.label}
                </th>
                <th className="py-2.5 px-3 text-right font-bold text-slate-800 bg-slate-50">
                  B：{comparison.groupB.label}
                </th>
                <th className="py-2.5 pl-3 text-right font-semibold whitespace-nowrap">差分 (A − B)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {comparisonRows.map((row) => (
                <tr key={row.label} className="hover:bg-slate-50/60">
                  <td className="py-2.5 pr-3 font-medium text-slate-700">{row.label}</td>
                  <td className="py-2.5 px-3 text-right font-bold text-slate-900 bg-teal-50/25">
                    {row.valA}
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold text-slate-700 bg-slate-50/50">
                    {row.valB}
                  </td>
                  <td
                    className={`py-2.5 pl-3 text-right font-semibold whitespace-nowrap ${
                      row.diff > 0
                        ? 'text-amber-700'
                        : row.diff < 0
                          ? 'text-teal-800'
                          : 'text-slate-400'
                    }`}
                  >
                    {row.diff > 0 ? '+' : ''}
                    {row.diff.toLocaleString()}
                    {row.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Row 2: Area Effort Efficiency + Anonymous Team Coverage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">エリア別の調査量・発見効率</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              調査時間の偏りを考慮し、1時間あたりの発見件数・発見個数で公平に比較します。
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">調査エリア</th>
                  <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">件数</th>
                  <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">推定個数</th>
                  <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">調査時間</th>
                  <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">件/時間</th>
                  <th className="py-2 pl-2 text-right font-semibold whitespace-nowrap">個/時間</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {byAreaEffort.map((row) => {
                  const itemsPerHour =
                    row.totalMinutes > 0
                      ? Math.round((row.estimatedItems / (row.totalMinutes / 60)) * 10) / 10
                      : null;
                  return (
                    <tr key={row.areaId} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">{row.areaName}</td>
                      <td className="py-2.5 px-2 text-right text-slate-700">{row.reportCount}件</td>
                      <td className="py-2.5 px-2 text-right text-slate-700">
                        {row.estimatedItems.toLocaleString()}個
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-600 whitespace-nowrap">
                        {row.totalMinutes > 0 ? `${row.totalMinutes}分` : '未記録'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-teal-800">
                        {row.reportsPerHour !== null ? `${row.reportsPerHour}` : '—'}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-bold text-slate-900">
                        {itemsPerHour !== null ? `${itemsPerHour.toLocaleString()}` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">調査チーム別カバレッジ</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              匿名調査者ID（SURV-*）ごとの記録実績と担当傾向です。個人情報は表示しません。
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2 font-semibold whitespace-nowrap">匿名ID</th>
                  <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">件数</th>
                  <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">推定個数</th>
                  <th className="py-2 pl-2 font-semibold">主な担当エリア・種類</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {teamCoverage.map((team) => (
                  <tr key={team.anonymousReporterId} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-2 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {team.anonymousReporterId}
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold text-slate-900 whitespace-nowrap">
                      {team.reportCount}件
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-700 whitespace-nowrap">
                      {team.estimatedItems.toLocaleString()}個
                    </td>
                    <td className="py-2.5 pl-2 text-slate-600 truncate max-w-[180px]">
                      {team.primaryAreaName} · {team.primaryCategoryLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
