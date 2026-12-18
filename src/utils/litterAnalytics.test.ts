import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnonymizedCsv,
  checkDuplicateOrRepeatSurvey,
  clusterReportsByZoom,
  compareReportGroups,
  computeAnalyticsSummary,
  DEFAULT_FILTERS,
  filterReports,
  findNearestSurveyArea,
  haversineDistanceMeters,
  quantityLevelFromCount,
  validateReportInput,
} from './litterAnalytics';
import type { LitterReport, SurveyArea, SurveySession } from '../types/litter';

const sampleAreas: SurveyArea[] = [
  {
    id: 'area-river',
    name: '多摩川河川敷ゾーン',
    description: '河川敷と排水路合流部',
    centerLat: 35.612,
    centerLng: 139.627,
    radiusMeters: 800,
    createdBy: 'admin-1',
    createdAt: '2026-10-01T09:00:00Z',
  },
  {
    id: 'area-school',
    name: '第一高校・通学路ゾーン',
    description: '校門から駅前通学路',
    centerLat: 35.618,
    centerLng: 139.631,
    radiusMeters: 600,
    createdBy: 'admin-1',
    createdAt: '2026-10-01T09:00:00Z',
  },
];

const sampleReports: LitterReport[] = [
  {
    id: 'rep-1',
    userId: 'u1',
    anonymousReporterId: 'SURV-A101',
    reporterDisplayName: '調査員A',
    latitude: 35.6121,
    longitude: 139.6272,
    category: 'plastic',
    subCategory: 'ペットボトル',
    count: 14,
    quantityLevel: 'medium',
    countType: 'measured',
    condition: 'concentrated',
    environment: 'river',
    spotType: 'grass',
    areaId: 'area-river',
    comment: '草むらに堆積',
    imageUrl: '/src/assets/images/test.jpg',
    observedAt: '2026-12-10T09:00:00Z',
    createdAt: '2026-12-10T09:05:00Z',
    updatedAt: '2026-12-10T09:05:00Z',
    status: 'verified',
    revisionCount: 0,
    nearDrain: true,
    hasTrashBin: false,
  },
  {
    id: 'rep-2',
    userId: 'u2',
    anonymousReporterId: 'SURV-B202',
    reporterDisplayName: '調査員B',
    latitude: 35.6185,
    longitude: 139.6312,
    category: 'tobacco',
    subCategory: '吸い殻',
    count: null,
    quantityLevel: 'low',
    countType: 'visual',
    condition: 'scattered',
    environment: 'school',
    spotType: 'drain',
    areaId: 'area-school',
    comment: '通学路の側溝沿い',
    observedAt: '2026-12-12T15:00:00Z',
    createdAt: '2026-12-12T15:02:00Z',
    updatedAt: '2026-12-12T15:02:00Z',
    status: 'published',
    revisionCount: 0,
    nearDrain: true,
    hasTrashBin: false,
  },
];

const sampleSessions: SurveySession[] = [
  {
    id: 'sess-1',
    userId: 'u1',
    anonymousReporterId: 'SURV-A101',
    areaId: 'area-river',
    startedAt: '2026-12-10T08:30:00Z',
    endedAt: '2026-12-10T09:30:00Z',
    durationMinutes: 60,
    surveyMethod: 'walking',
    createdAt: '2026-12-10T09:35:00Z',
  },
];

test('quantityLevelFromCount maps item counts to spec buckets', () => {
  assert.equal(quantityLevelFromCount(1), 'low');
  assert.equal(quantityLevelFromCount(5), 'low');
  assert.equal(quantityLevelFromCount(6), 'medium');
  assert.equal(quantityLevelFromCount(20), 'medium');
  assert.equal(quantityLevelFromCount(21), 'high');
  assert.equal(quantityLevelFromCount(50), 'high');
  assert.equal(quantityLevelFromCount(51), 'massive');
});

test('validateReportInput enforces required fields including spotType', () => {
  const invalid = validateReportInput({
    latitude: null,
    longitude: null,
    category: '',
    subCategory: '',
    count: null,
    quantityLevel: '',
    countType: 'measured',
    condition: 'scattered',
    environment: '',
    spotType: '',
    areaId: 'area-river',
    comment: '',
    observedAt: '2026-12-14T10:00:00Z',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.location);
  assert.ok(invalid.errors.spotType);
  assert.ok(invalid.errors.category);
  assert.ok(invalid.errors.quantityLevel);
  assert.ok(invalid.errors.count);
  assert.ok(invalid.errors.environment);

  const valid = validateReportInput({
    latitude: 35.612,
    longitude: 139.627,
    category: 'plastic',
    subCategory: 'ペットボトル',
    count: 8,
    quantityLevel: 'medium',
    countType: 'measured',
    condition: 'concentrated',
    environment: 'river',
    spotType: 'drain',
    areaId: 'area-river',
    comment: '河川敷で確認',
    observedAt: '2026-12-14T10:00:00Z',
  });
  assert.equal(valid.valid, true);
});

test('checkDuplicateOrRepeatSurvey distinguishes same-day duplicate vs repeat survey', () => {
  const dup = checkDuplicateOrRepeatSurvey(
    35.61212,
    139.62721,
    'plastic',
    '2026-12-10T10:00:00Z',
    sampleReports,
  );
  assert.equal(dup.kind, 'duplicate_warning');

  const repeat = checkDuplicateOrRepeatSurvey(
    35.61212,
    139.62721,
    'plastic',
    '2026-12-14T10:00:00Z',
    sampleReports,
  );
  assert.equal(repeat.kind, 'repeat_survey');
});

test('filterReports supports spotTypes (drain, grass) alongside category and keyword', () => {
  const drainOnly = filterReports(
    sampleReports,
    { ...DEFAULT_FILTERS, spotTypes: ['drain'] },
    Date.parse('2026-12-14T12:00:00Z'),
  );
  assert.equal(drainOnly.length, 1);
  assert.equal(drainOnly[0].id, 'rep-2');

  const grassWithPhoto = filterReports(
    sampleReports,
    { ...DEFAULT_FILTERS, spotTypes: ['grass'], hasPhotoOnly: true },
    Date.parse('2026-12-14T12:00:00Z'),
  );
  assert.equal(grassWithPhoto.length, 1);
  assert.equal(grassWithPhoto[0].id, 'rep-1');
});

test('clusterReportsByZoom merges nearby points at low zoom and separates at high zoom', () => {
  const near = [
    sampleReports[0],
    { ...sampleReports[1], id: 'rep-near', latitude: 35.6122, longitude: 139.6273 },
  ];
  const lowZoom = clusterReportsByZoom(near, 13);
  assert.equal(lowZoom.length, 1);
  assert.equal(lowZoom[0].reports.length, 2);

  const highZoom = clusterReportsByZoom(near, 17);
  assert.equal(highZoom.length, 2);
});

test('computeAnalyticsSummary aggregates bySpotType, bySpotGroup, byCategoryGroup and compares presets', () => {
  const extended: LitterReport[] = [
    ...sampleReports,
    {
      ...sampleReports[0],
      id: 'rep-3',
      category: 'pet_bottle',
      spotType: 'parking_stop',
      count: 6,
      quantityLevel: 'medium',
    },
    {
      ...sampleReports[0],
      id: 'rep-4',
      category: 'sanitary',
      spotType: 'dead_corner',
      count: 3,
      quantityLevel: 'low',
    },
  ];
  const summary = computeAnalyticsSummary(extended, sampleAreas, sampleSessions);
  assert.equal(summary.totalReports, 4);
  const drainStat = summary.bySpotType.find((s) => s.id === 'drain');
  const grassStat = summary.bySpotType.find((s) => s.id === 'grass');
  assert.equal(drainStat?.count, 1);
  assert.equal(grassStat?.count, 1);

  const windTrap = summary.bySpotGroup.find((g) => g.id === 'wind_trap');
  const waterOutflow = summary.bySpotGroup.find((g) => g.id === 'water_outflow');
  const stayDiscard = summary.bySpotGroup.find((g) => g.id === 'stay_discard');
  assert.equal(windTrap?.count, 2); // grass + dead_corner
  assert.equal(waterOutflow?.count, 1); // drain
  assert.equal(stayDiscard?.count, 1); // parking_stop

  const beverageGroup = summary.byCategoryGroup.find((g) => g.id === 'beverage');
  const plasticPackGroup = summary.byCategoryGroup.find((g) => g.id === 'plastic_pack');
  const specialGroup = summary.byCategoryGroup.find((g) => g.id === 'special_other');
  assert.equal(beverageGroup?.count, 1); // pet_bottle
  assert.equal(plasticPackGroup?.count, 1); // plastic
  assert.equal(specialGroup?.count, 1); // sanitary

  const cmp = compareReportGroups(extended, 'drain-vs-grass');
  assert.equal(cmp.a.count, 1);
  assert.equal(cmp.b.count, 1);

  const cmpPlastic = compareReportGroups(extended, 'plastic-vs-nonplastic');
  assert.equal(cmpPlastic.a.count, 2); // plastic + pet_bottle
  assert.equal(cmpPlastic.b.count, 2); // tobacco + sanitary

  const cmpSpotGroup = compareReportGroups(extended, 'water-outflow-vs-stay-discard');
  assert.equal(cmpSpotGroup.a.count, 1);
  assert.equal(cmpSpotGroup.b.count, 1);
});

test('buildAnonymizedCsv includes micro-spot and group labels without PII and blocks formula injection', () => {
  const trickyReport: LitterReport = {
    ...sampleReports[0],
    comment: '=HYPERLINK("http://evil.example")',
  };
  const csv = buildAnonymizedCsv([trickyReport], sampleAreas);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('ゴミ大分類'));
  assert.ok(csv.includes('場所カテゴリー'));
  assert.ok(csv.includes('吹き溜まり・捕捉場所'));
  assert.ok(csv.includes('草むら・植え込み'));
  assert.ok(csv.includes('SURV-A101'));
  assert.equal(csv.includes('調査員A'), false);
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(haversineDistanceMeters(35.612, 139.627, 35.612, 139.627) === 0);
});

test('findNearestSurveyArea picks closest survey area by coordinates', () => {
  const nearRiver = findNearestSurveyArea(35.6122, 139.6271, sampleAreas);
  assert.equal(nearRiver?.id, 'area-river');

  const nearSchool = findNearestSurveyArea(35.6181, 139.6311, sampleAreas);
  assert.equal(nearSchool?.id, 'area-school');

  assert.equal(findNearestSurveyArea(35.6, 139.6, []), null);
});
