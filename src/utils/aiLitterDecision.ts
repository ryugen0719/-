import type {
  EnvironmentType,
  LitterCategory,
  LitterCondition,
  MicroSpotType,
  QuantityLevel,
  ShotScale,
} from '../types/litter.ts';

export const LITTER_PRESENT_THRESHOLD = 0.45;
export const PRIVACY_RISK_THRESHOLD = 0.5;
export const LOW_CONFIDENCE_THRESHOLD = 0.7;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export interface DecisionNoulAnswer {
  type: 'noul';
  noul: number;
  confidence: number;
}

export interface DecisionChoiceAnswer {
  type: 'choice';
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
}

export interface DecisionScoreAnswer {
  type: 'score';
  score: number;
  legend?: Record<string, string>;
  probabilities: Record<string, number>;
  confidence: number;
}

export type RawDecisionAnswer =
  | DecisionNoulAnswer
  | DecisionChoiceAnswer
  | DecisionScoreAnswer;

export type RawDecisionAnswersMap = Record<string, RawDecisionAnswer | undefined>;

export interface FieldDecision<T extends string> {
  value: T;
  confidence: number; // 0..1
  needsReview: boolean;
  runnerUp: { value: T; probability: number } | null;
}

export interface LitterAiClassification {
  containsLitterProbability: number;
  noLitterWarning: boolean;
  privacyRiskProbability: number;
  privacyWarning: boolean;
  category: FieldDecision<LitterCategory>;
  spotType: FieldDecision<MicroSpotType>;
  environment: FieldDecision<EnvironmentType>;
  condition: FieldDecision<LitterCondition>;
  quantityLevel: FieldDecision<QuantityLevel>;
  shotScale: FieldDecision<ShotScale>;
  nearDrain: boolean | undefined;
  nearDrainProbability: number;
  hasTrashBin: boolean | undefined;
  hasTrashBinProbability: number;
  hasShrubs: boolean | undefined;
  hasFence: boolean | undefined;
  lowConfidenceFields: Array<'category' | 'spotType' | 'quantityLevel' | 'environment' | 'condition'>;
}

const VALID_CATEGORIES = new Set<LitterCategory>([
  'pet_bottle',
  'metal',
  'glass',
  'plastic',
  'plastic_fragment',
  'tobacco',
  'paper',
  'food',
  'sanitary',
  'other',
  'unknown',
]);

const VALID_SPOTS = new Set<MicroSpotType>([
  'drain',
  'riverbank',
  'grass',
  'fence',
  'dead_corner',
  'bench',
  'vending_bin',
  'parking_stop',
  'roadside',
  'open_ground',
  'other_spot',
]);

const VALID_ENVIRONMENTS = new Set<EnvironmentType>([
  'river',
  'waterway',
  'road',
  'park',
  'school',
  'commercial',
  'residential',
  'other',
]);

const VALID_CONDITIONS = new Set<LitterCondition>(['scattered', 'concentrated', 'piled']);

const VALID_SHOT_SCALES = new Set<ShotScale>(['closeup', 'medium', 'wide']);

const QUANTITY_LEVEL_ORDER: QuantityLevel[] = ['low', 'medium', 'high', 'massive'];

export const LITTER_DECISION_QUESTIONS = {
  contains_litter: {
    type: 'noul' as const,
    instructions:
      'Does this photograph show litter, discarded waste, or trash in the outdoor or ground environment?',
    criteria: {
      true_description:
        'Visible discarded litter, trash, bottles, cans, cigarette butts, wrappers, plastic bags, or dumped waste.',
      false_description:
        'Clean ground, scenery with no visible trash, indoor items, or completely unreadable/blank image.',
    },
  },
  privacy_risk: {
    type: 'noul' as const,
    instructions:
      'Does this photograph clearly show an identifiable human face or a readable vehicle license plate?',
    criteria: {
      true_description:
        'A recognizable face of a passerby or a readable car/motorcycle license plate is clearly visible.',
      false_description:
        'No identifiable human faces or readable vehicle license plates appear in the photograph.',
    },
  },
  category: {
    type: 'choice' as const,
    instructions:
      'Classify the single most prominent or dominant type of litter visible in this photograph into one primary category. If multiple types are present, pick the single most dominant one.',
    criteria: {
      pet_bottle:
        'Plastic PET beverage bottles, bottle caps, or PET bottle labels (distinct from thin plastic bags or wrappers).',
      metal: 'Aluminum beverage cans, steel cans, spray cans, metal bottle caps, wire, or scrap metal.',
      glass: 'Glass beverage bottles, broken glass shards, or glass jars.',
      plastic:
        'Plastic shopping bags, snack/food wrappers, disposable plastic cups, bento/takeout plastic trays, straws, or intact plastic film packaging.',
      plastic_fragment:
        'Styrofoam pieces, foam packaging, weathered/crumbled microplastic shards, or broken unidentifiable hard plastic fragments.',
      tobacco: 'Cigarette butts, empty cigarette packs, heated tobacco sticks, or disposable lighters.',
      paper: 'Paper coffee cups, drink cartons, receipts, flyers, tissues, paper bags, or cardboard.',
      food: 'Food leftovers, uneaten meals, fruit peels, or organic food waste.',
      sanitary: 'Disposable face masks, wet wipes, sanitary/hygiene items, or bandages.',
      other: 'Vinyl umbrellas, clothing/fabric, shoes, tires, bulky dumped objects, or mixed non-plastic items.',
      unknown: 'Litter is too degraded, obscured, or blurry to identify its material category.',
    },
  },
  spot_type: {
    type: 'choice' as const,
    instructions:
      'Where is the litter primarily resting or accumulated in this photograph? Select the single best matching micro-location.',
    criteria: {
      drain: 'Inside or directly around a street storm drain, grate, gutter, or side ditch.',
      riverbank: 'On a riverbank, revetment slope, concrete embankment, tetrapod, or riverside reeds.',
      grass: 'In grass, bushes, shrubs, hedges, flowerbeds, or weeds.',
      fence: 'Piled or caught along a fence, building wall, retaining wall, or block wall.',
      dead_corner: 'Tucked in a blind corner, under stairs, narrow building gap, alley recess, or underpass shadow.',
      bench: 'Around or under a park bench, gazebo, or outdoor resting area.',
      vending_bin: 'Beside a vending machine, recycling box, store front, or public trash bin.',
      parking_stop: 'In a bicycle parking rack, coin parking lot, car park edge, or bus/transit stop.',
      roadside: 'Along a road shoulder, sidewalk edge, curb, or guardrail base.',
      open_ground: 'In an open plaza, park lawn, or wide paved square away from walls or drains.',
      other_spot: 'Any other spot not matching the options above.',
    },
  },
  environment: {
    type: 'choice' as const,
    instructions:
      'What surrounding land-use environment best describes the location shown in this photograph?',
    criteria: {
      river: 'Major river, riverbank, bridge underside, or riverside levee.',
      waterway: 'Canal, agricultural ditch, small stream, or concrete drainage channel.',
      road: 'City street, sidewalk, intersection, highway shoulder, or underpass.',
      park: 'Public park, greenway, playground, or recreation ground.',
      school: 'School gate, school commute path, or educational campus perimeter.',
      commercial: 'Shopping street, station front, convenience store, or commercial strip.',
      residential: 'Quiet residential neighborhood street, alley, or housing area.',
      other: 'Other environment or background too zoomed in to tell.',
    },
  },
  condition: {
    type: 'choice' as const,
    instructions: 'Describe the spatial accumulation condition of the litter shown in the photograph.',
    criteria: {
      scattered: 'Individual items are loosely scattered or spread apart on the surface.',
      concentrated: 'Multiple litter items are clustered together in one pocket, corner, or wind trap.',
      piled: 'Heavy layered accumulation, mounding, or long-term piled-up waste.',
    },
  },
  quantity_level: {
    type: 'score' as const,
    instructions:
      'Rate the physical cleanup volume / trash-bag effort required to collect the litter shown, independent of how zoomed-in or zoomed-out the camera is. Do NOT inflate the score just because a single bottle fills a close-up frame.',
    criteria: [
      'Hand-pick scale: 1 to a few small items easily collected with one hand or litter tongs in seconds.',
      'Shopping-bag scale: a modest cluster or handful of litter that would fill a small convenience/shopping bag.',
      '45L garbage-bag scale: substantial accumulation or widespread litter requiring a full 45-liter trash bag to clear.',
      'Multiple bags / major dumping: heavy layered dumping, bulky abandoned waste, or severe buildup requiring multiple large bags or a cleanup team.',
    ],
  },
  shot_scale: {
    type: 'choice' as const,
    instructions:
      'What camera distance / framing scale was used to take this photograph?',
    criteria: {
      closeup:
        'Close-up macro/tight framing (<1m away) focused tightly on one or a few litter items with very little surrounding street or landscape visible.',
      medium:
        'Standard walking/standing eye-level shot (1m to 4m away) showing both the litter and its immediate micro-spot (gutter, bush, bench, or curb).',
      wide:
        'Wide-angle or distant overview shot (>4m away) showing a broad stretch of sidewalk, riverbank, park, or parking lot.',
    },
  },
  near_drain_or_water: {
    type: 'noul' as const,
    instructions:
      'Is the litter located near a storm drain, street gutter, drainage channel, canal, or riverbank where rain or wind could carry it into waterways?',
  },
  has_trash_bin: {
    type: 'noul' as const,
    instructions:
      'Is a public trash bin, recycling collection box, or vending-machine bin visible nearby in this photograph?',
  },
  has_shrubs: {
    type: 'noul' as const,
    instructions:
      'Is the litter resting inside or directly beside bushes, hedges, grass, or thick weeds?',
  },
  has_fence: {
    type: 'noul' as const,
    instructions:
      'Is the litter trapped against a fence, guardrail, concrete wall, or curb barrier?',
  },
};

function clamp01(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function parseChoiceField<T extends string>(
  answer: RawDecisionAnswer | undefined,
  validSet: Set<T>,
  fallback: T,
): FieldDecision<T> {
  if (!answer || answer.type !== 'choice') {
    return { value: fallback, confidence: 0, needsReview: true, runnerUp: null };
  }

  const entries = Object.entries(answer.probabilities ?? {})
    .filter(([k]) => validSet.has(k as T))
    .map(([k, p]) => [k as T, clamp01(p, 0)] as const)
    .sort((a, b) => b[1] - a[1]);

  const rawChoice = validSet.has(answer.choice as T) ? (answer.choice as T) : (entries[0]?.[0] ?? fallback);
  const confidence = clamp01(answer.confidence, entries[0]?.[1] ?? 0);

  const runnerEntry = entries.find(([k]) => k !== rawChoice);
  const runnerUp =
    runnerEntry && runnerEntry[1] >= 0.1
      ? { value: runnerEntry[0], probability: runnerEntry[1] }
      : null;

  return {
    value: rawChoice,
    confidence,
    needsReview: confidence < LOW_CONFIDENCE_THRESHOLD,
    runnerUp,
  };
}

function parseQuantityScoreField(
  answer: RawDecisionAnswer | undefined,
): FieldDecision<QuantityLevel> {
  if (!answer || answer.type !== 'score') {
    return { value: 'low', confidence: 0, needsReview: true, runnerUp: null };
  }

  const ranked = QUANTITY_LEVEL_ORDER.map((level, idx) => ({
    level,
    prob: clamp01(answer.probabilities?.[String(idx)], 0),
  })).sort((a, b) => b.prob - a.prob);

  const hasProbs = ranked[0] && ranked[0].prob > 0;
  let value: QuantityLevel;
  let confidence: number;
  let runnerUp: { value: QuantityLevel; probability: number } | null = null;

  if (hasProbs) {
    value = ranked[0].level;
    confidence = ranked[0].prob;
    if (ranked[1] && ranked[1].prob >= 0.1) {
      runnerUp = { value: ranked[1].level, probability: ranked[1].prob };
    }
  } else {
    const roundedIdx = Math.max(
      0,
      Math.min(QUANTITY_LEVEL_ORDER.length - 1, Math.round(answer.score ?? 0)),
    );
    value = QUANTITY_LEVEL_ORDER[roundedIdx];
    confidence = clamp01(answer.confidence, 0);
  }

  return {
    value,
    confidence,
    needsReview: confidence < LOW_CONFIDENCE_THRESHOLD,
    runnerUp,
  };
}

function parseNoulProbability(answer: RawDecisionAnswer | undefined, fallback = 0.5): number {
  if (!answer || answer.type !== 'noul') return fallback;
  return clamp01(answer.noul, fallback);
}

function triStateFromProbability(prob: number): boolean | undefined {
  if (prob >= 0.6) return true;
  if (prob <= 0.4) return false;
  return undefined;
}

export function parseLitterDecisionAnswers(
  answers: RawDecisionAnswersMap | undefined,
): LitterAiClassification {
  const safeAnswers = answers ?? {};

  const containsLitterProbability = parseNoulProbability(safeAnswers.contains_litter, 1);
  const privacyRiskProbability = parseNoulProbability(safeAnswers.privacy_risk, 0);

  const category = parseChoiceField(safeAnswers.category, VALID_CATEGORIES, 'unknown');
  const spotType = parseChoiceField(safeAnswers.spot_type, VALID_SPOTS, 'other_spot');
  const environment = parseChoiceField(safeAnswers.environment, VALID_ENVIRONMENTS, 'other');
  const condition = parseChoiceField(safeAnswers.condition, VALID_CONDITIONS, 'scattered');
  const quantityLevel = parseQuantityScoreField(safeAnswers.quantity_level);
  const shotScale = parseChoiceField(safeAnswers.shot_scale, VALID_SHOT_SCALES, 'medium');

  const nearDrainProbability = parseNoulProbability(safeAnswers.near_drain_or_water, 0.5);
  const hasTrashBinProbability = parseNoulProbability(safeAnswers.has_trash_bin, 0.5);
  const hasShrubsProbability = parseNoulProbability(safeAnswers.has_shrubs, 0.5);
  const hasFenceProbability = parseNoulProbability(safeAnswers.has_fence, 0.5);

  const lowConfidenceFields: LitterAiClassification['lowConfidenceFields'] = [];
  if (category.needsReview) lowConfidenceFields.push('category');
  if (spotType.needsReview) lowConfidenceFields.push('spotType');
  if (quantityLevel.needsReview) lowConfidenceFields.push('quantityLevel');
  if (environment.needsReview) lowConfidenceFields.push('environment');
  if (condition.needsReview) lowConfidenceFields.push('condition');

  return {
    containsLitterProbability,
    noLitterWarning: containsLitterProbability < LITTER_PRESENT_THRESHOLD,
    privacyRiskProbability,
    privacyWarning: privacyRiskProbability >= PRIVACY_RISK_THRESHOLD,
    category,
    spotType,
    environment,
    condition,
    quantityLevel,
    shotScale,
    nearDrain: triStateFromProbability(nearDrainProbability),
    nearDrainProbability,
    hasTrashBin: triStateFromProbability(hasTrashBinProbability),
    hasTrashBinProbability,
    hasShrubs: triStateFromProbability(hasShrubsProbability),
    hasFence: triStateFromProbability(hasFenceProbability),
    lowConfidenceFields,
  };
}

export interface ValidatedClassifyImagePayload {
  mimeType: AllowedImageMimeType;
  base64Data: string;
}

export function validateClassifyImagePayload(
  body: unknown,
): { ok: true; data: ValidatedClassifyImagePayload } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: '画像データが指定されていません。' };
  }

  const record = body as Record<string, unknown>;
  const mimeType = typeof record.mimeType === 'string' ? record.mimeType.trim().toLowerCase() : '';
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(mimeType as AllowedImageMimeType)) {
    return {
      ok: false,
      error: '対応している画像形式は JPEG / PNG / WebP のみです。',
    };
  }

  const rawData = typeof record.imageBase64 === 'string' ? record.imageBase64.trim() : '';
  const cleaned = rawData.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');

  if (cleaned.length < 32) {
    return { ok: false, error: '有効な画像データを送信してください。' };
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return { ok: false, error: '画像データの形式が不正です。' };
  }

  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const decodedBytes = Math.floor((cleaned.length * 3) / 4) - padding;
  if (decodedBytes <= 0 || decodedBytes > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      error: '画像サイズが大きすぎます（最大4MBまで対応しています）。',
    };
  }

  return {
    ok: true,
    data: {
      mimeType: mimeType as AllowedImageMimeType,
      base64Data: cleaned,
    },
  };
}

export function formatConfidencePercent(prob: number): string {
  return `${Math.round(clamp01(prob, 0) * 100)}%`;
}

export const LITTER_INTERACTION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    containsLitterProbability: {
      type: 'number',
      description: 'Probability 0..1 that outdoor discarded litter/trash is visible.',
    },
    privacyRiskProbability: {
      type: 'number',
      description: 'Probability 0..1 that an identifiable human face or readable vehicle license plate is visible.',
    },
    category: {
      type: 'string',
      enum: [
        'pet_bottle',
        'metal',
        'glass',
        'plastic',
        'plastic_fragment',
        'tobacco',
        'paper',
        'food',
        'sanitary',
        'other',
        'unknown',
      ],
    },
    categoryConfidence: { type: 'number' },
    spotType: {
      type: 'string',
      enum: [
        'drain',
        'riverbank',
        'grass',
        'fence',
        'dead_corner',
        'bench',
        'vending_bin',
        'parking_stop',
        'roadside',
        'open_ground',
        'other_spot',
      ],
    },
    spotConfidence: { type: 'number' },
    environment: {
      type: 'string',
      enum: ['river', 'waterway', 'road', 'park', 'school', 'commercial', 'residential', 'other'],
    },
    environmentConfidence: { type: 'number' },
    condition: {
      type: 'string',
      enum: ['scattered', 'concentrated', 'piled'],
    },
    conditionConfidence: { type: 'number' },
    quantityLevel: {
      type: 'string',
      enum: ['low', 'medium', 'high', 'massive'],
    },
    quantityConfidence: { type: 'number' },
    shotScale: {
      type: 'string',
      enum: ['closeup', 'medium', 'wide'],
    },
    nearDrain: { type: 'boolean' },
    hasTrashBin: { type: 'boolean' },
    hasShrubs: { type: 'boolean' },
    hasFence: { type: 'boolean' },
  },
  required: [
    'containsLitterProbability',
    'privacyRiskProbability',
    'category',
    'spotType',
    'environment',
    'condition',
    'quantityLevel',
    'shotScale',
    'nearDrain',
    'hasTrashBin',
    'hasShrubs',
    'hasFence',
  ],
} as const;

const VALID_QUANTITIES = new Set<QuantityLevel>(QUANTITY_LEVEL_ORDER);

export function parseLitterInteractionJson(rawText: string): LitterAiClassification | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```json\s*([\s\S]*?)\s*```/i)?.[1] ?? trimmed;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fenced) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const containsLitterProbability = clamp01(
    typeof parsed.containsLitterProbability === 'number' ? parsed.containsLitterProbability : undefined,
    0.85,
  );
  const privacyRiskProbability = clamp01(
    typeof parsed.privacyRiskProbability === 'number' ? parsed.privacyRiskProbability : undefined,
    0.02,
  );

  const rawCategory = typeof parsed.category === 'string' && VALID_CATEGORIES.has(parsed.category as LitterCategory)
    ? (parsed.category as LitterCategory)
    : 'unknown';
  const catConf = clamp01(typeof parsed.categoryConfidence === 'number' ? parsed.categoryConfidence : undefined, 0.8);

  const rawSpot = typeof parsed.spotType === 'string' && VALID_SPOTS.has(parsed.spotType as MicroSpotType)
    ? (parsed.spotType as MicroSpotType)
    : 'other_spot';
  const spotConf = clamp01(typeof parsed.spotConfidence === 'number' ? parsed.spotConfidence : undefined, 0.78);

  const rawEnv = typeof parsed.environment === 'string' && VALID_ENVIRONMENTS.has(parsed.environment as EnvironmentType)
    ? (parsed.environment as EnvironmentType)
    : 'other';
  const envConf = clamp01(typeof parsed.environmentConfidence === 'number' ? parsed.environmentConfidence : undefined, 0.75);

  const rawCond = typeof parsed.condition === 'string' && VALID_CONDITIONS.has(parsed.condition as LitterCondition)
    ? (parsed.condition as LitterCondition)
    : 'scattered';
  const condConf = clamp01(typeof parsed.conditionConfidence === 'number' ? parsed.conditionConfidence : undefined, 0.78);

  const rawQty = typeof parsed.quantityLevel === 'string' && VALID_QUANTITIES.has(parsed.quantityLevel as QuantityLevel)
    ? (parsed.quantityLevel as QuantityLevel)
    : 'low';
  const qtyConf = clamp01(typeof parsed.quantityConfidence === 'number' ? parsed.quantityConfidence : undefined, 0.78);

  const rawShot = typeof parsed.shotScale === 'string' && VALID_SHOT_SCALES.has(parsed.shotScale as ShotScale)
    ? (parsed.shotScale as ShotScale)
    : 'medium';

  const category: FieldDecision<LitterCategory> = {
    value: rawCategory,
    confidence: catConf,
    needsReview: catConf < LOW_CONFIDENCE_THRESHOLD,
    runnerUp: null,
  };
  const spotType: FieldDecision<MicroSpotType> = {
    value: rawSpot,
    confidence: spotConf,
    needsReview: spotConf < LOW_CONFIDENCE_THRESHOLD,
    runnerUp: null,
  };
  const environment: FieldDecision<EnvironmentType> = {
    value: rawEnv,
    confidence: envConf,
    needsReview: envConf < LOW_CONFIDENCE_THRESHOLD,
    runnerUp: null,
  };
  const condition: FieldDecision<LitterCondition> = {
    value: rawCond,
    confidence: condConf,
    needsReview: condConf < LOW_CONFIDENCE_THRESHOLD,
    runnerUp: null,
  };
  const quantityLevel: FieldDecision<QuantityLevel> = {
    value: rawQty,
    confidence: qtyConf,
    needsReview: qtyConf < LOW_CONFIDENCE_THRESHOLD,
    runnerUp: null,
  };
  const shotScale: FieldDecision<ShotScale> = {
    value: rawShot,
    confidence: 0.8,
    needsReview: false,
    runnerUp: null,
  };

  const lowConfidenceFields: LitterAiClassification['lowConfidenceFields'] = [];
  if (category.needsReview) lowConfidenceFields.push('category');
  if (spotType.needsReview) lowConfidenceFields.push('spotType');
  if (quantityLevel.needsReview) lowConfidenceFields.push('quantityLevel');
  if (environment.needsReview) lowConfidenceFields.push('environment');
  if (condition.needsReview) lowConfidenceFields.push('condition');

  const nearDrain = typeof parsed.nearDrain === 'boolean' ? parsed.nearDrain : undefined;
  const hasTrashBin = typeof parsed.hasTrashBin === 'boolean' ? parsed.hasTrashBin : undefined;
  const hasShrubs = typeof parsed.hasShrubs === 'boolean' ? parsed.hasShrubs : undefined;
  const hasFence = typeof parsed.hasFence === 'boolean' ? parsed.hasFence : undefined;

  return {
    containsLitterProbability,
    noLitterWarning: containsLitterProbability < LITTER_PRESENT_THRESHOLD,
    privacyRiskProbability,
    privacyWarning: privacyRiskProbability >= PRIVACY_RISK_THRESHOLD,
    category,
    spotType,
    environment,
    condition,
    quantityLevel,
    shotScale,
    nearDrain,
    nearDrainProbability: nearDrain === true ? 0.85 : nearDrain === false ? 0.15 : 0.5,
    hasTrashBin,
    hasTrashBinProbability: hasTrashBin === true ? 0.85 : hasTrashBin === false ? 0.15 : 0.5,
    hasShrubs,
    hasFence,
    lowConfidenceFields,
  };
}
