import type { LitterReport, SurveyArea, SurveySession } from '../types/litter';

export const SEED_SURVEY_AREAS: SurveyArea[] = [
  {
    id: 'area-river-south',
    name: '多摩川南岸・河川敷ゾーン',
    description: '橋梁下および排水路合流部周辺の海洋流出リスク重点調査エリア',
    centerLat: 35.6095,
    centerLng: 139.6258,
    radiusMeters: 900,
    createdBy: 'default-admin',
    createdAt: '2026-11-01T08:00:00.000Z',
  },
  {
    id: 'area-school-route',
    name: '緑ヶ丘高校・通学路ゾーン',
    description: '校門前から最寄り駅までの歩道・植え込み・側溝沿いの重点ルート',
    centerLat: 35.6168,
    centerLng: 139.6312,
    radiusMeters: 650,
    createdBy: 'default-admin',
    createdAt: '2026-11-01T08:05:00.000Z',
  },
  {
    id: 'area-central-park',
    name: '中央公園・商業通りゾーン',
    description: '公園ベンチ周辺、駐輪場、コンビニエンスストア前通り',
    centerLat: 35.6138,
    centerLng: 139.6345,
    radiusMeters: 700,
    createdBy: 'default-admin',
    createdAt: '2026-11-01T08:10:00.000Z',
  },
  {
    id: 'area-residential-west',
    name: '西台住宅街・水路ゾーン',
    description: '住宅地内の生活道路と農業用水路・側溝周辺',
    centerLat: 35.6152,
    centerLng: 139.6215,
    radiusMeters: 750,
    createdBy: 'default-admin',
    createdAt: '2026-11-01T08:15:00.000Z',
  },
];

export const SEED_REPORTS: LitterReport[] = [];

export const SEED_SURVEY_SESSIONS: SurveySession[] = [];
