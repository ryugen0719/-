export type LitterCategoryGroup =
  | 'beverage'
  | 'plastic_pack'
  | 'smoking_daily'
  | 'special_other';

export type LitterCategory =
  | 'pet_bottle'
  | 'metal'
  | 'glass'
  | 'plastic'
  | 'plastic_fragment'
  | 'tobacco'
  | 'paper'
  | 'food'
  | 'sanitary'
  | 'other'
  | 'unknown';

export type SpotCategoryGroup =
  | 'water_outflow'
  | 'wind_trap'
  | 'stay_discard'
  | 'passage_open';

export type QuantityLevel = 'low' | 'medium' | 'high' | 'massive';

export type ShotScale = 'closeup' | 'medium' | 'wide';

export type CountType = 'measured' | 'estimated' | 'visual';

export type LitterCondition = 'scattered' | 'concentrated' | 'piled';

export type EnvironmentType =
  | 'school'
  | 'road'
  | 'park'
  | 'residential'
  | 'commercial'
  | 'river'
  | 'waterway'
  | 'other';

export type MicroSpotType =
  | 'drain'
  | 'riverbank'
  | 'grass'
  | 'fence'
  | 'dead_corner'
  | 'bench'
  | 'vending_bin'
  | 'parking_stop'
  | 'roadside'
  | 'open_ground'
  | 'other_spot';

export type ReportStatus = 'published' | 'verified' | 'flagged' | 'archived';

export type FootTraffic = 'low' | 'medium' | 'high';

export type CleanupState = 'before_cleanup' | 'after_cleanup' | 'routine';

export type UserRole = 'participant' | 'admin';

export type SurveyMethod = 'walking' | 'fixed_point' | 'cleanup_audit';

export type NavTab = 'home' | 'map' | 'register' | 'analytics' | 'mypage';

export type SurveyContextTagId =
  | 'no_bin'
  | 'vending_near'
  | 'wind_trap'
  | 'school_route'
  | 'blind_spot'
  | 'drain_risk';

export type CleanReasonTagId =
  | 'high_visibility'
  | 'recent_cleanup'
  | 'has_bin'
  | 'low_traffic';

export interface LitterReport {
  id: string;
  userId: string;
  anonymousReporterId: string;
  reporterDisplayName: string;
  latitude: number;
  longitude: number;
  category: LitterCategory;
  subCategory?: string;
  count: number | null;
  quantityLevel: QuantityLevel;
  countType: CountType;
  condition: LitterCondition;
  environment: EnvironmentType;
  spotType?: MicroSpotType;
  areaId: string;
  comment: string;
  imageUrl?: string;
  photoHash?: string;
  shotScale?: ShotScale;
  observedAt: string;
  createdAt: string;
  updatedAt: string;
  status: ReportStatus;
  revisionCount: number;
  hasTrashBin?: boolean;
  nearDrain?: boolean;
  hasShrubs?: boolean;
  hasFence?: boolean;
  footTraffic?: FootTraffic;
  cleanupState?: CleanupState;
  contextTags?: SurveyContextTagId[];
  surveyPlanId?: string;
  segmentId?: string;
  source?: 'cloud' | 'local';
}

export interface SurveyArea {
  id: string;
  name: string;
  description: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  createdBy: string;
  createdAt: string;
}

export interface SurveySession {
  id: string;
  userId: string;
  anonymousReporterId: string;
  areaId: string;
  startedAt: string;
  endedAt: string;
  durationMinutes: number;
  surveyMethod: SurveyMethod;
  notes?: string;
  createdAt: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  anonymousId: string;
  role: UserRole;
  preferAnonymousRanking?: boolean;
  email?: string;
  createdAt: string;
}

export interface ReportFilters {
  categories: LitterCategory[];
  environments: EnvironmentType[];
  spotTypes: MicroSpotType[];
  quantityLevels: QuantityLevel[];
  areaId: string;
  dateRange: 'all' | '7d' | '30d' | '90d';
  hasPhotoOnly: boolean;
  reporterQuery: string;
  searchQuery: string;
  includeFlagged?: boolean;
}

export interface CategoryGroupMeta {
  id: LitterCategoryGroup;
  label: string;
  shortLabel: string;
  description: string;
  color: string;
}

export interface CategoryMeta {
  id: LitterCategory;
  group: LitterCategoryGroup;
  label: string;
  shortLabel: string;
  examples: string;
  color: string;
  bgSoft: string;
  textColor: string;
  symbol: string;
  isPlasticRelated?: boolean;
}

export interface SpotGroupMeta {
  id: SpotCategoryGroup;
  label: string;
  shortLabel: string;
  description: string;
  actionHint: string;
  color: string;
}

export interface QuantityMeta {
  id: QuantityLevel;
  label: string;
  shortLabel: string;
  rangeLabel: string;
  midpoint: number;
  weight: number;
}

export interface ShotScaleMeta {
  id: ShotScale;
  label: string;
  shortLabel: string;
  description: string;
}

export interface EnvironmentMeta {
  id: EnvironmentType;
  label: string;
  examples: string;
  marineRiskWeight: number;
}

export interface MicroSpotMeta {
  id: MicroSpotType;
  group: SpotCategoryGroup;
  label: string;
  shortLabel: string;
  examples: string;
  suggestedEnvironment: EnvironmentType;
  impliesNearDrain?: boolean;
  impliesShrubs?: boolean;
  impliesFence?: boolean;
  color: string;
}

export const CATEGORY_GROUP_META: Record<LitterCategoryGroup, CategoryGroupMeta> = {
  beverage: {
    id: 'beverage',
    label: '飲料容器',
    shortLabel: '飲料容器',
    description: '自販機・コンビニ・飲み歩き由来のペットボトル・缶・瓶',
    color: '#2563EB',
  },
  plastic_pack: {
    id: 'plastic_pack',
    label: 'プラ包装・破片',
    shortLabel: 'プラ包装',
    description: '風で飛散しやすく海洋プラスチック化リスクが高い包装・破片',
    color: '#0284C7',
  },
  smoking_daily: {
    id: 'smoking_daily',
    label: '喫煙・日常ごみ',
    shortLabel: '喫煙・日常',
    description: '歩行中のポイ捨てや生活動線沿いに多い吸い殻・紙・食品',
    color: '#EA580C',
  },
  special_other: {
    id: 'special_other',
    label: '衛生・放置・その他',
    shortLabel: '衛生・その他',
    description: 'マスク等の衛生ごみ、傘・放置物、判別困難なごみ',
    color: '#DB2777',
  },
};

export const CATEGORY_GROUP_LIST: CategoryGroupMeta[] = Object.values(CATEGORY_GROUP_META);

export const CATEGORY_META: Record<LitterCategory, CategoryMeta> = {
  pet_bottle: {
    id: 'pet_bottle',
    group: 'beverage',
    label: 'ペットボトル',
    shortLabel: 'PET',
    examples: 'ペットボトル・キャップ・ラベル',
    color: '#2563EB',
    bgSoft: '#EFF6FF',
    textColor: '#1D4ED8',
    symbol: 'P',
    isPlasticRelated: true,
  },
  metal: {
    id: 'metal',
    group: 'beverage',
    label: '空き缶・金属',
    shortLabel: '缶・金',
    examples: 'アルミ缶・スチール缶・金属片',
    color: '#64748B',
    bgSoft: '#F1F5F9',
    textColor: '#334155',
    symbol: '缶',
  },
  glass: {
    id: 'glass',
    group: 'beverage',
    label: '空き瓶・ガラス',
    shortLabel: '瓶',
    examples: '空き瓶・ガラス破片',
    color: '#7C3AED',
    bgSoft: '#F5F3FF',
    textColor: '#6D28D9',
    symbol: '瓶',
  },
  plastic: {
    id: 'plastic',
    group: 'plastic_pack',
    label: 'プラ袋・容器包装',
    shortLabel: 'プラ袋',
    examples: 'レジ袋・菓子袋・プラカップ・弁当容器',
    color: '#0284C7',
    bgSoft: '#F0F9FF',
    textColor: '#0369A1',
    symbol: '袋',
    isPlasticRelated: true,
  },
  plastic_fragment: {
    id: 'plastic_fragment',
    group: 'plastic_pack',
    label: '発泡・プラ破片',
    shortLabel: 'プラ片',
    examples: '発泡スチロール・劣化プラ破片',
    color: '#0891B2',
    bgSoft: '#ECFEFF',
    textColor: '#0E7490',
    symbol: '片',
    isPlasticRelated: true,
  },
  tobacco: {
    id: 'tobacco',
    group: 'smoking_daily',
    label: 'タバコ・吸い殻',
    shortLabel: 'タバコ',
    examples: '吸い殻・空箱・加熱式・ライター',
    color: '#EA580C',
    bgSoft: '#FFF7ED',
    textColor: '#C2410C',
    symbol: '煙',
  },
  paper: {
    id: 'paper',
    group: 'smoking_daily',
    label: '紙類・紙容器',
    shortLabel: '紙',
    examples: '紙カップ・紙パック・レシート・チラシ',
    color: '#16A34A',
    bgSoft: '#F0FDF4',
    textColor: '#15803D',
    symbol: '紙',
  },
  food: {
    id: 'food',
    group: 'smoking_daily',
    label: '食べ残し・生ごみ',
    shortLabel: '食品',
    examples: '食べ残し・果物の皮・残飯',
    color: '#B45309',
    bgSoft: '#FEF3C7',
    textColor: '#92400E',
    symbol: '食',
  },
  sanitary: {
    id: 'sanitary',
    group: 'special_other',
    label: 'マスク・衛生品',
    shortLabel: '衛生',
    examples: '不織布マスク・ウェットティッシュ',
    color: '#DB2777',
    bgSoft: '#FDF2F8',
    textColor: '#BE185D',
    symbol: '衛',
  },
  other: {
    id: 'other',
    group: 'special_other',
    label: '傘・大型・その他',
    shortLabel: 'その他',
    examples: 'ビニール傘・布・放置物・粗大ゴミ',
    color: '#475569',
    bgSoft: '#F1F5F9',
    textColor: '#334155',
    symbol: '他',
  },
  unknown: {
    id: 'unknown',
    group: 'special_other',
    label: '不明',
    shortLabel: '不明',
    examples: '劣化等で判別困難',
    color: '#6B7280',
    bgSoft: '#F9FAFB',
    textColor: '#374151',
    symbol: '？',
  },
};

export const CATEGORY_LIST: CategoryMeta[] = Object.values(CATEGORY_META);

export function isPlasticRelatedCategory(category: LitterCategory): boolean {
  return Boolean(CATEGORY_META[category]?.isPlasticRelated);
}

export const SPOT_GROUP_META: Record<SpotCategoryGroup, SpotGroupMeta> = {
  water_outflow: {
    id: 'water_outflow',
    label: '水辺・流出経路',
    shortLabel: '水辺・流出',
    description: '雨や風で川・海へ直接流れ出しやすい最優先エリア',
    actionHint: 'グレーチング清掃・水辺の重点回収で海洋流出を防止',
    color: '#0284C7',
  },
  wind_trap: {
    id: 'wind_trap',
    label: '吹き溜まり・捕捉場所',
    shortLabel: '吹き溜まり',
    description: '風で飛ばされたごみが引っかかり長期堆積しやすい箇所',
    actionHint: '草刈り・吹き溜まりの定期回収・死角の視認性改善が有効',
    color: '#15803D',
  },
  stay_discard: {
    id: 'stay_discard',
    label: '滞留・ポイ捨て発生点',
    shortLabel: '滞留・発生点',
    description: '立ち止まり飲食・喫煙して捨てられやすい発生源',
    actionHint: '回収ボックス整備・啓発表示・マナー対策で発生源を抑制',
    color: '#B45309',
  },
  passage_open: {
    id: 'passage_open',
    label: '動線・開放面',
    shortLabel: '動線・開放面',
    description: '通行中に落とされる・広く散乱しやすい場所',
    actionHint: '通学路・歩道の定期巡回や清掃ルート組み込みが有効',
    color: '#64748B',
  },
};

export const SPOT_GROUP_LIST: SpotGroupMeta[] = Object.values(SPOT_GROUP_META);

export const MICRO_SPOT_META: Record<MicroSpotType, MicroSpotMeta> = {
  drain: {
    id: 'drain',
    group: 'water_outflow',
    label: '排水溝・側溝',
    shortLabel: '排水溝',
    examples: 'グレーチング・雨水桝',
    suggestedEnvironment: 'waterway',
    impliesNearDrain: true,
    color: '#0284C7',
  },
  riverbank: {
    id: 'riverbank',
    group: 'water_outflow',
    label: '護岸・河川敷',
    shortLabel: '河川敷',
    examples: '水辺・橋の下・土手',
    suggestedEnvironment: 'river',
    impliesNearDrain: true,
    color: '#0F766E',
  },
  grass: {
    id: 'grass',
    group: 'wind_trap',
    label: '草むら・植え込み',
    shortLabel: '草むら',
    examples: '雑草・生垣・花壇の中',
    suggestedEnvironment: 'park',
    impliesShrubs: true,
    color: '#15803D',
  },
  fence: {
    id: 'fence',
    group: 'wind_trap',
    label: 'フェンス・壁際',
    shortLabel: 'フェンス際',
    examples: '網・ブロック塀の足元',
    suggestedEnvironment: 'residential',
    impliesFence: true,
    color: '#059669',
  },
  dead_corner: {
    id: 'dead_corner',
    group: 'wind_trap',
    label: '死角・物陰',
    shortLabel: '死角・物陰',
    examples: '階段下・建物隙間・高架下',
    suggestedEnvironment: 'commercial',
    impliesFence: true,
    color: '#475569',
  },
  bench: {
    id: 'bench',
    group: 'stay_discard',
    label: 'ベンチ・休憩所',
    shortLabel: 'ベンチ',
    examples: '公園ベンチ・東屋の下',
    suggestedEnvironment: 'park',
    color: '#B45309',
  },
  vending_bin: {
    id: 'vending_bin',
    group: 'stay_discard',
    label: '自販機・ゴミ箱横',
    shortLabel: '自販機横',
    examples: '回収ボックス周辺・店舗前',
    suggestedEnvironment: 'commercial',
    color: '#D97706',
  },
  parking_stop: {
    id: 'parking_stop',
    group: 'stay_discard',
    label: '駐輪・駐車場・停留所',
    shortLabel: '駐輪・駐車',
    examples: '駐輪場・コインパーキング・バス停',
    suggestedEnvironment: 'commercial',
    color: '#9333EA',
  },
  roadside: {
    id: 'roadside',
    group: 'passage_open',
    label: '路肩・歩道端',
    shortLabel: '路肩',
    examples: '縁石沿い・ガードレール下',
    suggestedEnvironment: 'road',
    color: '#64748B',
  },
  open_ground: {
    id: 'open_ground',
    group: 'passage_open',
    label: '広場・公園内',
    shortLabel: '広場',
    examples: '舗装広場・芝生・空き地の中央',
    suggestedEnvironment: 'park',
    color: '#6B7280',
  },
  other_spot: {
    id: 'other_spot',
    group: 'passage_open',
    label: 'その他の場所',
    shortLabel: 'その他',
    examples: '上記以外のピンポイント',
    suggestedEnvironment: 'other',
    color: '#94A3B8',
  },
};

export const MICRO_SPOT_LIST: MicroSpotMeta[] = Object.values(MICRO_SPOT_META);

export function getSpotGroup(spotType?: MicroSpotType): SpotCategoryGroup {
  if (!spotType) return 'passage_open';
  return MICRO_SPOT_META[spotType]?.group ?? 'passage_open';
}

export function getCategoryGroup(category: LitterCategory): LitterCategoryGroup {
  return CATEGORY_META[category]?.group ?? 'special_other';
}

export const QUANTITY_META: Record<QuantityLevel, QuantityMeta> = {
  low: {
    id: 'low',
    label: '手拾い1〜数点',
    shortLabel: '手拾い',
    rangeLabel: 'トング1回・片手規模',
    midpoint: 2,
    weight: 1,
  },
  medium: {
    id: 'medium',
    label: 'レジ袋サイズ',
    shortLabel: 'レジ袋',
    rangeLabel: '小袋1つに収まる量',
    midpoint: 8,
    weight: 2.5,
  },
  high: {
    id: 'high',
    label: '45Lゴミ袋クラス',
    shortLabel: '45L袋',
    rangeLabel: '大袋1袋規模の集積',
    midpoint: 25,
    weight: 5,
  },
  massive: {
    id: 'massive',
    label: '複数袋・大掛かり',
    shortLabel: '複数袋',
    rangeLabel: '長期堆積・不法投棄',
    midpoint: 60,
    weight: 9,
  },
};

export const QUANTITY_LIST: QuantityMeta[] = Object.values(QUANTITY_META);

export const SHOT_SCALE_META: Record<ShotScale, ShotScaleMeta> = {
  closeup: {
    id: 'closeup',
    label: '寄り撮影',
    shortLabel: '寄り',
    description: 'ゴミ単体〜1m以内の近接撮影',
  },
  medium: {
    id: 'medium',
    label: '標準距離',
    shortLabel: '標準',
    description: '足元〜数m範囲の通常撮影',
  },
  wide: {
    id: 'wide',
    label: '引き撮影',
    shortLabel: '引き',
    description: '歩道や公園などの広角・全景撮影',
  },
};

export const SHOT_SCALE_LIST: ShotScaleMeta[] = Object.values(SHOT_SCALE_META);

export const ENVIRONMENT_META: Record<EnvironmentType, EnvironmentMeta> = {
  road: { id: 'road', label: '道路', examples: '歩道・車道脇', marineRiskWeight: 1.4 },
  waterway: { id: 'waterway', label: '水路周辺', examples: '側溝・排水溝周辺', marineRiskWeight: 2.3 },
  river: { id: 'river', label: '河川周辺', examples: '河川敷・橋周辺', marineRiskWeight: 2.5 },
  park: { id: 'park', label: '公園', examples: '広場・ベンチ周辺', marineRiskWeight: 1.1 },
  school: { id: 'school', label: '学校周辺', examples: '校門・通学路', marineRiskWeight: 1.0 },
  residential: { id: 'residential', label: '住宅街', examples: '住宅前・路地', marineRiskWeight: 1.0 },
  commercial: { id: 'commercial', label: '商業施設周辺', examples: '店舗前・駐車場', marineRiskWeight: 1.2 },
  other: { id: 'other', label: 'その他', examples: '空き地・高架下など', marineRiskWeight: 1.0 },
};

export const ENVIRONMENT_LIST: EnvironmentMeta[] = Object.values(ENVIRONMENT_META);

export const COUNT_TYPE_LABELS: Record<CountType, string> = {
  measured: '実測値（個数を計数）',
  estimated: '推定値（一部計数から推定）',
  visual: '目測値（量区分のみ判断）',
};

export const CONDITION_LABELS: Record<LitterCondition, string> = {
  scattered: '散乱（点在）',
  concentrated: '集中（特定箇所に集積）',
  piled: '堆積（長期蓄積・重なり）',
};

export const STATUS_LABELS: Record<ReportStatus, string> = {
  published: '公開中',
  verified: '管理者確認済',
  flagged: '要確認',
  archived: 'アーカイブ',
};

export const FOOT_TRAFFIC_LABELS: Record<FootTraffic, string> = {
  low: '少ない',
  medium: '普通',
  high: '多い',
};

export const CLEANUP_STATE_LABELS: Record<CleanupState, string> = {
  routine: '通常調査',
  before_cleanup: '清掃前',
  after_cleanup: '清掃後',
};

export const SURVEY_METHOD_LABELS: Record<SurveyMethod, string> = {
  walking: '歩行ルート調査',
  fixed_point: '定点継続調査',
  cleanup_audit: '清掃活動連動調査',
};

export interface SurveyTagMeta<T extends string> {
  id: T;
  label: string;
  shortLabel: string;
  hint: string;
}

export const SURVEY_CONTEXT_TAG_META: Record<
  SurveyContextTagId,
  SurveyTagMeta<SurveyContextTagId>
> = {
  no_bin: {
    id: 'no_bin',
    label: 'ゴミ箱が見当たらない',
    shortLabel: 'ゴミ箱なし',
    hint: '持ち帰り・回収導線が不足している可能性',
  },
  vending_near: {
    id: 'vending_near',
    label: '自販機・店舗の前',
    shortLabel: '自販機・店舗前',
    hint: '購入・飲食直後の滞留発生点',
  },
  wind_trap: {
    id: 'wind_trap',
    label: '風が溜まる角・吹き溜まり',
    shortLabel: '風だまり',
    hint: '周囲から飛散したごみが集積しやすい地形',
  },
  school_route: {
    id: 'school_route',
    label: '通学路・人通りが多い道',
    shortLabel: '通学路・動線',
    hint: '歩行量が多く啓発効果が高い区間',
  },
  blind_spot: {
    id: 'blind_spot',
    label: '人目の少ない死角・植え込み',
    shortLabel: '死角・植え込み',
    hint: '視認性が低くポイ捨てや堆積が見逃されやすい',
  },
  drain_risk: {
    id: 'drain_risk',
    label: '排水溝・水辺へ流れやすい',
    shortLabel: '水辺流出リスク',
    hint: '降雨時に河川・海洋へ直接流出しやすい位置',
  },
};

export const SURVEY_CONTEXT_TAG_LIST = Object.values(SURVEY_CONTEXT_TAG_META);

export const CLEAN_REASON_TAG_META: Record<
  CleanReasonTagId,
  SurveyTagMeta<CleanReasonTagId>
> = {
  high_visibility: {
    id: 'high_visibility',
    label: '見通しが良く人目がある',
    shortLabel: '見通し良好',
    hint: '監視性が高くポイ捨て抑止が働いている',
  },
  recent_cleanup: {
    id: 'recent_cleanup',
    label: '地域や店舗の管理が行き届いている',
    shortLabel: '管理・清掃良好',
    hint: '定期的な掃き掃除や花壇管理がある',
  },
  has_bin: {
    id: 'has_bin',
    label: '回収ボックス・ゴミ箱が適切にある',
    shortLabel: '回収箱あり',
    hint: '捨て場が明確で散乱が起きにくい',
  },
  low_traffic: {
    id: 'low_traffic',
    label: '通行・滞留が少ない',
    shortLabel: '通行少なめ',
    hint: '飲食・喫煙の滞留が起きにくい環境',
  },
};

export const CLEAN_REASON_TAG_LIST = Object.values(CLEAN_REASON_TAG_META);

