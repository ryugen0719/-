import {
  CATEGORY_GROUP_LIST,
  CATEGORY_GROUP_META,
  CATEGORY_LIST,
  CATEGORY_META,
  CONDITION_LABELS,
  COUNT_TYPE_LABELS,
  ENVIRONMENT_LIST,
  ENVIRONMENT_META,
  MICRO_SPOT_LIST,
  MICRO_SPOT_META,
  QUANTITY_LIST,
  QUANTITY_META,
  SHOT_SCALE_META,
  SPOT_GROUP_LIST,
  SPOT_GROUP_META,
  getCategoryGroup,
  getSpotGroup,
  isPlasticRelatedCategory,
  type EnvironmentType,
  type LitterCategory,
  type LitterCategoryGroup,
  type LitterReport,
  type MicroSpotType,
  type QuantityLevel,
  type ReportFilters,
  type SpotCategoryGroup,
  type SurveyArea,
  type SurveySession,
} from '../types/litter';

export const DEFAULT_FILTERS: ReportFilters = {
  categories: [],
  environments: [],
  spotTypes: [],
  quantityLevels: [],
  areaId: 'all',
  dateRange: 'all',
  hasPhotoOnly: false,
  reporterQuery: '',
  searchQuery: '',
  includeFlagged: false,
};

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function findNearestSurveyArea(
  latitude: number,
  longitude: number,
  areas: SurveyArea[],
): SurveyArea | null {
  if (areas.length === 0) return null;
  let best = areas[0];
  let bestDist = haversineDistanceMeters(latitude, longitude, best.centerLat, best.centerLng);
  for (let i = 1; i < areas.length; i += 1) {
    const candidate = areas[i];
    const dist = haversineDistanceMeters(
      latitude,
      longitude,
      candidate.centerLat,
      candidate.centerLng,
    );
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

export function quantityLevelFromCount(count: number): QuantityLevel {
  if (count <= 5) return 'low';
  if (count <= 20) return 'medium';
  if (count <= 50) return 'high';
  return 'massive';
}

export function effectiveItemEstimate(report: Pick<LitterReport, 'count' | 'quantityLevel'>): number {
  if (typeof report.count === 'number' && Number.isFinite(report.count) && report.count > 0) {
    return report.count;
  }
  return QUANTITY_META[report.quantityLevel].midpoint;
}

export interface ReportFormInput {
  latitude: number | null;
  longitude: number | null;
  category: LitterCategory | '';
  subCategory: string;
  count: number | null;
  quantityLevel: QuantityLevel | '';
  countType: 'measured' | 'estimated' | 'visual';
  condition: 'scattered' | 'concentrated' | 'piled';
  environment: EnvironmentType | '';
  spotType: MicroSpotType | '';
  areaId: string;
  comment: string;
  observedAt: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export function validateReportInput(input: ReportFormInput): ValidationResult {
  const errors: Record<string, string> = {};

  if (
    input.latitude === null ||
    input.longitude === null ||
    !Number.isFinite(input.latitude) ||
    !Number.isFinite(input.longitude)
  ) {
    errors.location = '位置情報（GPSまたは地図上のタップ）を指定してください。';
  } else if (
    input.latitude < -90 ||
    input.latitude > 90 ||
    input.longitude < -180 ||
    input.longitude > 180 ||
    (input.latitude === 0 && input.longitude === 0)
  ) {
    errors.location = '不正な座標が入力されています。正しい調査地点を指定してください。';
  }

  if (!input.spotType) {
    errors.spotType = 'ゴミが落ちていた場所（排水溝・草むら等）を選択してください。';
  }

  if (!input.category) {
    errors.category = 'ゴミの種類を選択してください。';
  }

  if (!input.quantityLevel) {
    errors.quantityLevel = '回収規模（ゴミ袋換算）を選択してください。';
  }

  if (input.countType === 'measured') {
    if (input.count === null || !Number.isInteger(input.count) || input.count < 1 || input.count > 10000) {
      errors.count = '実測値を選択した場合は1以上の整数を入力してください。';
    }
  } else if (input.count !== null && (!Number.isInteger(input.count) || input.count < 0 || input.count > 10000)) {
    errors.count = '個数は0〜10,000の整数で入力してください。';
  }

  if (!input.environment) {
    errors.environment = '周辺環境を選択してください。';
  }

  if (input.comment.length > 500) {
    errors.comment = 'コメントは500文字以内で入力してください。';
  }

  if (input.subCategory.length > 80) {
    errors.subCategory = '詳細分類は80文字以内で入力してください。';
  }

  if (!input.observedAt || Number.isNaN(Date.parse(input.observedAt))) {
    errors.observedAt = '有効な調査日時を指定してください。';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export interface ProximityCheckResult {
  kind: 'none' | 'duplicate_warning' | 'repeat_survey';
  nearbyReports: LitterReport[];
  message: string | null;
}

export function checkDuplicateOrRepeatSurvey(
  latitude: number,
  longitude: number,
  category: LitterCategory,
  observedAtIso: string,
  existingReports: LitterReport[],
  excludeId?: string,
): ProximityCheckResult {
  const targetMs = Date.parse(observedAtIso);
  if (Number.isNaN(targetMs)) {
    return { kind: 'none', nearbyReports: [], message: null };
  }

  const duplicates: LitterReport[] = [];
  const repeats: LitterReport[] = [];

  for (const r of existingReports) {
    if (excludeId && r.id === excludeId) continue;
    if (r.status === 'archived') continue;
    const dist = haversineDistanceMeters(latitude, longitude, r.latitude, r.longitude);
    const diffHours = Math.abs(targetMs - Date.parse(r.observedAt)) / (1000 * 60 * 60);

    if (dist <= 15 && diffHours <= 3 && r.category === category) {
      duplicates.push(r);
    } else if (dist <= 25 && diffHours > 12) {
      repeats.push(r);
    }
  }

  if (duplicates.length > 0) {
    return {
      kind: 'duplicate_warning',
      nearbyReports: duplicates,
      message: `半径15m以内で直近3時間以内に同じ種類（${CATEGORY_META[category].label}）の投稿が${duplicates.length}件あります。重複投稿でないか確認してください。`,
    };
  }

  if (repeats.length > 0) {
    return {
      kind: 'repeat_survey',
      nearbyReports: repeats,
      message: `この地点（半径25m以内）には過去${repeats.length}件の調査履歴があります。再調査データとして時系列履歴に蓄積されます。`,
    };
  }

  return { kind: 'none', nearbyReports: [], message: null };
}

export function filterReports(
  reports: LitterReport[],
  filters: ReportFilters,
  nowMs: number = Date.now(),
): LitterReport[] {
  const q = filters.searchQuery.trim().toLowerCase();
  const rq = filters.reporterQuery.trim().toLowerCase();

  let cutoffMs = 0;
  if (filters.dateRange === '7d') cutoffMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  else if (filters.dateRange === '30d') cutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  else if (filters.dateRange === '90d') cutoffMs = nowMs - 90 * 24 * 60 * 60 * 1000;

  return reports.filter((r) => {
    if (!filters.includeFlagged && (r.status === 'archived' || r.status === 'flagged')) {
      return false;
    }
    if (filters.categories.length > 0 && !filters.categories.includes(r.category)) {
      return false;
    }
    if (filters.environments.length > 0 && !filters.environments.includes(r.environment)) {
      return false;
    }
    if (filters.spotTypes.length > 0 && (!r.spotType || !filters.spotTypes.includes(r.spotType))) {
      return false;
    }
    if (filters.quantityLevels.length > 0 && !filters.quantityLevels.includes(r.quantityLevel)) {
      return false;
    }
    if (filters.areaId !== 'all' && r.areaId !== filters.areaId) {
      return false;
    }
    if (filters.hasPhotoOnly && !r.imageUrl) {
      return false;
    }
    if (cutoffMs > 0) {
      const obsMs = Date.parse(r.observedAt);
      if (Number.isNaN(obsMs) || obsMs < cutoffMs) return false;
    }
    if (rq) {
      const repMatch =
        r.anonymousReporterId.toLowerCase().includes(rq) ||
        r.reporterDisplayName.toLowerCase().includes(rq);
      if (!repMatch) return false;
    }
    if (q) {
      const catGroupLabel = CATEGORY_GROUP_META[getCategoryGroup(r.category)].label;
      const spotGroupLabel = SPOT_GROUP_META[getSpotGroup(r.spotType)].label;
      const haystack = [
        CATEGORY_META[r.category].label,
        catGroupLabel,
        ENVIRONMENT_META[r.environment].label,
        r.spotType ? MICRO_SPOT_META[r.spotType].label : '',
        spotGroupLabel,
        r.subCategory ?? '',
        r.comment,
        r.anonymousReporterId,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export interface MarkerCluster {
  id: string;
  latitude: number;
  longitude: number;
  reports: LitterReport[];
  dominantCategory: LitterCategory;
  totalEstimatedItems: number;
}

export function clusterReportsByZoom(
  reports: LitterReport[],
  zoom: number,
): MarkerCluster[] {
  if (zoom >= 17) {
    return reports.map((r) => ({
      id: r.id,
      latitude: r.latitude,
      longitude: r.longitude,
      reports: [r],
      dominantCategory: r.category,
      totalEstimatedItems: effectiveItemEstimate(r),
    }));
  }

  const cellSizeDeg = 0.06 / Math.pow(2, Math.max(0, zoom - 11));
  const buckets = new Map<string, LitterReport[]>();

  for (const r of reports) {
    const gx = Math.floor(r.latitude / cellSizeDeg);
    const gy = Math.floor(r.longitude / cellSizeDeg);
    const key = `${gx}:${gy}`;
    const list = buckets.get(key);
    if (list) list.push(r);
    else buckets.set(key, [r]);
  }

  const clusters: MarkerCluster[] = [];
  for (const [key, group] of buckets.entries()) {
    const lat = group.reduce((s, r) => s + r.latitude, 0) / group.length;
    const lng = group.reduce((s, r) => s + r.longitude, 0) / group.length;

    const counts: Partial<Record<LitterCategory, number>> = {};
    let dominantCategory = group[0].category;
    let maxCat = 0;
    let totalItems = 0;

    for (const r of group) {
      const next = (counts[r.category] ?? 0) + 1;
      counts[r.category] = next;
      if (next > maxCat) {
        maxCat = next;
        dominantCategory = r.category;
      }
      totalItems += effectiveItemEstimate(r);
    }

    clusters.push({
      id: group.length === 1 ? group[0].id : `cluster-${key}`,
      latitude: lat,
      longitude: lng,
      reports: group,
      dominantCategory,
      totalEstimatedItems: totalItems,
    });
  }

  return clusters;
}

export interface CategoryStat {
  id: LitterCategory;
  group: LitterCategoryGroup;
  name: string;
  count: number;
  estimatedItems: number;
  percentage: number;
  color: string;
}

export interface CategoryGroupStat {
  id: LitterCategoryGroup;
  name: string;
  shortLabel: string;
  description: string;
  count: number;
  estimatedItems: number;
  percentage: number;
  itemsShare: number;
  color: string;
}

export interface EnvironmentStat {
  id: EnvironmentType;
  name: string;
  count: number;
  estimatedItems: number;
  plasticShare: number;
}

export interface MicroSpotStat {
  id: MicroSpotType;
  group: SpotCategoryGroup;
  name: string;
  count: number;
  estimatedItems: number;
  color: string;
}

export interface SpotGroupStat {
  id: SpotCategoryGroup;
  name: string;
  shortLabel: string;
  description: string;
  actionHint: string;
  count: number;
  estimatedItems: number;
  percentage: number;
  itemsShare: number;
  color: string;
}

export interface QuantityStat {
  id: QuantityLevel;
  name: string;
  rangeLabel: string;
  count: number;
}

export interface TimeSeriesPoint {
  date: string;
  isoDate: string;
  reports: number;
  estimatedItems: number;
}

export interface HotspotSpot {
  id: string;
  label: string;
  environment: EnvironmentType;
  areaName: string;
  latitude: number;
  longitude: number;
  reportCount: number;
  estimatedItems: number;
  dominantCategory: LitterCategory;
  marineRiskScore: number;
  nearDrainCount: number;
}

export interface AreaEffortStat {
  areaId: string;
  areaName: string;
  reportCount: number;
  estimatedItems: number;
  sessionCount: number;
  totalMinutes: number;
  reportsPerHour: number | null;
}

export function computeAnalyticsSummary(
  reports: LitterReport[],
  areas: SurveyArea[],
  sessions: SurveySession[],
) {
  const activeReports = reports.filter((r) => r.status !== 'archived');
  const totalReports = activeReports.length;
  const totalEstimatedItems = activeReports.reduce((acc, r) => acc + effectiveItemEstimate(r), 0);
  const participantSet = new Set(activeReports.map((r) => r.anonymousReporterId));
  const areaMap = new Map(areas.map((a) => [a.id, a]));

  const catMap = new Map<LitterCategory, { count: number; items: number }>();
  for (const c of CATEGORY_LIST) catMap.set(c.id, { count: 0, items: 0 });
  const catGroupMap = new Map<LitterCategoryGroup, { count: number; items: number }>();
  for (const g of CATEGORY_GROUP_LIST) catGroupMap.set(g.id, { count: 0, items: 0 });
  for (const r of activeReports) {
    const items = effectiveItemEstimate(r);
    const cur = catMap.get(r.category) ?? catMap.get('other')!;
    cur.count += 1;
    cur.items += items;
    const grp = catGroupMap.get(getCategoryGroup(r.category))!;
    grp.count += 1;
    grp.items += items;
  }
  const byCategory: CategoryStat[] = CATEGORY_LIST.map((c) => {
    const val = catMap.get(c.id)!;
    return {
      id: c.id,
      group: c.group,
      name: c.label,
      count: val.count,
      estimatedItems: val.items,
      percentage: totalReports > 0 ? Math.round((val.count / totalReports) * 1000) / 10 : 0,
      color: c.color,
    };
  }).sort((a, b) => b.count - a.count);

  const byCategoryGroup: CategoryGroupStat[] = CATEGORY_GROUP_LIST.map((g) => {
    const val = catGroupMap.get(g.id)!;
    return {
      id: g.id,
      name: g.label,
      shortLabel: g.shortLabel,
      description: g.description,
      count: val.count,
      estimatedItems: val.items,
      percentage: totalReports > 0 ? Math.round((val.count / totalReports) * 1000) / 10 : 0,
      itemsShare:
        totalEstimatedItems > 0 ? Math.round((val.items / totalEstimatedItems) * 1000) / 10 : 0,
      color: g.color,
    };
  }).sort((a, b) => b.estimatedItems - a.estimatedItems);

  const envMap = new Map<EnvironmentType, { count: number; items: number; plasticCount: number }>();
  for (const e of ENVIRONMENT_LIST) envMap.set(e.id, { count: 0, items: 0, plasticCount: 0 });
  for (const r of activeReports) {
    const cur = envMap.get(r.environment)!;
    cur.count += 1;
    cur.items += effectiveItemEstimate(r);
    if (isPlasticRelatedCategory(r.category)) cur.plasticCount += 1;
  }
  const byEnvironment: EnvironmentStat[] = ENVIRONMENT_LIST.map((e) => {
    const val = envMap.get(e.id)!;
    return {
      id: e.id,
      name: e.label,
      count: val.count,
      estimatedItems: val.items,
      plasticShare: val.count > 0 ? Math.round((val.plasticCount / val.count) * 100) : 0,
    };
  }).sort((a, b) => b.count - a.count);

  // Micro-spot & analytical spot-group breakdown
  const spotMap = new Map<MicroSpotType, { count: number; items: number }>();
  for (const s of MICRO_SPOT_LIST) spotMap.set(s.id, { count: 0, items: 0 });
  const spotGroupMap = new Map<SpotCategoryGroup, { count: number; items: number }>();
  for (const sg of SPOT_GROUP_LIST) spotGroupMap.set(sg.id, { count: 0, items: 0 });
  for (const r of activeReports) {
    const items = effectiveItemEstimate(r);
    const spotKey: MicroSpotType = r.spotType ?? 'other_spot';
    const cur = spotMap.get(spotKey) ?? spotMap.get('other_spot')!;
    cur.count += 1;
    cur.items += items;
    const sg = spotGroupMap.get(getSpotGroup(spotKey))!;
    sg.count += 1;
    sg.items += items;
  }
  const bySpotType: MicroSpotStat[] = MICRO_SPOT_LIST.map((s) => {
    const val = spotMap.get(s.id)!;
    return {
      id: s.id,
      group: s.group,
      name: s.label,
      count: val.count,
      estimatedItems: val.items,
      color: s.color,
    };
  }).sort((a, b) => b.count - a.count);

  const bySpotGroup: SpotGroupStat[] = SPOT_GROUP_LIST.map((sg) => {
    const val = spotGroupMap.get(sg.id)!;
    return {
      id: sg.id,
      name: sg.label,
      shortLabel: sg.shortLabel,
      description: sg.description,
      actionHint: sg.actionHint,
      count: val.count,
      estimatedItems: val.items,
      percentage: totalReports > 0 ? Math.round((val.count / totalReports) * 1000) / 10 : 0,
      itemsShare:
        totalEstimatedItems > 0 ? Math.round((val.items / totalEstimatedItems) * 1000) / 10 : 0,
      color: sg.color,
    };
  }).sort((a, b) => b.estimatedItems - a.estimatedItems);

  const qtyMap = new Map<QuantityLevel, number>();
  for (const q of QUANTITY_LIST) qtyMap.set(q.id, 0);
  for (const r of activeReports) {
    qtyMap.set(r.quantityLevel, (qtyMap.get(r.quantityLevel) ?? 0) + 1);
  }
  const byQuantity: QuantityStat[] = QUANTITY_LIST.map((q) => ({
    id: q.id,
    name: q.label,
    rangeLabel: q.rangeLabel,
    count: qtyMap.get(q.id) ?? 0,
  }));

  const dateMap = new Map<string, { reports: number; items: number }>();
  for (const r of activeReports) {
    const isoDate = r.observedAt.slice(0, 10);
    const cur = dateMap.get(isoDate) ?? { reports: 0, items: 0 };
    cur.reports += 1;
    cur.items += effectiveItemEstimate(r);
    dateMap.set(isoDate, cur);
  }
  const timeSeries: TimeSeriesPoint[] = Array.from(dateMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([isoDate, v]) => ({
      isoDate,
      date: `${isoDate.slice(5, 7)}/${isoDate.slice(8, 10)}`,
      reports: v.reports,
      estimatedItems: v.items,
    }));

  // 120m Haversine proximity clustering for hotspots
  const hotspotGroups: { lat: number; lng: number; reports: LitterReport[] }[] = [];
  const sortedForHotspots = [...activeReports].sort((a, b) => a.id.localeCompare(b.id));
  for (const r of sortedForHotspots) {
    let matched = false;
    for (const g of hotspotGroups) {
      if (haversineDistanceMeters(r.latitude, r.longitude, g.lat, g.lng) <= 120) {
        g.reports.push(r);
        g.lat = g.reports.reduce((s, item) => s + item.latitude, 0) / g.reports.length;
        g.lng = g.reports.reduce((s, item) => s + item.longitude, 0) / g.reports.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      hotspotGroups.push({ lat: r.latitude, lng: r.longitude, reports: [r] });
    }
  }

  const hotspots: HotspotSpot[] = hotspotGroups
    .map((g, idx) => {
      const group = g.reports;
      const estimatedItems = group.reduce((s, r) => s + effectiveItemEstimate(r), 0);
      const envCounts = new Map<EnvironmentType, number>();
      const catCounts = new Map<LitterCategory, number>();
      let nearDrainCount = 0;

      for (const r of group) {
        envCounts.set(r.environment, (envCounts.get(r.environment) ?? 0) + 1);
        catCounts.set(r.category, (catCounts.get(r.category) ?? 0) + 1);
        if (
          r.nearDrain ||
          r.spotType === 'drain' ||
          r.spotType === 'riverbank' ||
          r.environment === 'river' ||
          r.environment === 'waterway'
        ) {
          nearDrainCount += 1;
        }
      }

      const dominantEnv = Array.from(envCounts.entries()).sort((a, b) => b[1] - a[1])[0][0];
      const dominantCat = Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1])[0][0];
      const areaName = areaMap.get(group[0].areaId)?.name ?? '調査対象エリア';
      const marineRiskScore =
        Math.round(
          estimatedItems *
            ENVIRONMENT_META[dominantEnv].marineRiskWeight *
            (1 + nearDrainCount / group.length) *
            10,
        ) / 10;

      return {
        id: `spot-${idx}-${group[0].id}`,
        label: `${areaName}・${ENVIRONMENT_META[dominantEnv].label}`,
        environment: dominantEnv,
        areaName,
        latitude: g.lat,
        longitude: g.lng,
        reportCount: group.length,
        estimatedItems,
        dominantCategory: dominantCat,
        marineRiskScore,
        nearDrainCount,
      };
    })
    .sort((a, b) => b.estimatedItems - a.estimatedItems)
    .slice(0, 6);

  const byAreaEffort: AreaEffortStat[] = areas.map((area) => {
    const areaReports = activeReports.filter((r) => r.areaId === area.id);
    const areaSessions = sessions.filter((s) => s.areaId === area.id);
    const totalMinutes = areaSessions.reduce((acc, s) => acc + s.durationMinutes, 0);
    const estimatedItems = areaReports.reduce((acc, r) => acc + effectiveItemEstimate(r), 0);
    return {
      areaId: area.id,
      areaName: area.name,
      reportCount: areaReports.length,
      estimatedItems,
      sessionCount: areaSessions.length,
      totalMinutes,
      reportsPerHour:
        totalMinutes > 0 ? Math.round((areaReports.length / (totalMinutes / 60)) * 10) / 10 : null,
    };
  });

  const measuredCount = activeReports.filter((r) => r.countType === 'measured').length;
  const nearDrainReports = activeReports.filter(
    (r) =>
      r.nearDrain ||
      r.spotType === 'drain' ||
      r.spotType === 'riverbank' ||
      r.environment === 'river' ||
      r.environment === 'waterway',
  ).length;
  const noTrashBinReports = activeReports.filter((r) => r.hasTrashBin === false).length;

  return {
    totalReports,
    totalEstimatedItems,
    participantCount: participantSet.size,
    measuredCount,
    nearDrainRatio: totalReports > 0 ? Math.round((nearDrainReports / totalReports) * 100) : 0,
    noTrashBinRatio: totalReports > 0 ? Math.round((noTrashBinReports / totalReports) * 100) : 0,
    byCategory,
    byCategoryGroup,
    byEnvironment,
    bySpotType,
    bySpotGroup,
    byQuantity,
    timeSeries,
    hotspots,
    byAreaEffort,
  };
}

export interface ComparisonPreset {
  id: string;
  label: string;
  groupALabel: string;
  groupBLabel: string;
  filterA: (r: LitterReport) => boolean;
  filterB: (r: LitterReport) => boolean;
}

export const COMPARISON_PRESETS: ComparisonPreset[] = [
  {
    id: 'water-outflow-vs-stay-discard',
    label: '水辺・流出経路 vs 滞留・ポイ捨て発生点',
    groupALabel: '水辺・流出経路',
    groupBLabel: '滞留・ポイ捨て発生点',
    filterA: (r) => getSpotGroup(r.spotType) === 'water_outflow',
    filterB: (r) => getSpotGroup(r.spotType) === 'stay_discard',
  },
  {
    id: 'drain-vs-grass',
    label: '排水溝・側溝 vs 草むら・植え込み',
    groupALabel: '排水溝・側溝',
    groupBLabel: '草むら・植え込み',
    filterA: (r) => r.spotType === 'drain',
    filterB: (r) => r.spotType === 'grass',
  },
  {
    id: 'school-vs-residential',
    label: '学校周辺 vs 住宅街',
    groupALabel: '学校周辺',
    groupBLabel: '住宅街',
    filterA: (r) => r.environment === 'school',
    filterB: (r) => r.environment === 'residential',
  },
  {
    id: 'road-vs-park',
    label: '道路 vs 公園',
    groupALabel: '道路',
    groupBLabel: '公園',
    filterA: (r) => r.environment === 'road',
    filterB: (r) => r.environment === 'park',
  },
  {
    id: 'drain-vs-other',
    label: '排水溝・河川・水路付近 vs その他',
    groupALabel: '排水溝・河川・水路付近',
    groupBLabel: 'それ以外の場所',
    filterA: (r) =>
      Boolean(r.nearDrain) ||
      r.spotType === 'drain' ||
      r.spotType === 'riverbank' ||
      r.environment === 'river' ||
      r.environment === 'waterway',
    filterB: (r) =>
      !r.nearDrain &&
      r.spotType !== 'drain' &&
      r.spotType !== 'riverbank' &&
      r.environment !== 'river' &&
      r.environment !== 'waterway',
  },
  {
    id: 'plastic-vs-nonplastic',
    label: 'プラスチック関連 vs その他のゴミ',
    groupALabel: 'プラスチック関連（PET・袋・破片）',
    groupBLabel: 'プラスチック以外',
    filterA: (r) => isPlasticRelatedCategory(r.category),
    filterB: (r) => !isPlasticRelatedCategory(r.category),
  },
];

export function compareReportGroups(reports: LitterReport[], presetId: string) {
  const preset = COMPARISON_PRESETS.find((p) => p.id === presetId) ?? COMPARISON_PRESETS[0];
  const active = reports.filter((r) => r.status !== 'archived');
  const groupA = active.filter(preset.filterA);
  const groupB = active.filter(preset.filterB);

  const summarize = (list: LitterReport[]) => {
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
    return { count, totalItems, avgItems, plasticShare, highSeverityShare };
  };

  return {
    preset,
    a: summarize(groupA),
    b: summarize(groupB),
  };
}

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildAnonymizedCsv(reports: LitterReport[], areas: SurveyArea[]): string {
  const areaMap = new Map(areas.map((a) => [a.id, a.name]));
  const headers = [
    '投稿ID',
    '緯度',
    '経度',
    'ゴミ大分類',
    'ゴミの種類',
    '詳細分類',
    '場所カテゴリー',
    '落ちていた場所',
    '個数',
    '回収規模（ゴミ袋換算）',
    '撮影距離',
    '計測区分',
    '状態',
    '周辺環境',
    '調査エリア',
    '排水溝付近',
    'ゴミ箱有無',
    '調査日時',
    '匿名調査者ID',
    'コメント',
  ];

  const rows = reports.map((r) => [
    r.id,
    r.latitude.toFixed(6),
    r.longitude.toFixed(6),
    CATEGORY_GROUP_META[getCategoryGroup(r.category)].label,
    CATEGORY_META[r.category].label,
    r.subCategory ?? '',
    SPOT_GROUP_META[getSpotGroup(r.spotType)].label,
    r.spotType ? MICRO_SPOT_META[r.spotType].label : '',
    r.count ?? '',
    `${QUANTITY_META[r.quantityLevel].label}（${QUANTITY_META[r.quantityLevel].rangeLabel}）`,
    r.shotScale ? SHOT_SCALE_META[r.shotScale].label : '',
    COUNT_TYPE_LABELS[r.countType],
    CONDITION_LABELS[r.condition],
    ENVIRONMENT_META[r.environment].label,
    areaMap.get(r.areaId) ?? r.areaId,
    r.nearDrain === undefined ? '' : r.nearDrain ? 'あり' : 'なし',
    r.hasTrashBin === undefined ? '' : r.hasTrashBin ? 'あり' : 'なし',
    r.observedAt,
    r.anonymousReporterId,
    r.comment,
  ]);

  const lines = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(','));
  return '\uFEFF' + lines.join('\r\n');
}

export function generateAnonymousId(uid: string): string {
  let hash = 0;
  for (let i = 0; i < uid.length; i += 1) {
    hash = (hash * 31 + uid.charCodeAt(i)) >>> 0;
  }
  const code = (hash % 900000 + 100000).toString(36).toUpperCase().padStart(4, '0');
  return `SURV-${code}`;
}
