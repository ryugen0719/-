import {
  CATEGORY_META,
  CLEAN_REASON_TAG_META,
  MICRO_SPOT_META,
  SPOT_GROUP_META,
  SURVEY_CONTEXT_TAG_META,
  getSpotGroup,
  type CleanReasonTagId,
  type LitterCategory,
  type LitterReport,
  type SpotCategoryGroup,
  type SurveyContextTagId,
} from '../types/litter';
import {
  SKIP_REASON_LABELS,
  computeDistributionBias,
  haversineMeters,
  pointToPolylineDistanceMeters,
  type DistributionBiasSummary,
  type SurveyCoveragePlan,
} from './surveyCoveragePlanner';

export interface InquiryProposal {
  id: string;
  title: string;
  targetAudience: string;
  evidenceText: string;
  hypothesis: string;
  actionPlan: string;
  verificationMetric: string;
}

export interface CountBreakdownItem {
  id: string;
  label: string;
  count: number;
  sharePct: number;
}

export interface InquirySummaryDraft {
  keyFinding: string;
  reflectionNote: string;
  proposals: InquiryProposal[];
  categoryBreakdown: CountBreakdownItem[];
  spotGroupBreakdown: CountBreakdownItem[];
  contextTagBreakdown: CountBreakdownItem[];
  cleanReasonBreakdown: CountBreakdownItem[];
}

export interface SavedSurveyReportSnapshot {
  id: string;
  latitude: number;
  longitude: number;
  category: LitterCategory;
  quantityLevel: LitterReport['quantityLevel'];
  spotType?: LitterReport['spotType'];
  environment: LitterReport['environment'];
  contextTags?: SurveyContextTagId[];
  comment: string;
  observedAt: string;
  segmentId?: string;
}

export interface SavedSurveyRecord {
  id: string;
  areaGroupId: string;
  roundNumber: number;
  title: string;
  conductedAt: string;
  durationMinutes: number;
  walkedMeters: number;
  participantNames: string[];
  isTeamSurvey: boolean;
  roomCode?: string;
  planSnapshot: SurveyCoveragePlan;
  biasSnapshot: DistributionBiasSummary;
  matchedReports: SavedSurveyReportSnapshot[];
  inquirySummary: InquirySummaryDraft;
  updatedAt: string;
}

export type SegmentCompareOutcome =
  | 'improved'
  | 'worsened'
  | 'persistent_hotspot'
  | 'stayed_clean'
  | 'unchanged';

export interface SegmentComparisonItem {
  segmentId: string;
  name: string;
  orderIndex: number;
  beforeCount: number;
  afterCount: number;
  beforeDensity: number;
  afterDensity: number;
  densityDelta: number;
  outcome: SegmentCompareOutcome;
}

export interface SurveyComparisonSummary {
  beforeId: string;
  afterId: string;
  beforeTitle: string;
  afterTitle: string;
  beforeDate: string;
  afterDate: string;
  densityBefore: number;
  densityAfter: number;
  densityDelta: number;
  densityChangePct: number | null;
  cleanRateBefore: number;
  cleanRateAfter: number;
  cleanRateDelta: number;
  coverageBefore: number;
  coverageAfter: number;
  reportCountBefore: number;
  reportCountAfter: number;
  reportCountDelta: number;
  improvedCount: number;
  worsenedCount: number;
  persistentHotspotCount: number;
  stayedCleanCount: number;
  segmentDiffs: SegmentComparisonItem[];
  comparisonHeadline: string;
}

export const SURVEY_ARCHIVE_STORAGE_KEY = 'gomilog_survey_archive_v1';

function buildBreakdown(
  counts: Map<string, number>,
  labelLookup: (id: string) => string,
  total: number,
): CountBreakdownItem[] {
  if (total <= 0) return [];
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([id, count]) => ({
      id,
      label: labelLookup(id),
      count,
      sharePct: Math.round((count / total) * 100),
    }));
}

export function matchReportsToPlan(
  plan: SurveyCoveragePlan,
  reports: readonly LitterReport[],
  matchRadiusMeters = 28,
): Array<{ report: LitterReport; segmentId: string }> {
  const activeReports = reports.filter((r) => r.status !== 'archived');
  const results: Array<{ report: LitterReport; segmentId: string }> = [];

  for (const rep of activeReports) {
    if (rep.segmentId && plan.segments.some((s) => s.id === rep.segmentId && !s.skipped)) {
      results.push({ report: rep, segmentId: rep.segmentId });
      continue;
    }
    const repPt = { lat: rep.latitude, lng: rep.longitude };
    let bestSegId: string | null = null;
    let bestDist = matchRadiusMeters;
    for (const seg of plan.segments) {
      if (seg.skipped) continue;
      const d = pointToPolylineDistanceMeters(repPt, seg.points);
      if (d <= bestDist) {
        bestDist = d;
        bestSegId = seg.id;
      }
    }
    if (bestSegId) {
      results.push({ report: rep, segmentId: bestSegId });
    }
  }
  return results;
}

/**
 * Generates deterministic, evidence-backed inquiry hypotheses and improvement proposals
 * grounded directly in the survey's observed streets, categories, spot mechanisms, and context tags.
 */
export function generateInquirySummary(params: {
  plan: SurveyCoveragePlan;
  bias: DistributionBiasSummary;
  matchedReports: readonly SavedSurveyReportSnapshot[];
}): InquirySummaryDraft {
  const { plan, bias, matchedReports } = params;
  const totalReports = matchedReports.length;

  const catCounts = new Map<string, number>();
  const spotGroupCounts = new Map<string, number>();
  const contextCounts = new Map<string, number>();
  const cleanReasonCounts = new Map<string, number>();

  for (const rep of matchedReports) {
    catCounts.set(rep.category, (catCounts.get(rep.category) ?? 0) + 1);
    const sg = getSpotGroup(rep.spotType);
    spotGroupCounts.set(sg, (spotGroupCounts.get(sg) ?? 0) + 1);
    for (const tag of rep.contextTags ?? []) {
      contextCounts.set(tag, (contextCounts.get(tag) ?? 0) + 1);
    }
  }

  let cleanReasonTotal = 0;
  for (const seg of plan.segments) {
    if (seg.visited && !seg.skipped && seg.cleanReasonTag) {
      cleanReasonCounts.set(
        seg.cleanReasonTag,
        (cleanReasonCounts.get(seg.cleanReasonTag) ?? 0) + 1,
      );
      cleanReasonTotal += 1;
    }
  }

  const categoryBreakdown = buildBreakdown(
    catCounts,
    (id) => CATEGORY_META[id as LitterCategory]?.label ?? id,
    totalReports,
  );
  const spotGroupBreakdown = buildBreakdown(
    spotGroupCounts,
    (id) => SPOT_GROUP_META[id as SpotCategoryGroup]?.label ?? id,
    totalReports,
  );
  const contextTagBreakdown = buildBreakdown(
    contextCounts,
    (id) => SURVEY_CONTEXT_TAG_META[id as SurveyContextTagId]?.shortLabel ?? id,
    Math.max(1, Array.from(contextCounts.values()).reduce((a, b) => a + b, 0)),
  );
  const cleanReasonBreakdown = buildBreakdown(
    cleanReasonCounts,
    (id) => CLEAN_REASON_TAG_META[id as CleanReasonTagId]?.shortLabel ?? id,
    cleanReasonTotal,
  );

  const topSpot = bias.topHotspots[0];
  const topCat = categoryBreakdown[0];
  const topGroup = spotGroupBreakdown[0];
  const topTag = contextTagBreakdown[0];

  let keyFinding = bias.biasHeadline;
  if (totalReports > 0 && topSpot && topCat) {
    const paretoPart =
      bias.paretoTop20SharePct !== null
        ? `上位20%の道路に全体負荷の${bias.paretoTop20SharePct}%が集中し、`
        : '';
    keyFinding = `${paretoPart}最多ホットスポットは「#${topSpot.orderIndex} ${topSpot.name}」（${topSpot.reportCount}件・${topSpot.densityPer100m}件/100m）、最多ごみ種は「${topCat.label}」（${topCat.sharePct}%）でした。一方、調査済みの${bias.cleanRatePct}%（${bias.cleanSegmentCount}区間）はゴミ0のクリーン状態を確認しました。`;
  }

  const proposals: InquiryProposal[] = [];

  if (totalReports === 0) {
    proposals.push({
      id: 'prop-maintain-clean',
      title: 'クリーン環境を維持する定点モニタリングの継続',
      targetAudience: '学校（探究班）・自治会',
      evidenceText: `調査済み${bias.visitedSegments}区間（${bias.visitedLengthMeters}m）すべてでゴミ0件を確認。`,
      hypothesis:
        cleanReasonBreakdown[0]
          ? `「${cleanReasonBreakdown[0].label}」などの環境条件がポイ捨て抑止に効いている可能性が高い。`
          : '地域の日常清掃や人目の多さが景観維持に寄与していると考えられる。',
      actionPlan:
        '曜日・時間帯（平日放課後 vs 休日朝、イベント前後）を変えて同一範囲を再調査し、ゴミが発生しやすい条件を検証する。',
      verificationMetric: '次回再調査でもクリーン区間率90%以上を維持すること。',
    });
  } else {
    // Proposal 1: Targeted hotspot + dominant mechanism intervention
    if (topSpot) {
      const groupId = (topGroup?.id as SpotCategoryGroup) ?? 'passage_open';
      const groupMeta = SPOT_GROUP_META[groupId];
      const topSpotLabel = topSpot.dominantSpotType
        ? MICRO_SPOT_META[topSpot.dominantSpotType].label
        : groupMeta.shortLabel;

      const audienceByGroup: Record<SpotCategoryGroup, string> = {
        water_outflow: '自治体（環境・河川管理課）・地域清掃団体',
        wind_trap: '自治会・施設管理者・学校のボランティア部',
        stay_discard: '周辺店舗・自販機設置者・町内会',
        passage_open: '学校（生徒会・通学路見守り）・地域住民',
      };

      const actionByGroup: Record<SpotCategoryGroup, string> = {
        water_outflow: `「${topSpot.name}」周辺の${topSpotLabel}に重点清掃日を設定し、降雨前の先行回収と流出防止啓発サインを提案する。`,
        wind_trap: `「${topSpot.name}」の${topSpotLabel}を中心に定期草刈り・吹き溜まり回収ルートへ組み込み、死角の視認性を高める。`,
        stay_discard: `「${topSpot.name}」周辺の自販機・休憩場所の回収ボックス容量と分別表示を見直し、持ち帰り・分別を促す掲示を設置する。`,
        passage_open: `「${topSpot.name}」沿いを学校・地域の定期クリーンウォーク重点区間に指定し、人通りの多い時間帯に合わせた啓発を行う。`,
      };

      proposals.push({
        id: 'prop-hotspot-mechanism',
        title: `最優先区間「${topSpot.name}」への${groupMeta.shortLabel}対策`,
        targetAudience: audienceByGroup[groupId],
        evidenceText: `全${totalReports}件のうち「#${topSpot.orderIndex} ${topSpot.name}」で${topSpot.reportCount}件（${topSpot.densityPer100m}件/100m）、場所分類では「${groupMeta.label}」が${topGroup?.sharePct ?? 0}%を占めた。`,
        hypothesis: `${groupMeta.description}であり、特に「${topCat?.label ?? 'ごみ'}」が${topTag ? `「${topTag.label}」環境と重なって` : ''}滞留・集積していると考えられる。`,
        actionPlan: actionByGroup[groupId],
        verificationMetric: `対策実施後に同一エリアを再調査し、「${topSpot.name}」の発見密度を${topSpot.densityPer100m}件/100mから50%以上削減する。`,
      });
    }

    // Proposal 2: Category-specific source reduction
    if (topCat) {
      const isBeverage = ['pet_bottle', 'metal', 'glass'].includes(topCat.id);
      const isTobacco = topCat.id === 'tobacco';
      const isPlastic = ['plastic', 'plastic_fragment'].includes(topCat.id);

      const catAction = isBeverage
        ? '飲料購入スポット付近の回収ボックス満杯対策・分別シールの見やすさ改善と、マイボトル携帯キャンペーンを実施する。'
        : isTobacco
          ? '吸い殻が集中する歩道端・側溝周辺に携帯灰皿利用と路上喫煙マナーの注意喚起サインを配置し、重点回収する。'
          : isPlastic
            ? '風で飛びやすいプラ包装の発生源（コンビニ・公園周辺）で蓋付き回収箱や持ち帰り啓発を強化し、側溝への流入前に回収する。'
            : `最多の「${topCat.label}」が発生する時間帯・動線を特定し、対象者に届く具体的な啓発ポスターや回収動線を整備する。`;

      proposals.push({
        id: 'prop-category-source',
        title: `最多ごみ「${topCat.label}（${topCat.sharePct}%）」の発生源対策`,
        targetAudience: isTobacco
          ? '自治体（生活環境課）・町内会'
          : '周辺店舗・学校（探究活動発表先）',
        evidenceText: `記録${totalReports}件中、${topCat.label}が${topCat.count}件（${topCat.sharePct}%）で最多。${topTag ? `現場の気づきでは「${topTag.label}」が最多（${topTag.count}件）。` : ''}`,
        hypothesis: `移動中や立ち止まり時の処分先不足・風による飛散が「${topCat.label}」の偏在を生み出している。`,
        actionPlan: catAction,
        verificationMetric: `再調査で「${topCat.label}」の割合（現在${topCat.sharePct}%）と100mあたり全体密度（現在${bias.reportsPer100m}件/100m）の低下を確認する。`,
      });
    }

    // Proposal 3: Contrast with clean streets (inquiry gold!)
    if (bias.cleanSegmentCount > 0) {
      const sampleClean = bias.cleanHighlights[0];
      const topCleanReason = cleanReasonBreakdown[0];
      proposals.push({
        id: 'prop-clean-transfer',
        title: 'クリーン区間の成功要因をホットスポットへ横展開する',
        targetAudience: '地域コミュニティ・学校の探究発表',
        evidenceText: `同じ調査範囲内でも${bias.cleanSegmentCount}区間（調査済みの${bias.cleanRatePct}%）はゴミ0件だった${sampleClean ? `（例：#${sampleClean.orderIndex} ${sampleClean.name}）` : ''}。`,
        hypothesis: topCleanReason
          ? `クリーン区間では「${topCleanReason.label}」が共通しており、環境の見通しや管理状態がポイ捨てを心理的に抑止している。`
          : '同じ街区でも見通しや手入れの差が「捨てにくさ」を生み、ゴミ分布に大きな偏りを作っている。',
        actionPlan:
          'クリーン区間とホットスポットの環境写真・特徴を比較ボードにまとめ、見通し改善（植栽手入れ・花壇整備）や地域清掃の好事例を集中区間へ応用する。',
        verificationMetric: `エリア全体のクリーン区間率を現在の${bias.cleanRatePct}%から${Math.min(100, bias.cleanRatePct + 20)}%以上へ引き上げる。`,
      });
    }
  }

  return {
    keyFinding,
    reflectionNote: '',
    proposals,
    categoryBreakdown,
    spotGroupBreakdown,
    contextTagBreakdown,
    cleanReasonBreakdown,
  };
}

export function buildSavedSurveyRecord(params: {
  plan: SurveyCoveragePlan;
  reports: readonly LitterReport[];
  durationMinutes: number;
  walkedMeters: number;
  participantNames: string[];
  isTeamSurvey: boolean;
  roomCode?: string;
  roundNumber?: number;
  title?: string;
  conductedAt?: string;
}): SavedSurveyRecord {
  const nowIso = params.conductedAt ?? new Date().toISOString();
  const biasSnapshot = computeDistributionBias(params.plan, params.reports);
  const matchedPairs = matchReportsToPlan(params.plan, params.reports);
  const matchedReports: SavedSurveyReportSnapshot[] = matchedPairs.map(({ report, segmentId }) => ({
    id: report.id,
    latitude: report.latitude,
    longitude: report.longitude,
    category: report.category,
    quantityLevel: report.quantityLevel,
    spotType: report.spotType,
    environment: report.environment,
    contextTags: report.contextTags,
    comment: report.comment,
    observedAt: report.observedAt,
    segmentId,
  }));

  const inquirySummary = generateInquirySummary({
    plan: params.plan,
    bias: biasSnapshot,
    matchedReports,
  });

  const areaGroupId =
    params.plan.areaGroupId ?? `area-grp-${Date.now().toString(36)}`;
  const roundNumber = params.roundNumber ?? params.plan.roundNumber ?? 1;

  return {
    id: `surv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    areaGroupId,
    roundNumber,
    title: params.title?.trim() || params.plan.name,
    conductedAt: nowIso,
    durationMinutes: Math.max(1, Math.round(params.durationMinutes)),
    walkedMeters: Math.max(0, Math.round(params.walkedMeters)),
    participantNames:
      params.participantNames.length > 0 ? params.participantNames : ['調査員'],
    isTeamSurvey: params.isTeamSurvey,
    roomCode: params.roomCode,
    planSnapshot: {
      ...params.plan,
      areaGroupId,
      roundNumber,
      segments: params.plan.segments.map((s) => ({ ...s, points: [...s.points] })),
    },
    biasSnapshot,
    matchedReports,
    inquirySummary,
    updatedAt: nowIso,
  };
}

/**
 * Compares two SavedSurveyRecords from the same area (Before vs After)
 * so students can quantitatively verify whether cleanup/interventions worked
 * or compare different days/times of week.
 */
export function compareSurveyRecords(
  before: SavedSurveyRecord,
  after: SavedSurveyRecord,
): SurveyComparisonSummary {
  const densityBefore = before.biasSnapshot.reportsPer100m;
  const densityAfter = after.biasSnapshot.reportsPer100m;
  const densityDelta = Number((densityAfter - densityBefore).toFixed(2));
  const densityChangePct =
    densityBefore > 0
      ? Math.round(((densityAfter - densityBefore) / densityBefore) * 100)
      : densityAfter === 0
        ? 0
        : null;

  const cleanRateBefore = before.biasSnapshot.cleanRatePct;
  const cleanRateAfter = after.biasSnapshot.cleanRatePct;
  const cleanRateDelta = cleanRateAfter - cleanRateBefore;

  const coverageBefore = before.biasSnapshot.coveragePct;
  const coverageAfter = after.biasSnapshot.coveragePct;

  const reportCountBefore = before.biasSnapshot.totalMatchedReports;
  const reportCountAfter = after.biasSnapshot.totalMatchedReports;
  const reportCountDelta = reportCountAfter - reportCountBefore;

  // Match segments by exact ID first, then fallback to closest midpoint within 25m
  const beforeById = new Map(before.biasSnapshot.segmentStats.map((s) => [s.segmentId, s]));
  const beforeList = before.biasSnapshot.segmentStats;

  const segmentDiffs: SegmentComparisonItem[] = [];
  let improvedCount = 0;
  let worsenedCount = 0;
  let persistentHotspotCount = 0;
  let stayedCleanCount = 0;

  for (const afterSeg of after.biasSnapshot.segmentStats) {
    if (!afterSeg.visited) continue;
    let prevSeg = beforeById.get(afterSeg.segmentId);
    if (!prevSeg) {
      let bestDist = 25;
      for (const cand of beforeList) {
        if (!cand.visited) continue;
        const d = haversineMeters(afterSeg.midpoint, cand.midpoint);
        if (d <= bestDist) {
          bestDist = d;
          prevSeg = cand;
        }
      }
    }
    if (!prevSeg || !prevSeg.visited) continue;

    const delta = Number((afterSeg.densityPer100m - prevSeg.densityPer100m).toFixed(2));
    let outcome: SegmentCompareOutcome = 'unchanged';

    if (prevSeg.reportCount === 0 && afterSeg.reportCount === 0) {
      outcome = 'stayed_clean';
      stayedCleanCount += 1;
    } else if (afterSeg.status === 'hotspot' && prevSeg.status === 'hotspot') {
      outcome = 'persistent_hotspot';
      persistentHotspotCount += 1;
    } else if (afterSeg.reportCount < prevSeg.reportCount || delta <= -0.5) {
      outcome = 'improved';
      improvedCount += 1;
    } else if (afterSeg.reportCount > prevSeg.reportCount || delta >= 0.5) {
      outcome = 'worsened';
      worsenedCount += 1;
    }

    segmentDiffs.push({
      segmentId: afterSeg.segmentId,
      name: afterSeg.name,
      orderIndex: afterSeg.orderIndex,
      beforeCount: prevSeg.reportCount,
      afterCount: afterSeg.reportCount,
      beforeDensity: prevSeg.densityPer100m,
      afterDensity: afterSeg.densityPer100m,
      densityDelta: delta,
      outcome,
    });
  }

  segmentDiffs.sort((a, b) => Math.abs(b.densityDelta) - Math.abs(a.densityDelta));

  let comparisonHeadline: string;
  if (densityChangePct !== null && densityChangePct <= -15) {
    comparisonHeadline = `発見密度が ${Math.abs(densityChangePct)}% 減少（${densityBefore} → ${densityAfter}件/100m）し、クリーン区間率も ${cleanRateBefore}% → ${cleanRateAfter}% へ推移しました。`;
  } else if (densityChangePct !== null && densityChangePct >= 15) {
    comparisonHeadline = `発見密度が +${densityChangePct}% 増加（${densityBefore} → ${densityAfter}件/100m）しました。悪化区間（${worsenedCount}区間）の要因検証が有効です。`;
  } else if (persistentHotspotCount > 0) {
    comparisonHeadline = `全体密度は横ばい（${densityBefore} → ${densityAfter}件/100m）ですが、${persistentHotspotCount}区間が慢性ホットスポットとして継続しています。`;
  } else {
    comparisonHeadline = `2回の調査で発見密度は ${densityBefore} → ${densityAfter}件/100m、クリーン区間率は ${cleanRateBefore}% → ${cleanRateAfter}% でした。`;
  }

  return {
    beforeId: before.id,
    afterId: after.id,
    beforeTitle: before.title,
    afterTitle: after.title,
    beforeDate: before.conductedAt,
    afterDate: after.conductedAt,
    densityBefore,
    densityAfter,
    densityDelta,
    densityChangePct,
    cleanRateBefore,
    cleanRateAfter,
    cleanRateDelta,
    coverageBefore,
    coverageAfter,
    reportCountBefore,
    reportCountAfter,
    reportCountDelta,
    improvedCount,
    worsenedCount,
    persistentHotspotCount,
    stayedCleanCount,
    segmentDiffs,
    comparisonHeadline,
  };
}

export function formatInquiryReportMarkdown(
  record: SavedSurveyRecord,
  comparison?: SurveyComparisonSummary | null,
): string {
  const b = record.biasSnapshot;
  const s = record.inquirySummary;
  const dateStr = record.conductedAt.slice(0, 10);
  const lines: string[] = [
    `# ごみログ 探究調査レポート：${record.title}`,
    `実施日: ${dateStr}（第${record.roundNumber}回） / 参加: ${record.participantNames.join('・')} / 所要: 約${record.durationMinutes}分`,
    '',
    '## 1. 調査実績と分布の偏り（定量データ）',
    `- 踏破率: ${b.coveragePct}%（調査済 ${b.visitedSegments}/${b.activeSegments}区間${b.skippedSegments > 0 ? `・通行不可除外 ${b.skippedSegments}区間` : ''}）`,
    `- 調査延長: ${(b.visitedLengthMeters / 1000).toFixed(2)}km（実歩行距離約 ${record.walkedMeters}m）`,
    `- 発見総数 / 密度: ${b.totalMatchedReports}件（${b.reportsPer100m}件 / 100m）`,
    `- クリーン確認区間率: ${b.cleanRatePct}%（ゴミ0確認 ${b.cleanSegmentCount}区間）`,
    `- 上位20%道路への集中度: ${b.paretoTop20SharePct !== null ? `${b.paretoTop20SharePct}%` : '算出対象外'}`,
    '',
    `【まとめ】${s.keyFinding}`,
    '',
  ];

  if (b.topHotspots.length > 0) {
    lines.push('## 2. ゴミが集中していた道路区間（上位）');
    for (const h of b.topHotspots) {
      const catLabel = h.dominantCategory ? CATEGORY_META[h.dominantCategory].label : '—';
      const spotLabel = h.dominantSpotType ? MICRO_SPOT_META[h.dominantSpotType].shortLabel : '—';
      lines.push(
        `- #${h.orderIndex} ${h.name}（${h.lengthMeters}m）: ${h.reportCount}件（${h.densityPer100m}件/100m） / 主な種類: ${catLabel} / 場所: ${spotLabel}`,
      );
    }
    lines.push('');
  }

  if (s.categoryBreakdown.length > 0) {
    lines.push('## 3. ごみ種類・発生場所の内訳');
    lines.push(
      `- 種類上位: ${s.categoryBreakdown
        .slice(0, 4)
        .map((c) => `${c.label} ${c.count}件(${c.sharePct}%)`)
        .join(' / ')}`,
    );
    lines.push(
      `- 場所メカニズム: ${s.spotGroupBreakdown
        .map((g) => `${g.label} ${g.count}件(${g.sharePct}%)`)
        .join(' / ')}`,
    );
    if (s.contextTagBreakdown.length > 0) {
      lines.push(
        `- 現場の気づきタグ: ${s.contextTagBreakdown
          .slice(0, 4)
          .map((t) => `${t.label}(${t.count})`)
          .join(' / ')}`,
      );
    }
    lines.push('');
  }

  lines.push('## 4. データに基づく原因仮説と改善提案');
  s.proposals.forEach((p, idx) => {
    lines.push(`### 提案${idx + 1}. ${p.title}`);
    lines.push(`- 提案先: ${p.targetAudience}`);
    lines.push(`- 根拠データ: ${p.evidenceText}`);
    lines.push(`- 原因仮説: ${p.hypothesis}`);
    lines.push(`- 具体的アクション: ${p.actionPlan}`);
    lines.push(`- 効果検証（再調査指標）: ${p.verificationMetric}`);
    lines.push('');
  });

  if (s.reflectionNote.trim()) {
    lines.push('## 5. 班の考察・フィールドメモ');
    lines.push(s.reflectionNote.trim());
    lines.push('');
  }

  if (comparison) {
    lines.push('## 6. 同一エリア再調査（Before / After 比較）');
    lines.push(`- 比較対象: ${comparison.beforeDate.slice(0, 10)} vs ${comparison.afterDate.slice(0, 10)}`);
    lines.push(`- 概要: ${comparison.comparisonHeadline}`);
    lines.push(
      `- 改善 ${comparison.improvedCount}区間 / 悪化 ${comparison.worsenedCount}区間 / 慢性ホットスポット ${comparison.persistentHotspotCount}区間 / クリーン維持 ${comparison.stayedCleanCount}区間`,
    );
  }

  return lines.join('\n');
}

function escapeCsvCell(value: string | number | undefined): string {
  const str = value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSegmentSummaryCsv(record: SavedSurveyRecord): string {
  const header = [
    '区間番号',
    '道路名',
    '延長_m',
    '状態',
    'スキップ理由',
    '発見件数',
    '密度_件per100m',
    '負荷スコア',
    '主なごみ種類',
    '主な場所',
    'クリーン理由・メモ',
  ];

  const statusLabels: Record<string, string> = {
    hotspot: 'ゴミ集中',
    moderate: '発見あり',
    clean: 'クリーン確認済',
    skipped: '通行不可スキップ',
    unvisited: '未調査',
  };

  const rows = record.biasSnapshot.segmentStats.map((st) => {
    const cleanText = [
      st.cleanReasonTag ? (CLEAN_REASON_TAG_META[st.cleanReasonTag]?.shortLabel ?? st.cleanReasonTag) : '',
      st.cleanNote ?? '',
    ]
      .filter(Boolean)
      .join(' / ');

    return [
      st.orderIndex,
      st.name,
      st.lengthMeters,
      statusLabels[st.status] ?? st.status,
      st.skipReason ? SKIP_REASON_LABELS[st.skipReason] : '',
      st.reportCount,
      st.densityPer100m,
      st.cleanupLoad,
      st.dominantCategory ? CATEGORY_META[st.dominantCategory].label : '',
      st.dominantSpotType ? MICRO_SPOT_META[st.dominantSpotType].label : '',
      cleanText,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `\uFEFF${header.join(',')}\n${rows.join('\n')}`;
}

export function loadSavedSurveyRecords(): SavedSurveyRecord[] {
  try {
    const raw = window.localStorage.getItem(SURVEY_ARCHIVE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedSurveyRecord[];
    return Array.isArray(parsed) ? parsed.filter((r) => Boolean(r && r.id && r.planSnapshot)) : [];
  } catch {
    return [];
  }
}

export function saveSavedSurveyRecords(records: SavedSurveyRecord[]): void {
  try {
    window.localStorage.setItem(SURVEY_ARCHIVE_STORAGE_KEY, JSON.stringify(records.slice(0, 40)));
  } catch {
    // Ignore storage quota errors
  }
}
