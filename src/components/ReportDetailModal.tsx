import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Edit3,
  Flag,
  History,
  MapPin,
  Trash2,
  X,
} from 'lucide-react';
import {
  CATEGORY_GROUP_META,
  CATEGORY_META,
  CLEANUP_STATE_LABELS,
  CONDITION_LABELS,
  COUNT_TYPE_LABELS,
  ENVIRONMENT_META,
  FOOT_TRAFFIC_LABELS,
  MICRO_SPOT_META,
  QUANTITY_META,
  SHOT_SCALE_META,
  SPOT_GROUP_META,
  STATUS_LABELS,
  type LitterReport,
  type ReportStatus,
  type SurveyArea,
} from '../types/litter';
import { haversineDistanceMeters } from '../utils/litterAnalytics';
import { CategoryIcon, MicroSpotIcon } from './CategoryIcon';
import { ReportImage } from './ReportImage';

interface ReportDetailModalProps {
  report: LitterReport | null;
  allReports: LitterReport[];
  areas: SurveyArea[];
  currentUserId: string;
  isAdmin: boolean;
  onClose: () => void;
  onEdit: (report: LitterReport) => void;
  onUpdateStatus: (reportId: string, status: ReportStatus) => Promise<void> | void;
  onDelete: (reportId: string) => Promise<void> | void;
  onSelectReport: (report: LitterReport) => void;
  onFocusLocationOnMap?: (lat: number, lng: number) => void;
}

export function ReportDetailModal({
  report,
  allReports,
  areas,
  currentUserId,
  isAdmin,
  onClose,
  onEdit,
  onUpdateStatus,
  onDelete,
  onSelectReport,
  onFocusLocationOnMap,
}: ReportDetailModalProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    setConfirmingDelete(false);
  }, [report?.id]);

  useEffect(() => {
    if (!report) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [report, onClose]);
  const nearbyHistory = useMemo(() => {
    if (!report) return [];
    return allReports
      .filter(
        (other) =>
          other.id !== report.id &&
          other.status !== 'archived' &&
          haversineDistanceMeters(
            report.latitude,
            report.longitude,
            other.latitude,
            other.longitude,
          ) <= 40,
      )
      .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))
      .slice(0, 4);
  }, [report, allReports]);

  if (!report) return null;

  const catMeta = CATEGORY_META[report.category];
  const envMeta = ENVIRONMENT_META[report.environment];
  const qtyMeta = QUANTITY_META[report.quantityLevel];
  const spotMeta = report.spotType ? MICRO_SPOT_META[report.spotType] : null;
  const areaName = areas.find((a) => a.id === report.areaId)?.name ?? '調査対象エリア';
  const canEdit = isAdmin || report.userId === currentUserId;

  const formattedDate = new Date(report.observedAt).toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-detail-title"
      className="fixed inset-0 z-[1100] flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl max-h-[90vh] bg-white rounded-t-2xl sm:rounded-2xl shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{ backgroundColor: catMeta.bgSoft, color: catMeta.textColor }}
              >
                <CategoryIcon category={report.category} className="w-4 h-4" />
              </span>
              <h2
                id="report-detail-title"
                className="text-base font-bold text-slate-900 truncate"
              >
                {catMeta.label}
                {report.subCategory ? `（${report.subCategory}）` : ''}
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {CATEGORY_GROUP_META[catMeta.group].label}
              {spotMeta ? ` · ${spotMeta.label}` : ''} · {envMeta.label} · {areaName} ·{' '}
              {STATUS_LABELS[report.status]}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="詳細を閉じる"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          <ReportImage
            src={report.imageUrl}
            alt={`${catMeta.label}の現地写真`}
            className="w-full h-52 object-cover rounded-xl"
          />

          {/* Structured Key Facts */}
          <dl className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 bg-teal-50/70 border border-teal-200/80 rounded-xl">
              <dt className="text-teal-800 font-medium">落ちていた場所</dt>
              <dd className="mt-1 font-bold text-teal-950 flex items-center gap-1.5">
                {spotMeta ? (
                  <>
                    <MicroSpotIcon spotType={spotMeta.id} className="w-3.5 h-3.5 shrink-0" />
                    <span>{spotMeta.label}</span>
                  </>
                ) : (
                  <span className="text-slate-500 font-medium">未指定</span>
                )}
              </dd>
              {spotMeta && (
                <div className="text-[11px] text-teal-800/80 mt-0.5">
                  {SPOT_GROUP_META[spotMeta.group].label}
                </div>
              )}
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
              <dt className="text-slate-500 font-medium">回収規模（ゴミ袋換算）</dt>
              <dd className="mt-1 font-bold text-slate-900 tabular-nums">
                {qtyMeta.label}（{qtyMeta.rangeLabel}）
                {report.count !== null && (
                  <span className="ml-1 text-teal-700">· {report.count}個</span>
                )}
              </dd>
              {report.shotScale && (
                <div className="text-[11px] text-slate-500 mt-0.5">
                  撮影距離：{SHOT_SCALE_META[report.shotScale].label}（
                  {SHOT_SCALE_META[report.shotScale].description}）
                </div>
              )}
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
              <dt className="text-slate-500 font-medium">周辺環境・状態</dt>
              <dd className="mt-1 font-semibold text-slate-800">
                {envMeta.label} · {CONDITION_LABELS[report.condition]}
              </dd>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
              <dt className="text-slate-500 font-medium">計測区分・調査者</dt>
              <dd className="mt-1 font-semibold text-slate-800 truncate">
                {COUNT_TYPE_LABELS[report.countType].split('（')[0]} · {report.anonymousReporterId}
              </dd>
            </div>
          </dl>

          {/* Coordinates & Time */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              {formattedDate}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-slate-400" />
              {report.latitude.toFixed(5)}, {report.longitude.toFixed(5)}
            </span>
          </div>

          {/* Site Flags summary line */}
          <div className="text-xs text-slate-600 bg-slate-50 rounded-xl px-3.5 py-2.5 border border-slate-200/70">
            <span className="font-semibold text-slate-800 mr-2">周辺条件:</span>
            {[
              report.nearDrain ? '排水溝・水路付近' : null,
              report.hasShrubs ? '草むら・植え込みあり' : null,
              report.hasFence ? 'フェンス・壁際あり' : null,
              report.hasTrashBin === false
                ? '近くにゴミ箱なし'
                : report.hasTrashBin === true
                  ? 'ゴミ箱あり'
                  : null,
              report.footTraffic ? `人通り：${FOOT_TRAFFIC_LABELS[report.footTraffic]}` : null,
              report.cleanupState ? CLEANUP_STATE_LABELS[report.cleanupState] : null,
            ]
              .filter(Boolean)
              .join(' · ') || '特記事項なし'}
          </div>

          {report.comment && (
            <div className="p-3.5 bg-white border border-slate-200 rounded-xl">
              <div className="text-[11px] font-semibold text-slate-500 mb-1">現地コメント</div>
              <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                {report.comment}
              </p>
            </div>
          )}

          {/* Nearby repeat survey history */}
          {nearbyHistory.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mb-2">
                <History className="w-3.5 h-3.5 text-teal-700" />
                <span>同じ地点（半径40m以内）の過去記録</span>
              </div>
              <div className="space-y-1.5">
                {nearbyHistory.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectReport(item)}
                    className="w-full text-left px-3 py-2 rounded-lg bg-slate-50 hover:bg-slate-100 text-xs flex items-center justify-between gap-2 transition-colors"
                  >
                    <span className="font-medium text-slate-800 truncate">
                      {CATEGORY_META[item.category].label}
                      {item.spotType ? ` · ${MICRO_SPOT_META[item.spotType].label}` : ''}
                    </span>
                    <span className="text-slate-500 tabular-nums shrink-0">
                      {item.observedAt.slice(0, 10)} · {QUANTITY_META[item.quantityLevel].label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {(canEdit || isAdmin || onFocusLocationOnMap) && (
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {onFocusLocationOnMap && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onFocusLocationOnMap(report.latitude, report.longitude);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  地図で見る
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEdit(report);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  編集
                </button>
              )}
              {isAdmin && report.status !== 'verified' && (
                <button
                  type="button"
                  onClick={() => onUpdateStatus(report.id, 'verified')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  確認済にする
                </button>
              )}
              {isAdmin && report.status !== 'flagged' && (
                <button
                  type="button"
                  onClick={() => onUpdateStatus(report.id, 'flagged')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
                >
                  <Flag className="w-3.5 h-3.5" />
                  要確認
                </button>
              )}
            </div>

            {isAdmin && (
              confirmingDelete ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await onDelete(report.id);
                      onClose();
                    }}
                    className="px-3 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                  >
                    本当に削除
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="px-2.5 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 rounded-lg"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  削除
                </button>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
