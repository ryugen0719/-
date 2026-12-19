import { useRef } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Images,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  CATEGORY_META,
  CONDITION_LABELS,
  ENVIRONMENT_META,
  MICRO_SPOT_META,
  QUANTITY_META,
  type EnvironmentType,
  type LitterCategory,
  type LitterCondition,
  type MicroSpotType,
  type QuantityLevel,
} from '../types/litter';
import {
  formatConfidencePercent,
  type LitterAiClassification,
} from '../utils/aiLitterDecision';
import { ReportImage } from './ReportImage';

export type AiReviewableField =
  | 'category'
  | 'spotType'
  | 'quantityLevel'
  | 'environment'
  | 'condition';

export type AiPhotoPhase = 'idle' | 'compressing' | 'classifying' | 'done' | 'error';

interface AiClassificationPanelProps {
  inputId: string;
  photoPreviewUrl: string | null;
  photoMetaText?: string | null;
  phase: AiPhotoPhase;
  classification: LitterAiClassification | null;
  errorMessage: string | null;
  overriddenFields: ReadonlySet<AiReviewableField>;
  embedded?: boolean;
  onFileSelected: (file: File) => void;
  onRetryClassify?: () => void;
  onRemovePhotoOnly: () => void;
  onApplyRunnerUp: (field: AiReviewableField, value: string) => void;
}

const FIELD_TITLE: Record<AiReviewableField, string> = {
  category: '種類',
  spotType: '場所',
  quantityLevel: '量',
  environment: '環境',
  condition: '状態',
};

function labelForFieldValue(field: AiReviewableField, value: string): string {
  switch (field) {
    case 'category':
      return CATEGORY_META[value as LitterCategory]?.label ?? value;
    case 'spotType':
      return MICRO_SPOT_META[value as MicroSpotType]?.label ?? value;
    case 'quantityLevel':
      return QUANTITY_META[value as QuantityLevel]?.label ?? value;
    case 'environment':
      return ENVIRONMENT_META[value as EnvironmentType]?.label ?? value;
    case 'condition':
      return CONDITION_LABELS[value as LitterCondition] ?? value;
  }
}

export function AiClassificationPanel({
  inputId,
  photoPreviewUrl,
  photoMetaText,
  phase,
  classification,
  errorMessage,
  overriddenFields,
  embedded = false,
  onFileSelected,
  onRetryClassify,
  onRemovePhotoOnly,
  onApplyRunnerUp,
}: AiClassificationPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const busy = phase === 'compressing' || phase === 'classifying';

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onFileSelected(file);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (galleryInputRef.current) {
      galleryInputRef.current.value = '';
    }
  };

  const triggerPicker = () => {
    fileInputRef.current?.click();
  };

  const triggerGalleryPicker = () => {
    galleryInputRef.current?.click();
  };

  const pendingReviewItems = classification
    ? classification.lowConfidenceFields.filter((f) => !overriddenFields.has(f))
    : [];

  const contextFlags: string[] = [];
  if (classification) {
    if (classification.nearDrain === true) contextFlags.push('水辺・排水溝付近');
    if (classification.hasTrashBin === true) contextFlags.push('ゴミ箱あり');
    if (classification.hasTrashBin === false) contextFlags.push('ゴミ箱なし');
    if (classification.hasShrubs === true) contextFlags.push('草むら');
    if (classification.hasFence === true) contextFlags.push('フェンス・壁際');
  }

  return (
    <div
      data-testid="ai-classification-panel"
      className={
        embedded
          ? 'p-4 sm:p-5 space-y-3'
          : 'bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3'
      }
    >
      <input
        ref={fileInputRef}
        id={inputId}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleInputChange}
        className="sr-only"
      />
      <input
        ref={galleryInputRef}
        id={`${inputId}-gallery`}
        type="file"
        accept="image/*"
        onChange={handleInputChange}
        className="sr-only"
      />

      {/* Minimal Single-Row Camera & Gallery Triggers */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-bold text-slate-900">写真から自動入力</div>
          <p className="text-xs text-slate-500 mt-0.5">
            撮影または写真選択だけで種類・場所・量・環境を自動入力
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={triggerPicker}
            disabled={busy}
            data-testid={`${inputId}-trigger`}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 min-h-[48px] text-xs sm:text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 active:scale-[0.98] disabled:opacity-60 rounded-xl transition-all whitespace-nowrap"
          >
            {busy ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {phase === 'compressing'
                ? '圧縮中…'
                : phase === 'classifying'
                  ? 'AI判定中…'
                  : photoPreviewUrl
                    ? '撮り直す'
                    : '撮影して判定'}
            </span>
          </button>

          <button
            type="button"
            onClick={triggerGalleryPicker}
            disabled={busy}
            data-testid={`${inputId}-gallery-trigger`}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[48px] text-xs sm:text-sm font-semibold text-teal-900 bg-teal-50 hover:bg-teal-100 active:scale-[0.98] border border-teal-200 disabled:opacity-60 rounded-xl transition-all whitespace-nowrap"
          >
            <Images className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>写真を選ぶ</span>
          </button>

          {photoPreviewUrl && !busy && (
            <button
              type="button"
              onClick={onRemovePhotoOnly}
              aria-label="添付写真を外す"
              className="min-w-[48px] min-h-[48px] flex items-center justify-center text-slate-500 hover:text-rose-600 bg-slate-100 hover:bg-rose-50 active:scale-95 rounded-xl transition-all shrink-0"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Compact Thumbnail & Status */}
      {photoPreviewUrl && (
        <div className="flex items-center gap-3 pt-2 border-t border-slate-100">
          <ReportImage
            src={photoPreviewUrl}
            alt="撮影・選択したゴミ写真のプレビュー"
            compactFallback
            className="w-14 h-14 rounded-xl object-cover border border-slate-200 shrink-0"
          />
          <div className="min-w-0 flex-1 text-xs">
            {phase === 'classifying' ? (
              <div className="flex items-center gap-1.5 font-semibold text-teal-800">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                <span>写真から分類しています…</span>
              </div>
            ) : phase === 'done' && classification ? (
              <div className="space-y-0.5">
                {classification.noLitterWarning ? (
                  <div className="flex items-center gap-1.5 font-semibold text-amber-800">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>ゴミが検出できなかったため自動入力を保留しました</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 font-semibold text-teal-800">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>自動入力しました（内容を確認して保存）</span>
                  </div>
                )}
                {photoMetaText && <div className="text-[11px] text-slate-500">{photoMetaText}</div>}
              </div>
            ) : (
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-800">写真を添付済み</div>
                {photoMetaText && <div className="text-[11px] text-slate-500">{photoMetaText}</div>}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Privacy Risk Guardrail Banner */}
      {classification?.privacyWarning && (
        <div
          role="alert"
          data-testid="ai-privacy-warning"
          className="bg-rose-50 border border-rose-200 rounded-xl p-3 space-y-2.5 text-rose-950"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs leading-relaxed">
              <div className="font-bold text-rose-900">
                顔またはナンバーの写り込みを検知しました（
                <span className="tabular-nums">
                  {formatConfidencePercent(classification.privacyRiskProbability)}
                </span>
                ）
              </div>
              <p className="mt-0.5 text-rose-800">
                撮り直すか、写真を外して記録だけ保存してください。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={triggerPicker}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-xl transition-colors"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              <span>撮り直す</span>
            </button>
            <button
              type="button"
              onClick={onRemovePhotoOnly}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] text-xs font-semibold text-rose-900 bg-white border border-rose-300 hover:bg-rose-100 rounded-xl transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>写真を外して記録だけ残す</span>
            </button>
          </div>
        </div>
      )}

      {/* No-Litter Guardrail Banner */}
      {classification?.noLitterWarning && (
        <div
          role="alert"
          data-testid="ai-no-litter-warning"
          className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-amber-950"
        >
          <div className="flex items-start gap-2 text-xs leading-relaxed">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-bold">ゴミがはっきり検出できませんでした</span>
              <span className="text-amber-900 block mt-0.5">
                近づいて撮り直すか、下の項目を手動で選んで保存できます。
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={triggerPicker}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] text-xs font-bold text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-xl transition-colors shrink-0 whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            <span>撮り直す</span>
          </button>
        </div>
      )}

      {/* Clean Unboxed Classification Readout + Low-Confidence Quick Fix */}
      {phase === 'done' && classification && !classification.noLitterWarning && (
        <div
          data-testid="ai-classification-summary"
          className="pt-2 border-t border-slate-100 space-y-2 text-xs"
        >
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-slate-700">
            <span className="whitespace-nowrap">
              種類{' '}
              <strong className="text-slate-900">
                {CATEGORY_META[classification.category.value].label}
              </strong>{' '}
              <span className="text-[11px] text-slate-500 tabular-nums">
                {formatConfidencePercent(classification.category.confidence)}
              </span>
            </span>
            <span className="whitespace-nowrap">
              場所{' '}
              <strong className="text-slate-900">
                {MICRO_SPOT_META[classification.spotType.value].label}
              </strong>{' '}
              <span className="text-[11px] text-slate-500 tabular-nums">
                {formatConfidencePercent(classification.spotType.confidence)}
              </span>
            </span>
            <span className="whitespace-nowrap">
              量{' '}
              <strong className="text-slate-900">
                {QUANTITY_META[classification.quantityLevel.value].label}
              </strong>{' '}
              <span className="text-[11px] text-slate-500 tabular-nums">
                {formatConfidencePercent(classification.quantityLevel.confidence)}
              </span>
            </span>
            <span className="whitespace-nowrap">
              環境{' '}
              <strong className="text-slate-900">
                {ENVIRONMENT_META[classification.environment.value].label}
              </strong>{' '}
              <span className="text-[11px] text-slate-500 tabular-nums">
                {formatConfidencePercent(classification.environment.confidence)}
              </span>
            </span>
            <span className="whitespace-nowrap">
              状態{' '}
              <strong className="text-slate-900">
                {CONDITION_LABELS[classification.condition.value]}
              </strong>{' '}
              <span className="text-[11px] text-slate-500 tabular-nums">
                {formatConfidencePercent(classification.condition.confidence)}
              </span>
            </span>
          </div>

          {contextFlags.length > 0 && (
            <div className="text-[11px] text-teal-800">
              周辺検知: {contextFlags.join(' · ')}
            </div>
          )}

          {pendingReviewItems.length > 0 && (
            <div
              data-testid="ai-low-confidence-review"
              className="pt-2 border-t border-slate-100 space-y-1.5"
            >
              {pendingReviewItems.map((field) => {
                const decision = classification[field];
                return (
                  <div
                    key={field}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700"
                  >
                    <span className="tabular-nums">
                      <strong className="text-amber-800">要確認</strong> {FIELD_TITLE[field]}:{' '}
                      {labelForFieldValue(field, decision.value)}（
                      {formatConfidencePercent(decision.confidence)}）
                    </span>
                    {decision.runnerUp && (
                      <button
                        type="button"
                        onClick={() => onApplyRunnerUp(field, decision.runnerUp!.value)}
                        className="inline-flex items-center px-3 min-h-[44px] text-xs font-semibold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-xl transition-colors whitespace-nowrap tabular-nums"
                      >
                        {labelForFieldValue(field, decision.runnerUp.value)}に変更（
                        {formatConfidencePercent(decision.runnerUp.probability)}）
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Error State with Honest Manual Fallback */}
      {phase === 'error' && errorMessage && (
        <div
          role="alert"
          data-testid="ai-error-banner"
          className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="leading-relaxed">{errorMessage}</span>
          </div>
          {photoPreviewUrl && onRetryClassify && (
            <button
              type="button"
              onClick={onRetryClassify}
              className="inline-flex items-center justify-center gap-1 px-3.5 min-h-[44px] text-xs font-bold text-rose-900 bg-white border border-rose-300 hover:bg-rose-100 rounded-xl shrink-0 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>再判定</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
