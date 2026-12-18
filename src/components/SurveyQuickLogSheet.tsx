import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  MapPin,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  CATEGORY_LIST,
  CATEGORY_META,
  MICRO_SPOT_LIST,
  MICRO_SPOT_META,
  QUANTITY_LIST,
  QUANTITY_META,
  SURVEY_CONTEXT_TAG_LIST,
  type EnvironmentType,
  type LitterCategory,
  type LitterCondition,
  type MicroSpotType,
  type QuantityLevel,
  type ShotScale,
  type SurveyContextTagId,
} from '../types/litter';
import { compressSurveyPhoto } from '../utils/imageCompressor';
import { classifyLitterPhotoBlob } from '../utils/aiClassifyClient';
import type { LatLngPoint, RoadSegment } from '../utils/surveyCoveragePlanner';
import { CategoryIcon, MicroSpotIcon } from './CategoryIcon';

export interface QuickSurveyLogPayload {
  latitude: number;
  longitude: number;
  category: LitterCategory;
  spotType: MicroSpotType;
  quantityLevel: QuantityLevel;
  environment: EnvironmentType;
  condition: LitterCondition;
  shotScale?: ShotScale;
  comment: string;
  contextTags: SurveyContextTagId[];
  nearDrain?: boolean;
  hasTrashBin?: boolean;
  hasShrubs?: boolean;
  hasFence?: boolean;
  photoBlob?: Blob | null;
  photoPreviewUrl?: string | null;
  segmentId?: string;
}

interface SurveyQuickLogSheetProps {
  open: boolean;
  location: LatLngPoint;
  linkedSegment: RoadSegment | null;
  onClose: () => void;
  onSubmit: (payload: QuickSurveyLogPayload) => Promise<void>;
  onOpenFullRegister?: () => void;
}

const TOP_CATEGORIES: LitterCategory[] = [
  'pet_bottle',
  'tobacco',
  'plastic',
  'metal',
  'paper',
  'food',
];

const TOP_SPOTS: MicroSpotType[] = [
  'roadside',
  'drain',
  'grass',
  'vending_bin',
  'fence',
  'bench',
];

export function SurveyQuickLogSheet({
  open,
  location,
  linkedSegment,
  onClose,
  onSubmit,
  onOpenFullRegister,
}: SurveyQuickLogSheetProps) {
  const [category, setCategory] = useState<LitterCategory | ''>('pet_bottle');
  const [spotType, setSpotType] = useState<MicroSpotType>('roadside');
  const [quantityLevel, setQuantityLevel] = useState<QuantityLevel>('low');
  const [environment, setEnvironment] = useState<EnvironmentType>('road');
  const [condition, setCondition] = useState<LitterCondition>('scattered');
  const [shotScale, setShotScale] = useState<ShotScale | undefined>(undefined);
  const [contextTags, setContextTags] = useState<SurveyContextTagId[]>([]);
  const [comment, setComment] = useState('');
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [showAllSpots, setShowAllSpots] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Photo + AI auto-classification state
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [aiFlags, setAiFlags] = useState<{
    nearDrain?: boolean;
    hasTrashBin?: boolean;
    hasShrubs?: boolean;
    hasFence?: boolean;
  }>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    setValidationError(null);
  }, [open]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const displayedCategories = showAllCategories
    ? CATEGORY_LIST.filter((c) => c.id !== 'unknown')
    : TOP_CATEGORIES.map((id) => CATEGORY_META[id]);

  const displayedSpots = showAllSpots
    ? MICRO_SPOT_LIST
    : TOP_SPOTS.map((id) => MICRO_SPOT_META[id]);

  const toggleContextTag = (tag: SurveyContextTagId) => {
    setContextTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setAiBusy(true);
    setAiMessage('写真を圧縮してAI解析中…');

    try {
      const compressed = await compressSurveyPhoto(file);
      if (ctrl.signal.aborted) return;
      setPhotoBlob(compressed.blob);
      setPhotoPreviewUrl(compressed.previewUrl);

      try {
        const result = await classifyLitterPhotoBlob(compressed.blob, ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (result.noLitterWarning) {
          setAiMessage('ゴミが写っていない可能性があります。手動で確認して記録できます。');
        } else {
          setCategory(result.category.value);
          setSpotType(result.spotType.value);
          setQuantityLevel(result.quantityLevel.value);
          setEnvironment(result.environment.value);
          setCondition(result.condition.value);
          setShotScale(result.shotScale?.value);
          setAiFlags({
            nearDrain: result.nearDrain,
            hasTrashBin: result.hasTrashBin,
            hasShrubs: result.hasShrubs,
            hasFence: result.hasFence,
          });
          setAiMessage(
            `AI反映済：${CATEGORY_META[result.category.value].label} · ${MICRO_SPOT_META[result.spotType.value].shortLabel}`,
          );
          if (!TOP_CATEGORIES.includes(result.category.value)) setShowAllCategories(true);
          if (!TOP_SPOTS.includes(result.spotType.value)) setShowAllSpots(true);
        }
      } catch (aiErr) {
        if (aiErr instanceof DOMException && aiErr.name === 'AbortError') return;
        setAiMessage('写真を添付しました（下のボタンから種類を選んで保存できます）');
      }
    } catch {
      setAiMessage('写真の読み込みに失敗しました。別の写真をお試しください。');
    } finally {
      setAiBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const clearPhoto = () => {
    abortRef.current?.abort();
    setPhotoBlob(null);
    setPhotoPreviewUrl(null);
    setAiMessage(null);
    setAiFlags({});
  };

  const handleSave = async () => {
    if (saving) return;
    if (!category) {
      setValidationError('ゴミの種類を1つ選んでください。');
      return;
    }
    setSaving(true);
    setValidationError(null);
    try {
      const spotMeta = MICRO_SPOT_META[spotType];
      await onSubmit({
        latitude: location.lat,
        longitude: location.lng,
        category,
        spotType,
        quantityLevel,
        environment:
          environment === 'road' ? spotMeta.suggestedEnvironment : environment,
        condition,
        shotScale,
        comment: comment.trim(),
        contextTags,
        nearDrain:
          aiFlags.nearDrain ??
          (contextTags.includes('drain_risk') || spotMeta.impliesNearDrain || undefined),
        hasTrashBin:
          aiFlags.hasTrashBin ??
          (contextTags.includes('no_bin') ? false : undefined),
        hasShrubs:
          aiFlags.hasShrubs ?? (spotMeta.impliesShrubs || undefined),
        hasFence:
          aiFlags.hasFence ?? (spotMeta.impliesFence || undefined),
        photoBlob,
        photoPreviewUrl,
        segmentId: linkedSegment?.id,
      });
      // Reset ephemeral fields for next fast tap
      setComment('');
      setContextTags([]);
      clearPhoto();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="survey-quick-log-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="地図上クイックゴミ記録"
      className="fixed inset-0 z-[1120] bg-slate-900/50 backdrop-blur-xs flex items-end lg:items-center lg:justify-end"
      onClick={onClose}
    >
      <div
        className="w-full lg:w-[440px] max-h-[90vh] lg:max-h-[94vh] lg:mr-4 bg-white rounded-t-3xl lg:rounded-3xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle (Mobile) */}
        <div className="lg:hidden pt-2.5 pb-1">
          <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto" aria-hidden="true" />
        </div>

        {/* Sheet Header */}
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">その場でゴミを記録</h2>
            <p className="text-[11px] text-slate-500 truncate tabular-nums mt-0.5 flex items-center gap-1">
              <MapPin className="w-3 h-3 text-teal-700 shrink-0" />
              {linkedSegment
                ? `#${linkedSegment.orderIndex} ${linkedSegment.name} に自動紐づけ`
                : `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenFullRegister && (
              <button
                type="button"
                onClick={onOpenFullRegister}
                className="px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg whitespace-nowrap"
              >
                一括登録へ
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="クイック記録を閉じる"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-800 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* 1. Optional Photo Capture + AI Auto-Fill */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
            <input
              ref={fileInputRef}
              id="quick-log-photo-input"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handlePhotoSelected(e)}
              className="hidden"
            />
            {photoPreviewUrl ? (
              <div className="flex items-center gap-3">
                <img
                  src={photoPreviewUrl}
                  alt="撮影した現場写真"
                  className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    {aiBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    )}
                    <span className="truncate">{aiMessage ?? '写真添付済み'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="quick-log-photo-input"
                      className="text-[11px] font-semibold text-teal-800 hover:underline cursor-pointer"
                    >
                      撮り直す
                    </label>
                    <button
                      type="button"
                      onClick={clearPhoto}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-rose-700 hover:underline"
                    >
                      <Trash2 className="w-3 h-3" />
                      削除
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <label
                htmlFor="quick-log-photo-input"
                className="flex items-center justify-between gap-3 cursor-pointer min-h-[44px]"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
                    <Camera className="w-5 h-5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-slate-900">
                      写真を撮ってAI自動入力（任意）
                    </span>
                    <span className="block text-[11px] text-slate-500 truncate">
                      写真なしでも下のボタンで3タップ記録できます
                    </span>
                  </span>
                </span>
                <span className="px-2.5 py-1.5 text-[11px] font-bold text-teal-800 bg-white border border-teal-200 rounded-lg whitespace-nowrap shrink-0">
                  撮影
                </span>
              </label>
            )}
          </div>

          {validationError && (
            <p role="alert" className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              {validationError}
            </p>
          )}

          {/* 2. Category (One-Hand Chips) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">
                1. ゴミの種類
              </span>
              <button
                type="button"
                onClick={() => setShowAllCategories((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-teal-800 hover:underline"
              >
                {showAllCategories ? '主要な6種に戻す' : 'すべての種類'}
                {showAllCategories ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {displayedCategories.map((item) => {
                const active = category === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`quick-cat-${item.id}`}
                    onClick={() => {
                      setCategory(item.id);
                      setValidationError(null);
                    }}
                    aria-pressed={active}
                    className={`flex items-center gap-1.5 px-2.5 min-h-[44px] rounded-xl border text-left transition-colors ${
                      active
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-md flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: active ? item.color : item.bgSoft,
                        color: active ? '#FFFFFF' : item.textColor,
                      }}
                    >
                      {active ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <CategoryIcon category={item.id} className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <span className="text-xs font-semibold truncate">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Micro-Spot Location */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">2. あった場所</span>
              <button
                type="button"
                onClick={() => setShowAllSpots((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-teal-800 hover:underline"
              >
                {showAllSpots ? '主要な6か所' : 'すべて表示'}
                {showAllSpots ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {displayedSpots.map((spot) => {
                const active = spotType === spot.id;
                return (
                  <button
                    key={spot.id}
                    type="button"
                    data-testid={`quick-spot-${spot.id}`}
                    onClick={() => {
                      setSpotType(spot.id);
                      setEnvironment(spot.suggestedEnvironment);
                    }}
                    aria-pressed={active}
                    className={`flex items-center justify-center gap-1 px-2 min-h-[44px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <MicroSpotIcon
                      spotType={spot.id}
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? 'text-white' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{spot.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Quantity Level */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">3. ゴミの量</span>
              <span className="text-[11px] text-slate-500">
                {QUANTITY_META[quantityLevel].label}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {QUANTITY_LIST.map((q) => {
                const active = quantityLevel === q.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    data-testid={`quick-qty-${q.id}`}
                    onClick={() => setQuantityLevel(q.id)}
                    aria-pressed={active}
                    className={`py-2 px-1 min-h-[44px] rounded-xl border text-xs font-bold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {q.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Inquiry Context Tags (Why is litter here?) */}
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">
                4. なぜここに？気づきタグ（任意・複数可）
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {SURVEY_CONTEXT_TAG_LIST.map((tag) => {
                const active = contextTags.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    data-testid={`quick-tag-${tag.id}`}
                    onClick={() => toggleContextTag(tag.id)}
                    aria-pressed={active}
                    className={`px-2.5 py-2 min-h-[42px] rounded-xl border text-left text-xs font-semibold transition-colors flex items-center justify-between gap-1.5 ${
                      active
                        ? 'bg-amber-50 border-amber-500 text-amber-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{tag.shortLabel}</span>
                    {active && <Check className="w-3.5 h-3.5 text-amber-700 shrink-0" />}
                  </button>
                );
              })}
            </div>
            <div>
              <label htmlFor="quick-log-memo" className="sr-only">
                現場メモ
              </label>
              <input
                id="quick-log-memo"
                type="text"
                maxLength={160}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="一言メモ（例：通学路の植え込み奥に空き缶が溜まっている）"
                className="w-full px-3 py-2.5 min-h-[44px] text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>
        </div>

        {/* Sticky Bottom Save Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex items-center justify-between gap-3">
          <div className="min-w-0 text-xs text-slate-600 truncate">
            <span className="font-bold text-slate-900">
              {category ? CATEGORY_META[category].shortLabel : '未選択'}
            </span>
            {' · '}
            {MICRO_SPOT_META[spotType].shortLabel}
            {' · '}
            {QUANTITY_META[quantityLevel].shortLabel}
          </div>
          <button
            type="button"
            data-testid="quick-log-submit-btn"
            onClick={() => void handleSave()}
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 px-5 min-h-[48px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            {saving ? '記録中…' : '地図に記録する'}
          </button>
        </div>
      </div>
    </div>
  );
}
