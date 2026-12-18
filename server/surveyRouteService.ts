import {
  buildCoveragePlanFromOverpass,
  buildFallbackGridSegments,
  buildOverpassRoadQuery,
  getBoundaryCenterAndBounds,
  validateSurveyBoundaryInput,
  type OverpassResponseLike,
  type SurveyCoveragePlan,
} from '../src/utils/surveyCoveragePlanner.ts';

export type SurveyRouteServiceResult =
  | { ok: true; plan: SurveyCoveragePlan }
  | { ok: false; status: number; error: string };

export async function planSurveyRouteBody(body: unknown): Promise<SurveyRouteServiceResult> {
  const validated = validateSurveyBoundaryInput(body);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const query = buildOverpassRoadQuery(validated.boundary);
  const bounds = getBoundaryCenterAndBounds(validated.boundary);
  const osmMapUrl = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${bounds.minLng.toFixed(6)},${bounds.minLat.toFixed(6)},${bounds.maxLng.toFixed(6)},${bounds.maxLat.toFixed(6)}`;

  const providers: Array<() => Promise<OverpassResponseLike>> = [
    async () => {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 9000);
      try {
        const upstream = await fetch(osmMapUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'Gomilog/1.0 (Civic Litter Survey Route Planner)',
          },
          signal: ctrl.signal,
        });
        if (!upstream.ok) throw new Error(`OSM HTTP ${upstream.status}`);
        const parsed = (await upstream.json()) as OverpassResponseLike;
        if (!parsed || !Array.isArray(parsed.elements) || parsed.elements.length === 0) {
          throw new Error('Empty OSM elements');
        }
        return parsed;
      } finally {
        clearTimeout(tid);
      }
    },
    async () => {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 8000);
      try {
        const upstream = await fetch('https://overpass-api.de/api/interpreter', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'User-Agent': 'Gomilog/1.0',
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: ctrl.signal,
        });
        if (!upstream.ok) throw new Error(`Overpass HTTP ${upstream.status}`);
        const parsed = (await upstream.json()) as OverpassResponseLike;
        if (!parsed || !Array.isArray(parsed.elements) || parsed.elements.length === 0) {
          throw new Error('Empty Overpass elements');
        }
        return parsed;
      } finally {
        clearTimeout(tid);
      }
    },
  ];

  let overpassJson: OverpassResponseLike | null = null;
  try {
    overpassJson = await Promise.any(providers.map((fn) => fn()));
  } catch {
    overpassJson = null;
  }

  const rawBody = body as { areaGroupId?: unknown; roundNumber?: unknown } | undefined;
  const areaGroupId =
    typeof rawBody?.areaGroupId === 'string' && rawBody.areaGroupId.trim().length > 0
      ? rawBody.areaGroupId.trim().slice(0, 64)
      : undefined;
  const roundNumber =
    typeof rawBody?.roundNumber === 'number' && Number.isFinite(rawBody.roundNumber) && rawBody.roundNumber >= 1
      ? Math.round(rawBody.roundNumber)
      : 1;

  if (overpassJson) {
    const plan = buildCoveragePlanFromOverpass({
      overpass: overpassJson,
      boundary: validated.boundary,
      name: validated.name,
      startPoint: validated.startPoint,
      areaGroupId,
      roundNumber,
    });
    return { ok: true, plan };
  }

  const fallbackSegments = buildFallbackGridSegments(validated.boundary);
  const totalLengthMeters = fallbackSegments.reduce((s, seg) => s + seg.lengthMeters, 0);
  return {
    ok: true,
    plan: {
      id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      areaGroupId:
        areaGroupId ?? `area-grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      roundNumber,
      name:
        validated.name ||
        (validated.boundary.mode === 'radius'
          ? `半径${Math.round(validated.boundary.radiusMeters)}m 巡回調査`
          : '指定範囲の道なり調査'),
      boundary: validated.boundary,
      source: 'grid_fallback',
      sourceNote:
        '道路地図サーバーが混雑しているため、範囲内を抜け漏れなく回るエリア網羅ルートを生成しました。',
      segments: fallbackSegments,
      totalLengthMeters,
      estimatedWalkMinutes: Math.max(3, Math.round(totalLengthMeters / 50)),
      createdAt: new Date().toISOString(),
    },
  };
}
