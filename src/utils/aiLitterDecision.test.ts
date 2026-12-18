import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LITTER_DECISION_QUESTIONS,
  MAX_IMAGE_BYTES,
  parseLitterDecisionAnswers,
  parseLitterInteractionJson,
  validateClassifyImagePayload,
  type RawDecisionAnswersMap,
} from './aiLitterDecision';

test('LITTER_DECISION_QUESTIONS defines 12 valid schema keys covering guardrails, cleanup scale, and shot distance', () => {
  const keys = Object.keys(LITTER_DECISION_QUESTIONS);
  assert.equal(keys.length, 12);
  for (const key of keys) {
    assert.match(key, /^[A-Za-z0-9_-]{1,64}$/);
  }
  assert.equal(LITTER_DECISION_QUESTIONS.quantity_level.type, 'score');
  assert.equal(LITTER_DECISION_QUESTIONS.quantity_level.criteria.length, 4);
  assert.equal(LITTER_DECISION_QUESTIONS.shot_scale.type, 'choice');
  assert.deepEqual(Object.keys(LITTER_DECISION_QUESTIONS.shot_scale.criteria).sort(), [
    'closeup',
    'medium',
    'wide',
  ]);
});

test('parseLitterDecisionAnswers maps high-confidence litter photo cleanly without warnings', () => {
  const answers: RawDecisionAnswersMap = {
    contains_litter: { type: 'noul', noul: 0.96, confidence: 0.96 },
    privacy_risk: { type: 'noul', noul: 0.04, confidence: 0.96 },
    category: {
      type: 'choice',
      choice: 'plastic',
      confidence: 0.91,
      probabilities: { plastic: 0.91, metal: 0.06, paper: 0.03 },
    },
    spot_type: {
      type: 'choice',
      choice: 'drain',
      confidence: 0.84,
      probabilities: { drain: 0.84, roadside: 0.12, grass: 0.04 },
    },
    environment: {
      type: 'choice',
      choice: 'road',
      confidence: 0.81,
      probabilities: { road: 0.81, commercial: 0.15, residential: 0.04 },
    },
    condition: {
      type: 'choice',
      choice: 'concentrated',
      confidence: 0.78,
      probabilities: { concentrated: 0.78, scattered: 0.18, piled: 0.04 },
    },
    quantity_level: {
      type: 'score',
      score: 1.12,
      confidence: 0.86,
      probabilities: { '0': 0.12, '1': 0.79, '2': 0.08, '3': 0.01 },
    },
    shot_scale: {
      type: 'choice',
      choice: 'wide',
      confidence: 0.88,
      probabilities: { wide: 0.88, medium: 0.1, closeup: 0.02 },
    },
    near_drain_or_water: { type: 'noul', noul: 0.92, confidence: 0.92 },
    has_trash_bin: { type: 'noul', noul: 0.12, confidence: 0.88 },
    has_shrubs: { type: 'noul', noul: 0.15, confidence: 0.85 },
    has_fence: { type: 'noul', noul: 0.72, confidence: 0.72 },
  };

  const parsed = parseLitterDecisionAnswers(answers);
  assert.equal(parsed.noLitterWarning, false);
  assert.equal(parsed.privacyWarning, false);
  assert.equal(parsed.category.value, 'plastic');
  assert.equal(parsed.category.needsReview, false);
  assert.equal(parsed.spotType.value, 'drain');
  assert.equal(parsed.spotType.runnerUp?.value, 'roadside');
  assert.equal(parsed.environment.value, 'road');
  assert.equal(parsed.condition.value, 'concentrated');
  assert.equal(parsed.quantityLevel.value, 'medium');
  assert.equal(parsed.quantityLevel.needsReview, false);
  assert.equal(parsed.shotScale.value, 'wide');
  assert.equal(parsed.shotScale.confidence, 0.88);
  assert.equal(parsed.nearDrain, true);
  assert.equal(parsed.hasTrashBin, false);
  assert.equal(parsed.hasShrubs, false);
  assert.equal(parsed.hasFence, true);
  assert.equal(parsed.lowConfidenceFields.length, 0);
});

test('parseLitterDecisionAnswers flags no-litter warning, privacy risk, and low-confidence runner-ups', () => {
  const answers: RawDecisionAnswersMap = {
    contains_litter: { type: 'noul', noul: 0.22, confidence: 0.78 },
    privacy_risk: { type: 'noul', noul: 0.74, confidence: 0.74 },
    category: {
      type: 'choice',
      choice: 'tobacco',
      confidence: 0.54,
      probabilities: { tobacco: 0.54, paper: 0.31, plastic: 0.15 },
    },
    spot_type: {
      type: 'choice',
      choice: 'grass',
      confidence: 0.62,
      probabilities: { grass: 0.62, riverbank: 0.28, fence: 0.1 },
    },
    environment: {
      type: 'choice',
      choice: 'park',
      confidence: 0.75,
      probabilities: { park: 0.75, road: 0.25 },
    },
    condition: {
      type: 'choice',
      choice: 'scattered',
      confidence: 0.82,
      probabilities: { scattered: 0.82, concentrated: 0.18 },
    },
    quantity_level: {
      type: 'score',
      score: 2.35,
      confidence: 0.7,
      probabilities: { '0': 0.05, '1': 0.2, '2': 0.48, '3': 0.27 },
    },
    near_drain_or_water: { type: 'noul', noul: 0.5, confidence: 0.5 },
    has_trash_bin: { type: 'noul', noul: 0.48, confidence: 0.52 },
  };

  const parsed = parseLitterDecisionAnswers(answers);
  assert.equal(parsed.noLitterWarning, true);
  assert.equal(parsed.privacyWarning, true);
  assert.equal(parsed.category.value, 'tobacco');
  assert.equal(parsed.category.needsReview, true);
  assert.equal(parsed.category.runnerUp?.value, 'paper');
  assert.equal(parsed.spotType.needsReview, true);
  assert.equal(parsed.spotType.runnerUp?.value, 'riverbank');
  assert.equal(parsed.quantityLevel.value, 'high');
  assert.equal(parsed.quantityLevel.needsReview, true);
  assert.equal(parsed.quantityLevel.runnerUp?.value, 'massive');
  assert.equal(parsed.nearDrain, undefined);
  assert.equal(parsed.hasTrashBin, undefined);
  assert.deepEqual(parsed.lowConfidenceFields, ['category', 'spotType', 'quantityLevel']);
});

test('parseLitterDecisionAnswers supports expanded litter categories and analytical micro-spots', () => {
  assert.ok('pet_bottle' in LITTER_DECISION_QUESTIONS.category.criteria);
  assert.ok('plastic_fragment' in LITTER_DECISION_QUESTIONS.category.criteria);
  assert.ok('sanitary' in LITTER_DECISION_QUESTIONS.category.criteria);
  assert.ok('dead_corner' in LITTER_DECISION_QUESTIONS.spot_type.criteria);
  assert.ok('parking_stop' in LITTER_DECISION_QUESTIONS.spot_type.criteria);

  const parsed = parseLitterDecisionAnswers({
    contains_litter: { type: 'noul', noul: 0.94, confidence: 0.94 },
    privacy_risk: { type: 'noul', noul: 0.05, confidence: 0.95 },
    category: {
      type: 'choice',
      choice: 'pet_bottle',
      confidence: 0.89,
      probabilities: { pet_bottle: 0.89, plastic: 0.08, metal: 0.03 },
    },
    spot_type: {
      type: 'choice',
      choice: 'dead_corner',
      confidence: 0.82,
      probabilities: { dead_corner: 0.82, fence: 0.14, parking_stop: 0.04 },
    },
    environment: {
      type: 'choice',
      choice: 'commercial',
      confidence: 0.8,
      probabilities: { commercial: 0.8, road: 0.2 },
    },
    condition: {
      type: 'choice',
      choice: 'piled',
      confidence: 0.77,
      probabilities: { piled: 0.77, concentrated: 0.23 },
    },
    quantity_level: {
      type: 'score',
      score: 1.0,
      confidence: 0.84,
      probabilities: { '0': 0.1, '1': 0.82, '2': 0.08, '3': 0.0 },
    },
  });

  assert.equal(parsed.category.value, 'pet_bottle');
  assert.equal(parsed.spotType.value, 'dead_corner');
  assert.equal(parsed.spotType.runnerUp?.value, 'fence');
});

test('validateClassifyImagePayload enforces MIME allowlist, base64 format, and 4MB cap', () => {
  const sampleBase64 = Buffer.alloc(128, 0xaa).toString('base64');

  const okRes = validateClassifyImagePayload({
    mimeType: 'image/jpeg',
    imageBase64: `data:image/jpeg;base64,${sampleBase64}`,
  });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.data.mimeType, 'image/jpeg');
    assert.equal(okRes.data.base64Data, sampleBase64);
  }

  const badMime = validateClassifyImagePayload({
    mimeType: 'image/svg+xml',
    imageBase64: sampleBase64,
  });
  assert.equal(badMime.ok, false);

  const badBase64 = validateClassifyImagePayload({
    mimeType: 'image/png',
    imageBase64: 'not-valid-base64!!!@@@###$$$%%%^^^&&&***((()))',
  });
  assert.equal(badBase64.ok, false);

  const oversized = validateClassifyImagePayload({
    mimeType: 'image/jpeg',
    imageBase64: Buffer.alloc(MAX_IMAGE_BYTES + 1024, 0x11).toString('base64'),
  });
  assert.equal(oversized.ok, false);
});

test('parseLitterInteractionJson parses structured fallback JSON and fences safely', () => {
  const parsed = parseLitterInteractionJson(`\`\`\`json
  {
    "containsLitterProbability": 0.91,
    "privacyRiskProbability": 0.02,
    "category": "pet_bottle",
    "categoryConfidence": 0.88,
    "spotType": "drain",
    "spotConfidence": 0.81,
    "environment": "road",
    "environmentConfidence": 0.79,
    "condition": "concentrated",
    "conditionConfidence": 0.82,
    "quantityLevel": "low",
    "quantityConfidence": 0.86,
    "shotScale": "medium",
    "nearDrain": true,
    "hasTrashBin": false,
    "hasShrubs": false,
    "hasFence": true
  }
  \`\`\``);
  assert.ok(parsed);
  assert.equal(parsed.noLitterWarning, false);
  assert.equal(parsed.privacyWarning, false);
  assert.equal(parsed.category.value, 'pet_bottle');
  assert.equal(parsed.spotType.value, 'drain');
  assert.equal(parsed.environment.value, 'road');
  assert.equal(parsed.condition.value, 'concentrated');
  assert.equal(parsed.quantityLevel.value, 'low');
  assert.equal(parsed.shotScale.value, 'medium');
  assert.equal(parsed.nearDrain, true);
  assert.equal(parsed.hasTrashBin, false);
  assert.equal(parsed.hasFence, true);
  assert.equal(parseLitterInteractionJson('not json'), null);
});
