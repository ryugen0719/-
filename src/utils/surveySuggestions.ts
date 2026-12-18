import {
  CATEGORY_LIST,
  MICRO_SPOT_LIST,
  type CategoryMeta,
  type EnvironmentType,
  type LitterCategory,
  type LitterReport,
  type MicroSpotMeta,
  type MicroSpotType,
} from '../types/litter';

export interface RankedOption<T extends string, M> {
  id: T;
  meta: M;
  score: number;
  totalCount: number;
  contextCount: number;
  isTopSuggested: boolean;
}

export interface SuggestedCombo {
  id: string;
  spotType: MicroSpotType;
  category: LitterCategory;
  count: number;
  isFromHistory: boolean;
}

export interface SuggestionOrderResult {
  spots: RankedOption<MicroSpotType, MicroSpotMeta>[];
  categories: RankedOption<LitterCategory, CategoryMeta>[];
  combos: SuggestedCombo[];
  hasHistory: boolean;
  analyzedCount: number;
}

const DEFAULT_COMBOS: Array<{ spotType: MicroSpotType; category: LitterCategory }> = [
  { spotType: 'drain', category: 'tobacco' },
  { spotType: 'grass', category: 'plastic' },
  { spotType: 'roadside', category: 'plastic' },
  { spotType: 'roadside', category: 'metal' },
];

/**
 * Recency multiplier so recent walking sightings adapt rapidly while preserving
 * longer-term survey trends.
 */
function recencyMultiplier(observedAtIso: string, nowMs: number): number {
  const ts = Date.parse(observedAtIso);
  if (Number.isNaN(ts)) return 1;
  const ageHours = Math.max(0, (nowMs - ts) / 3_600_000);
  if (ageHours <= 1) return 2.2;
  if (ageHours <= 24) return 1.5;
  if (ageHours <= 24 * 7) return 1.2;
  return 1.0;
}

/**
 * Computes auto-sorted micro-spot and litter category order based on historical
 * survey tendencies (frequency + recency + contextual co-occurrence).
 *
 * - Spot order boosts spots frequently logged in the active `environment`.
 * - Category order boosts categories frequently logged at the active `spotType`.
 * - When no active history exists, canonical order is preserved untouched.
 */
export function computeSurveySuggestions(
  reports: LitterReport[],
  context: {
    environment?: EnvironmentType | '';
    spotType?: MicroSpotType | '';
    nowMs?: number;
  } = {},
): SuggestionOrderResult {
  const nowMs = context.nowMs ?? Date.now();
  const activeReports = reports.filter((r) => r.status !== 'archived');
  const analyzedCount = activeReports.length;
  const hasHistory = analyzedCount > 0;

  const spotScores = new Map<MicroSpotType, { score: number; total: number; context: number }>();
  const catScores = new Map<LitterCategory, { score: number; total: number; context: number }>();
  const comboMap = new Map<string, { spotType: MicroSpotType; category: LitterCategory; score: number; count: number }>();

  for (const r of activeReports) {
    const recency = recencyMultiplier(r.observedAt || r.createdAt, nowMs);

    if (r.spotType) {
      const prev = spotScores.get(r.spotType) ?? { score: 0, total: 0, context: 0 };
      const envMatch = Boolean(context.environment && r.environment === context.environment);
      prev.total += 1;
      if (envMatch) prev.context += 1;
      prev.score += recency * (envMatch ? 1.8 : 1.0);
      spotScores.set(r.spotType, prev);
    }

    {
      const prev = catScores.get(r.category) ?? { score: 0, total: 0, context: 0 };
      const spotMatch = Boolean(context.spotType && r.spotType === context.spotType);
      prev.total += 1;
      if (spotMatch) prev.context += 1;
      prev.score += recency * (spotMatch ? 2.6 : 1.0);
      catScores.set(r.category, prev);
    }

    if (r.spotType) {
      const key = `${r.spotType}__${r.category}`;
      const prev = comboMap.get(key) ?? {
        spotType: r.spotType,
        category: r.category,
        score: 0,
        count: 0,
      };
      prev.count += 1;
      prev.score += recency;
      comboMap.set(key, prev);
    }
  }

  const canonicalSpotIndex = new Map(MICRO_SPOT_LIST.map((m, idx) => [m.id, idx]));
  const spots: RankedOption<MicroSpotType, MicroSpotMeta>[] = MICRO_SPOT_LIST.map((meta) => {
    const stat = spotScores.get(meta.id) ?? { score: 0, total: 0, context: 0 };
    return {
      id: meta.id,
      meta,
      score: stat.score,
      totalCount: stat.total,
      contextCount: stat.context,
      isTopSuggested: false,
    };
  });

  if (hasHistory) {
    spots.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (canonicalSpotIndex.get(a.id) ?? 0) - (canonicalSpotIndex.get(b.id) ?? 0);
    });
    for (let i = 0; i < Math.min(3, spots.length); i += 1) {
      if (spots[i].score > 0) spots[i].isTopSuggested = true;
    }
  }

  const canonicalCatIndex = new Map(CATEGORY_LIST.map((m, idx) => [m.id, idx]));
  const categories: RankedOption<LitterCategory, CategoryMeta>[] = CATEGORY_LIST.map((meta) => {
    const stat = catScores.get(meta.id) ?? { score: 0, total: 0, context: 0 };
    return {
      id: meta.id,
      meta,
      score: stat.score,
      totalCount: stat.total,
      contextCount: stat.context,
      isTopSuggested: false,
    };
  });

  if (hasHistory) {
    categories.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (canonicalCatIndex.get(a.id) ?? 0) - (canonicalCatIndex.get(b.id) ?? 0);
    });
    for (let i = 0; i < Math.min(3, categories.length); i += 1) {
      if (categories[i].score > 0) categories[i].isTopSuggested = true;
    }
  }

  const rankedHistoryCombos: SuggestedCombo[] = Array.from(comboMap.values())
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.count - a.count))
    .slice(0, 4)
    .map((c) => ({
      id: `combo-${c.spotType}-${c.category}`,
      spotType: c.spotType,
      category: c.category,
      count: c.count,
      isFromHistory: true,
    }));

  const combos: SuggestedCombo[] = [...rankedHistoryCombos];
  for (const fallback of DEFAULT_COMBOS) {
    if (combos.length >= 4) break;
    const exists = combos.some(
      (c) => c.spotType === fallback.spotType && c.category === fallback.category,
    );
    if (!exists) {
      combos.push({
        id: `combo-${fallback.spotType}-${fallback.category}`,
        spotType: fallback.spotType,
        category: fallback.category,
        count: 0,
        isFromHistory: false,
      });
    }
  }

  return {
    spots,
    categories,
    combos,
    hasHistory,
    analyzedCount,
  };
}
