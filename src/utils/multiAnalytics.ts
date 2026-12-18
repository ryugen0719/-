import {
  CATEGORY_GROUP_LIST,
  CATEGORY_LIST,
  CATEGORY_META,
  CLEANUP_STATE_LABELS,
  CONDITION_LABELS,
  ENVIRONMENT_LIST,
  FOOT_TRAFFIC_LABELS,
  MICRO_SPOT_LIST,
  SPOT_GROUP_LIST,
  getCategoryGroup,
  getSpotGroup,
  isPlasticRelatedCategory,
  type CleanupState,
  type FootTraffic,
  type LitterCategory,
  type LitterCondition,
  type LitterReport,
  type SurveyArea,
  type SurveySession,
} from '../types/litter';
import {
  COMPARISON_PRESETS,
  effectiveItemEstimate,
  type ComparisonPreset,
} from './litterAnalytics';

export type AnalyticsMetricBasis = 'items' | 'count';
export type AnalyticsDateRange = 'all' | '7d' | '30d' | '90d';
export type CrossTabAxisId =
  | 'spot_group_category_group'
  | 'spot_category'
  | 'area_category'
  | 'env_category'
  | 'condition_spot';

export interface AnalyticsSliceFilter {
  areaId: string;
  dateRange: AnalyticsDateRange;
  category: LitterCategory | 'all';
}

export const DEFAULT_ANALYTICS_SLICE: AnalyticsSliceFilter = {
  areaId: 'all',
  dateRange: 'all',
  category: 'all',
};

export const CROSS_TAB_AXES: Array<{ id: CrossTabAxisId; label: string; description: string }> = [
  {
    id: 'spot_group_category_group',
    label: '場所カテゴリー × ゴミ大分類',
    description: '4つの場所カテゴリー（水辺・吹き溜まり・滞留点・動線）と4つのゴミ大分類の関係を俯瞰し、対策方針を整理します。',
  },
  {
    id: 'spot_category',
    label: '落ちていた場所 × ゴミの種類',
    description: 'どの種類のゴミがどの具体的な場所（排水溝・草むら・死角等）に集中しているかを詳細に可視化します。',
  },
  {
    id: 'area_category',
    label: '調査エリア × ゴミの種類',
    description: 'エリアごとのゴミ組成の違いを把握し、地域別の優先対策を検討します。',
  },
  {
    id: 'env_category',
    label: '周辺環境 × ゴミの種類',
    description: '河川・水路・商業地・学校周辺など土地利用別の発生傾向を比較します。',
  },
  {
    id: 'condition_spot',
    label: '蓄積状態 × 落ちていた場所',
    description: '散乱・集中・堆積のどの状態がどの場所に定着しやすいかを特定します。',
  },
];

export const EXTENDED_COMPARISON_PRESETS: ComparisonPreset[] = [
  ...COMPARISON_PRESETS,
  {
    id: 'cleanup-before-vs-after',
    label: '清掃前 vs 清掃後',
    groupALabel: '清掃前',
    groupBLabel: '清掃後',
    filterA: (r) => r.cleanupState === 'before_cleanup',
    filterB: (r) => r.cleanupState === 'after_cleanup',
  },
  {
    id: 'no-bin-vs-has-bin',
    label: '近くにゴミ箱なし vs ゴミ箱あり',
    groupALabel: '近くにゴミ箱なし',
    groupBLabel: 'ゴミ箱あり',
    filterA: (r) => r.hasTrashBin === false,
    filterB: (r) => r.hasTrashBin === true,
  },
  {
    id: 'traffic-high-vs-low',
    label: '人通りが多い場所 vs 少ない場所',
    groupALabel: '人通り：多い',
    groupBLabel: '人通り：少ない',
    filterA: (r) => r.footTraffic === 'high',
    filterB: (r) => r.footTraffic === 'low',
  },
];

export function sliceAnalyticsReports(
  reports: LitterReport[],
  slice: AnalyticsSliceFilter,
  nowMs: number = Date.now(),
): LitterReport[] {
  let cutoffMs = 0;
  if (slice.dateRange === '7d') cutoffMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  else if (slice.dateRange === '30d') cutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  else if (slice.dateRange === '90d') cutoffMs = nowMs - 90 * 24 * 60 * 60 * 1000;

  return reports.filter((r) => {
    if (r.status === 'archived') return false;
    if (slice.areaId !== 'all' && r.areaId !== slice.areaId) return false;
    if (slice.category !== 'all' && r.category !== slice.category) return false;
    if (cutoffMs > 0) {
      const obsMs = Date.parse(r.observedAt);
      if (Number.isNaN(obsMs) || obsMs < cutoffMs) return false;
    }
    return true;
  });
}

export interface CrossTabCell {
  colKey: string;
  value: number;
  reportCount: number;
  estimatedItems: number;
  intensity: number; // 0..1 relative to matrix maxCell
}

export interface CrossTabRow {
  rowKey: string;
  rowLabel: string;
  rowTotal: number;
  rowShare: number;
  cells: CrossTabCell[];
}

export interface CrossTabMatrix {
  axisId: CrossTabAxisId;
  metric: AnalyticsMetricBasis;
  columns: Array<{ key: string; label: string; shortLabel: string; color?: string; total: number }>;
  rows: CrossTabRow[];
  grandTotal: number;
  maxCellValue: number;
  topPair: { rowLabel: string; colLabel: string; value: number; share: number } | null;
}

export function buildCrossTabMatrix(
  reports: LitterReport[],
  areas: SurveyArea[],
  axisId: CrossTabAxisId,
  metric: AnalyticsMetricBasis,
): CrossTabMatrix {
  const active = reports.filter((r) => r.status !== 'archived');

  let rowDefs: Array<{ key: string; label: string }>;
  let colDefs: Array<{ key: string; label: string; shortLabel: string; color?: string }>;
  let getRowKey: (r: LitterReport) => string;
  let getColKey: (r: LitterReport) => string;

  if (axisId === 'spot_group_category_group') {
    rowDefs = SPOT_GROUP_LIST.map((sg) => ({ key: sg.id, label: sg.label }));
    colDefs = CATEGORY_GROUP_LIST.map((cg) => ({
      key: cg.id,
      label: cg.label,
      shortLabel: cg.shortLabel,
      color: cg.color,
    }));
    getRowKey = (r) => getSpotGroup(r.spotType);
    getColKey = (r) => getCategoryGroup(r.category);
  } else if (axisId === 'spot_category') {
    rowDefs = MICRO_SPOT_LIST.map((s) => ({ key: s.id, label: s.label }));
    colDefs = CATEGORY_LIST.map((c) => ({
      key: c.id,
      label: c.label,
      shortLabel: c.shortLabel,
      color: c.color,
    }));
    getRowKey = (r) => r.spotType ?? 'other_spot';
    getColKey = (r) => r.category;
  } else if (axisId === 'area_category') {
    rowDefs = areas.map((a) => ({ key: a.id, label: a.name }));
    colDefs = CATEGORY_LIST.map((c) => ({
      key: c.id,
      label: c.label,
      shortLabel: c.shortLabel,
      color: c.color,
    }));
    getRowKey = (r) => r.areaId;
    getColKey = (r) => r.category;
  } else if (axisId === 'env_category') {
    rowDefs = ENVIRONMENT_LIST.map((e) => ({ key: e.id, label: e.label }));
    colDefs = CATEGORY_LIST.map((c) => ({
      key: c.id,
      label: c.label,
      shortLabel: c.shortLabel,
      color: c.color,
    }));
    getRowKey = (r) => r.environment;
    getColKey = (r) => r.category;
  } else {
    const conditions: LitterCondition[] = ['piled', 'concentrated', 'scattered'];
    rowDefs = conditions.map((c) => ({ key: c, label: CONDITION_LABELS[c].split('（')[0] }));
    colDefs = MICRO_SPOT_LIST.map((s) => ({
      key: s.id,
      label: s.label,
      shortLabel: s.shortLabel,
      color: s.color,
    }));
    getRowKey = (r) => r.condition;
    getColKey = (r) => r.spotType ?? 'other_spot';
  }

  const cellMap = new Map<string, { reportCount: number; estimatedItems: number }>();
  for (const r of active) {
    const rk = getRowKey(r);
    const ck = getColKey(r);
    const key = `${rk}__${ck}`;
    const prev = cellMap.get(key) ?? { reportCount: 0, estimatedItems: 0 };
    prev.reportCount += 1;
    prev.estimatedItems += effectiveItemEstimate(r);
    cellMap.set(key, prev);
  }

  // Filter out empty columns so the matrix stays clean and scannable
  const colTotals = new Map<string, number>();
  for (const col of colDefs) {
    let sum = 0;
    for (const row of rowDefs) {
      const cell = cellMap.get(`${row.key}__${col.key}`);
      if (cell) sum += metric === 'items' ? cell.estimatedItems : cell.reportCount;
    }
    colTotals.set(col.key, sum);
  }

  const visibleCols = colDefs
    .map((c) => ({ ...c, total: colTotals.get(c.key) ?? 0 }))
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total);

  let maxCellValue = 0;
  let grandTotal = 0;

  const rawRows = rowDefs
    .map((row) => {
      let rowTotal = 0;
      const rawCells = visibleCols.map((col) => {
        const stat = cellMap.get(`${row.key}__${col.key}`) ?? { reportCount: 0, estimatedItems: 0 };
        const value = metric === 'items' ? stat.estimatedItems : stat.reportCount;
        rowTotal += value;
        if (value > maxCellValue) maxCellValue = value;
        return {
          colKey: col.key,
          value,
          reportCount: stat.reportCount,
          estimatedItems: stat.estimatedItems,
        };
      });
      grandTotal += rowTotal;
      return { rowKey: row.key, rowLabel: row.label, rowTotal, rawCells };
    })
    .filter((row) => row.rowTotal > 0)
    .sort((a, b) => b.rowTotal - a.rowTotal);

  let topPair: CrossTabMatrix['topPair'] = null;
  const colLabelMap = new Map(visibleCols.map((c) => [c.key, c.label]));

  const rows: CrossTabRow[] = rawRows.map((row) => ({
    rowKey: row.rowKey,
    rowLabel: row.rowLabel,
    rowTotal: row.rowTotal,
    rowShare: grandTotal > 0 ? Math.round((row.rowTotal / grandTotal) * 1000) / 10 : 0,
    cells: row.rawCells.map((cell) => {
      if (cell.value > 0 && (!topPair || cell.value > topPair.value)) {
        topPair = {
          rowLabel: row.rowLabel,
          colLabel: colLabelMap.get(cell.colKey) ?? cell.colKey,
          value: cell.value,
          share: grandTotal > 0 ? Math.round((cell.value / grandTotal) * 1000) / 10 : 0,
        };
      }
      return {
        ...cell,
        intensity: maxCellValue > 0 ? cell.value / maxCellValue : 0,
      };
    }),
  }));

  return {
    axisId,
    metric,
    columns: visibleCols,
    rows,
    grandTotal,
    maxCellValue,
    topPair,
  };
}

export interface SiteFactorImpactRow {
  id: string;
  group: string;
  label: string;
  reportCount: number;
  estimatedItems: number;
  avgItems: number;
  highSeverityShare: number;
}

export function computeSiteFactorImpacts(reports: LitterReport[]): SiteFactorImpactRow[] {
  const active = reports.filter((r) => r.status !== 'archived');

  const summarize = (
    id: string,
    group: string,
    label: string,
    subset: LitterReport[],
  ): SiteFactorImpactRow => {
    const count = subset.length;
    const items = subset.reduce((s, r) => s + effectiveItemEstimate(r), 0);
    const highCount = subset.filter(
      (r) => r.quantityLevel === 'high' || r.quantityLevel === 'massive',
    ).length;
    return {
      id,
      group,
      label,
      reportCount: count,
      estimatedItems: items,
      avgItems: count > 0 ? Math.round((items / count) * 10) / 10 : 0,
      highSeverityShare: count > 0 ? Math.round((highCount / count) * 100) : 0,
    };
  };

  const conditions: LitterCondition[] = ['piled', 'concentrated', 'scattered'];
  const traffics: FootTraffic[] = ['high', 'medium', 'low'];

  const rows: SiteFactorImpactRow[] = [
    summarize(
      'near-drain-yes',
      '水辺・排水',
      '排水溝・水辺付近',
      active.filter(
        (r) =>
          Boolean(r.nearDrain) ||
          r.spotType === 'drain' ||
          r.spotType === 'riverbank' ||
          r.environment === 'river' ||
          r.environment === 'waterway',
      ),
    ),
    summarize(
      'near-drain-no',
      '水辺・排水',
      '排水溝・水辺以外',
      active.filter(
        (r) =>
          !r.nearDrain &&
          r.spotType !== 'drain' &&
          r.spotType !== 'riverbank' &&
          r.environment !== 'river' &&
          r.environment !== 'waterway',
      ),
    ),
    summarize(
      'bin-no',
      'ゴミ箱環境',
      '近くにゴミ箱なし',
      active.filter((r) => r.hasTrashBin === false),
    ),
    summarize(
      'bin-yes',
      'ゴミ箱環境',
      '近くにゴミ箱あり',
      active.filter((r) => r.hasTrashBin === true),
    ),
    ...conditions.map((c) =>
      summarize(
        `cond-${c}`,
        '蓄積状態',
        `状態：${CONDITION_LABELS[c].split('（')[0]}`,
        active.filter((r) => r.condition === c),
      ),
    ),
    ...traffics.map((t) =>
      summarize(
        `traffic-${t}`,
        '人通り',
        `人通り：${FOOT_TRAFFIC_LABELS[t]}`,
        active.filter((r) => r.footTraffic === t),
      ),
    ),
  ];

  return rows.filter((r) => r.reportCount > 0);
}

export interface CleanupStageStat {
  stage: CleanupState;
  label: string;
  reportCount: number;
  estimatedItems: number;
  avgItems: number;
  highSeverityShare: number;
}

export interface CleanupEffectSummary {
  stages: CleanupStageStat[];
  reductionRatePct: number | null;
  reaccumulationRatioPct: number | null;
  hasBeforeAfterData: boolean;
}

export function computeCleanupEffect(reports: LitterReport[]): CleanupEffectSummary {
  const active = reports.filter((r) => r.status !== 'archived');
  const order: CleanupState[] = ['before_cleanup', 'after_cleanup', 'routine'];

  const stages: CleanupStageStat[] = order.map((stage) => {
    const subset = active.filter((r) => (r.cleanupState ?? 'routine') === stage);
    const count = subset.length;
    const items = subset.reduce((s, r) => s + effectiveItemEstimate(r), 0);
    const highCount = subset.filter(
      (r) => r.quantityLevel === 'high' || r.quantityLevel === 'massive',
    ).length;
    return {
      stage,
      label: CLEANUP_STATE_LABELS[stage],
      reportCount: count,
      estimatedItems: items,
      avgItems: count > 0 ? Math.round((items / count) * 10) / 10 : 0,
      highSeverityShare: count > 0 ? Math.round((highCount / count) * 100) : 0,
    };
  });

  const before = stages[0];
  const after = stages[1];
  const routine = stages[2];

  const hasBeforeAfterData = before.reportCount > 0 && after.reportCount > 0;
  const reductionRatePct =
    hasBeforeAfterData && before.avgItems > 0
      ? Math.round(((before.avgItems - after.avgItems) / before.avgItems) * 100)
      : null;

  const reaccumulationRatioPct =
    before.reportCount > 0 && routine.reportCount > 0 && before.avgItems > 0
      ? Math.round((routine.avgItems / before.avgItems) * 100)
      : null;

  return {
    stages,
    reductionRatePct,
    reaccumulationRatioPct,
    hasBeforeAfterData,
  };
}

export interface WeekdayBucket {
  dayIndex: number; // 0=Mon..6=Sun
  label: string;
  reports: number;
  estimatedItems: number;
  avgItems: number;
}

export interface TimeOfDayBucket {
  id: string;
  label: string;
  rangeLabel: string;
  reports: number;
  estimatedItems: number;
  avgItems: number;
}

export interface CumulativeTimeSeriesPoint {
  date: string;
  isoDate: string;
  reports: number;
  estimatedItems: number;
  cumulativeReports: number;
  cumulativeItems: number;
}

export interface TemporalPatternsResult {
  byWeekday: WeekdayBucket[];
  byTimeOfDay: TimeOfDayBucket[];
  dailySeries: CumulativeTimeSeriesPoint[];
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKDAY_LABELS_MON_FIRST = ['月', '火', '水', '木', '金', '土', '日'];

export function computeTemporalPatterns(reports: LitterReport[]): TemporalPatternsResult {
  const active = reports.filter((r) => r.status !== 'archived');

  const weekdayAcc = WEEKDAY_LABELS_MON_FIRST.map((label, idx) => ({
    dayIndex: idx,
    label,
    reports: 0,
    estimatedItems: 0,
  }));

  const todDefs = [
    { id: 'early', label: '早朝', rangeLabel: '5〜8時', min: 5, max: 8 },
    { id: 'morning', label: '午前', rangeLabel: '9〜11時', min: 9, max: 11 },
    { id: 'noon', label: '昼', rangeLabel: '12〜14時', min: 12, max: 14 },
    { id: 'evening', label: '夕方', rangeLabel: '15〜17時', min: 15, max: 17 },
    { id: 'night', label: '夜間', rangeLabel: '18〜4時', min: 18, max: 23 },
  ];
  const todAcc = todDefs.map((d) => ({
    id: d.id,
    label: d.label,
    rangeLabel: d.rangeLabel,
    reports: 0,
    estimatedItems: 0,
  }));

  const dateMap = new Map<string, { reports: number; items: number }>();

  for (const r of active) {
    const ms = Date.parse(r.observedAt);
    if (Number.isNaN(ms)) continue;
    const jst = new Date(ms + JST_OFFSET_MS);
    const items = effectiveItemEstimate(r);

    // JS getUTCDay(): 0=Sun, 1=Mon..6=Sat -> convert to Mon=0..Sun=6
    const monFirstIdx = (jst.getUTCDay() + 6) % 7;
    weekdayAcc[monFirstIdx].reports += 1;
    weekdayAcc[monFirstIdx].estimatedItems += items;

    const hour = jst.getUTCHours();
    let todIdx = 4; // night default (18..23 or 0..4)
    if (hour >= 5 && hour <= 8) todIdx = 0;
    else if (hour >= 9 && hour <= 11) todIdx = 1;
    else if (hour >= 12 && hour <= 14) todIdx = 2;
    else if (hour >= 15 && hour <= 17) todIdx = 3;
    todAcc[todIdx].reports += 1;
    todAcc[todIdx].estimatedItems += items;

    const isoDate = jst.toISOString().slice(0, 10);
    const cur = dateMap.get(isoDate) ?? { reports: 0, items: 0 };
    cur.reports += 1;
    cur.items += items;
    dateMap.set(isoDate, cur);
  }

  let cumReports = 0;
  let cumItems = 0;
  const dailySeries: CumulativeTimeSeriesPoint[] = Array.from(dateMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([isoDate, v]) => {
      cumReports += v.reports;
      cumItems += v.items;
      return {
        isoDate,
        date: `${isoDate.slice(5, 7)}/${isoDate.slice(8, 10)}`,
        reports: v.reports,
        estimatedItems: v.items,
        cumulativeReports: cumReports,
        cumulativeItems: cumItems,
      };
    });

  return {
    byWeekday: weekdayAcc.map((w) => ({
      ...w,
      avgItems: w.reports > 0 ? Math.round((w.estimatedItems / w.reports) * 10) / 10 : 0,
    })),
    byTimeOfDay: todAcc.map((t) => ({
      ...t,
      avgItems: t.reports > 0 ? Math.round((t.estimatedItems / t.reports) * 10) / 10 : 0,
    })),
    dailySeries,
  };
}

export interface GroupComparisonMetrics {
  label: string;
  count: number;
  totalItems: number;
  avgItems: number;
  plasticShare: number;
  highSeverityShare: number;
  nearDrainShare: number;
}

export interface CustomComparisonResult {
  groupA: GroupComparisonMetrics;
  groupB: GroupComparisonMetrics;
  avgItemsDeltaPct: number | null;
}

function summarizeGroup(label: string, list: LitterReport[]): GroupComparisonMetrics {
  const count = list.length;
  const totalItems = list.reduce((s, r) => s + effectiveItemEstimate(r), 0);
  const avgItems = count > 0 ? Math.round((totalItems / count) * 10) / 10 : 0;
  const plasticShare =
    count > 0
      ? Math.round((list.filter((r) => isPlasticRelatedCategory(r.category)).length / count) * 100)
      : 0;
  const highSeverityShare =
    count > 0
      ? Math.round(
          (list.filter((r) => r.quantityLevel === 'high' || r.quantityLevel === 'massive').length /
            count) *
            100,
        )
      : 0;
  const nearDrainShare =
    count > 0
      ? Math.round(
          (list.filter(
            (r) =>
              Boolean(r.nearDrain) ||
              r.spotType === 'drain' ||
              r.spotType === 'riverbank' ||
              r.environment === 'river' ||
              r.environment === 'waterway',
          ).length /
            count) *
            100,
        )
      : 0;

  return {
    label,
    count,
    totalItems,
    avgItems,
    plasticShare,
    highSeverityShare,
    nearDrainShare,
  };
}

export function compareCustomGroups(
  reports: LitterReport[],
  areas: SurveyArea[],
  spec:
    | { mode: 'preset'; presetId: string }
    | { mode: 'area'; areaA: string; areaB: string }
    | { mode: 'category'; catA: LitterCategory; catB: LitterCategory },
): CustomComparisonResult {
  const active = reports.filter((r) => r.status !== 'archived');

  let groupA: GroupComparisonMetrics;
  let groupB: GroupComparisonMetrics;

  if (spec.mode === 'preset') {
    const preset =
      EXTENDED_COMPARISON_PRESETS.find((p) => p.id === spec.presetId) ??
      EXTENDED_COMPARISON_PRESETS[0];
    groupA = summarizeGroup(preset.groupALabel, active.filter(preset.filterA));
    groupB = summarizeGroup(preset.groupBLabel, active.filter(preset.filterB));
  } else if (spec.mode === 'area') {
    const nameA = areas.find((a) => a.id === spec.areaA)?.name ?? spec.areaA;
    const nameB = areas.find((a) => a.id === spec.areaB)?.name ?? spec.areaB;
    groupA = summarizeGroup(nameA, active.filter((r) => r.areaId === spec.areaA));
    groupB = summarizeGroup(nameB, active.filter((r) => r.areaId === spec.areaB));
  } else {
    groupA = summarizeGroup(
      CATEGORY_META[spec.catA].label,
      active.filter((r) => r.category === spec.catA),
    );
    groupB = summarizeGroup(
      CATEGORY_META[spec.catB].label,
      active.filter((r) => r.category === spec.catB),
    );
  }

  const avgItemsDeltaPct =
    groupA.count > 0 && groupB.count > 0 && groupB.avgItems > 0
      ? Math.round(((groupA.avgItems - groupB.avgItems) / groupB.avgItems) * 100)
      : null;

  return { groupA, groupB, avgItemsDeltaPct };
}

export interface TeamCoverageRow {
  anonymousReporterId: string;
  reportCount: number;
  estimatedItems: number;
  totalMinutes: number;
  primaryCategoryLabel: string;
  primaryAreaName: string;
}

export function computeTeamCoverage(
  reports: LitterReport[],
  areas: SurveyArea[],
  sessions: SurveySession[],
): TeamCoverageRow[] {
  const active = reports.filter((r) => r.status !== 'archived');
  const areaNameMap = new Map(areas.map((a) => [a.id, a.name]));

  const teamMap = new Map<
    string,
    {
      reports: number;
      items: number;
      minutes: number;
      cats: Map<LitterCategory, number>;
      areas: Map<string, number>;
    }
  >();

  for (const r of active) {
    const id = r.anonymousReporterId || 'SURV-ANON';
    const cur = teamMap.get(id) ?? {
      reports: 0,
      items: 0,
      minutes: 0,
      cats: new Map(),
      areas: new Map(),
    };
    cur.reports += 1;
    cur.items += effectiveItemEstimate(r);
    cur.cats.set(r.category, (cur.cats.get(r.category) ?? 0) + 1);
    cur.areas.set(r.areaId, (cur.areas.get(r.areaId) ?? 0) + 1);
    teamMap.set(id, cur);
  }

  for (const s of sessions) {
    const id = s.anonymousReporterId || 'SURV-ANON';
    const cur = teamMap.get(id);
    if (cur) {
      cur.minutes += s.durationMinutes;
    }
  }

  return Array.from(teamMap.entries())
    .map(([anonymousReporterId, stat]) => {
      const topCat = Array.from(stat.cats.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      const topAreaId = Array.from(stat.areas.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      return {
        anonymousReporterId,
        reportCount: stat.reports,
        estimatedItems: stat.items,
        totalMinutes: stat.minutes,
        primaryCategoryLabel: topCat ? CATEGORY_META[topCat].label : '—',
        primaryAreaName: topAreaId ? (areaNameMap.get(topAreaId) ?? topAreaId) : '—',
      };
    })
    .sort((a, b) => b.reportCount - a.reportCount);
}
