import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Cloud,
  FileText,
  GitCompare,
  History,
  LogIn,
  Minus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  compareSurveyRecords,
  type SavedSurveyRecord,
  type SurveyComparisonSummary,
} from '../utils/surveyInquiryReport';

interface SurveyHistoryPanelProps {
  records: SavedSurveyRecord[];
  onOpenReport: (record: SavedSurveyRecord) => void;
  onResurveySameArea: (record: SavedSurveyRecord) => Promise<void>;
  onDeleteRecord: (recordId: string) => void;
  resurveyingId?: string | null;
  isSignedIn?: boolean;
  onSignIn?: () => Promise<void>;
}

export function SurveyHistoryPanel({
  records,
  onOpenReport,
  onResurveySameArea,
  onDeleteRecord,
  resurveyingId,
  isSignedIn = false,
  onSignIn,
}: SurveyHistoryPanelProps) {
  const [comparingGroupId, setComparingGroupId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const groupedByArea = useMemo(() => {
    const map = new Map<string, SavedSurveyRecord[]>();
    for (const rec of records) {
      const list = map.get(rec.areaGroupId) ?? [];
      list.push(rec);
      map.set(rec.areaGroupId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.conductedAt.localeCompare(b.conductedAt));
    }
    return map;
  }, [records]);

  const activeComparison: SurveyComparisonSummary | null = useMemo(() => {
    if (!comparingGroupId) return null;
    const list = groupedByArea.get(comparingGroupId);
    if (!list || list.length < 2) return null;
    return compareSurveyRecords(list[0], list[list.length - 1]);
  }, [comparingGroupId, groupedByArea]);

  const cloudSyncStrip = (
    <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-[11px]">
      <span className="flex items-center gap-1.5 text-slate-600 min-w-0">
        <Cloud
          className={`w-3.5 h-3.5 shrink-0 ${isSignedIn ? 'text-teal-700' : 'text-slate-400'}`}
          aria-hidden="true"
        />
        <span className="truncate">
          {isSignedIn
            ? 'クラウドに自動保存・別端末と同期中'
            : 'この端末に自動保存中（ログインでクラウド同期）'}
        </span>
      </span>
      {!isSignedIn && onSignIn && (
        <button
          type="button"
          onClick={() => void onSignIn()}
          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] text-[11px] font-bold text-teal-800 bg-white border border-teal-200 hover:bg-teal-50 rounded-lg whitespace-nowrap shrink-0"
        >
          <LogIn className="w-3 h-3" />
          ログイン
        </button>
      )}
    </div>
  );

  if (records.length === 0) {
    return (
      <div className="space-y-3">
        {cloudSyncStrip}
        <div
          data-testid="survey-history-empty"
          className="p-5 bg-slate-50 border border-slate-200 rounded-2xl text-center space-y-2"
        >
          <History className="w-7 h-7 text-slate-400 mx-auto" />
          <div className="text-xs font-bold text-slate-800">保存済みの調査履歴はまだありません</div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            調査ルートを歩いて「調査を終了してまとめる」を押すと、ここに保存されます。同じ範囲で2回目を調査すると Before / After の比較も自動生成されます。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="survey-history-panel" className="space-y-3.5">
      {cloudSyncStrip}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900">調査履歴と再調査比較</h2>
          <p className="text-[11px] text-slate-500 tabular-nums">
            保存済み {records.length}件 · 同じ範囲の再調査で効果検証できます
          </p>
        </div>
      </div>

      {/* Inline Before/After Comparison Card when toggled */}
      {activeComparison && (
        <div
          data-testid="area-comparison-panel"
          className="p-3.5 bg-teal-50/70 border border-teal-200 rounded-2xl space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-teal-950 flex items-center gap-1.5">
                <GitCompare className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                同一エリア Before / After 比較
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums mt-0.5">
                {activeComparison.beforeDate.slice(0, 10)} → {activeComparison.afterDate.slice(0, 10)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setComparingGroupId(null)}
              className="text-[11px] font-semibold text-slate-600 hover:text-slate-900"
            >
              閉じる
            </button>
          </div>

          <p className="text-xs font-semibold text-slate-900 leading-relaxed">
            {activeComparison.comparisonHeadline}
          </p>

          <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
            <div className="p-2 bg-white border border-slate-200 rounded-xl">
              <div className="text-[10px] text-slate-500">発見密度/100m</div>
              <div className="text-xs font-bold text-slate-900 mt-0.5">
                {activeComparison.densityBefore} → {activeComparison.densityAfter}
              </div>
              <div
                className={`text-[10px] font-bold mt-0.5 inline-flex items-center gap-0.5 ${
                  activeComparison.densityDelta < 0
                    ? 'text-emerald-700'
                    : activeComparison.densityDelta > 0
                      ? 'text-rose-700'
                      : 'text-slate-500'
                }`}
              >
                {activeComparison.densityDelta < 0 ? (
                  <ArrowDownRight className="w-3 h-3" />
                ) : activeComparison.densityDelta > 0 ? (
                  <ArrowUpRight className="w-3 h-3" />
                ) : (
                  <Minus className="w-3 h-3" />
                )}
                {activeComparison.densityChangePct !== null
                  ? `${activeComparison.densityChangePct > 0 ? '+' : ''}${activeComparison.densityChangePct}%`
                  : `${activeComparison.densityDelta > 0 ? '+' : ''}${activeComparison.densityDelta}`}
              </div>
            </div>
            <div className="p-2 bg-white border border-slate-200 rounded-xl">
              <div className="text-[10px] text-slate-500">クリーン率</div>
              <div className="text-xs font-bold text-slate-900 mt-0.5">
                {activeComparison.cleanRateBefore}% → {activeComparison.cleanRateAfter}%
              </div>
              <div
                className={`text-[10px] font-bold mt-0.5 ${
                  activeComparison.cleanRateDelta > 0
                    ? 'text-emerald-700'
                    : activeComparison.cleanRateDelta < 0
                      ? 'text-rose-700'
                      : 'text-slate-500'
                }`}
              >
                {activeComparison.cleanRateDelta > 0 ? '+' : ''}
                {activeComparison.cleanRateDelta}pt
              </div>
            </div>
            <div className="p-2 bg-white border border-slate-200 rounded-xl">
              <div className="text-[10px] text-slate-500">区間差分</div>
              <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                改善 {activeComparison.improvedCount}
              </div>
              <div className="text-[10px] text-rose-700">
                悪化 {activeComparison.worsenedCount} / 慢性 {activeComparison.persistentHotspotCount}
              </div>
            </div>
          </div>

          {activeComparison.segmentDiffs.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-40 overflow-y-auto">
              {activeComparison.segmentDiffs.slice(0, 8).map((diff) => (
                <div
                  key={diff.segmentId}
                  className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="font-semibold text-slate-800 truncate">
                    #{diff.orderIndex} {diff.name}
                  </span>
                  <span className="tabular-nums whitespace-nowrap shrink-0 text-slate-600">
                    {diff.beforeCount}件 → {diff.afterCount}件
                    <span
                      className={`ml-1.5 font-bold ${
                        diff.outcome === 'improved' || diff.outcome === 'stayed_clean'
                          ? 'text-emerald-700'
                          : diff.outcome === 'worsened' || diff.outcome === 'persistent_hotspot'
                            ? 'text-rose-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {diff.outcome === 'improved'
                        ? '改善'
                        : diff.outcome === 'worsened'
                          ? '悪化'
                          : diff.outcome === 'persistent_hotspot'
                            ? '慢性集中'
                            : diff.outcome === 'stayed_clean'
                              ? 'クリーン維持'
                              : '変化なし'}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Saved Records List */}
      <ul className="space-y-2.5">
        {records.map((rec) => {
          const groupPeers = groupedByArea.get(rec.areaGroupId) ?? [];
          const canCompare = groupPeers.length >= 2;
          const isBusy = resurveyingId === rec.id;

          return (
            <li
              key={rec.id}
              data-testid={`saved-survey-item-${rec.id}`}
              className="p-3.5 bg-white border border-slate-200 rounded-2xl space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    {rec.title}
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {rec.conductedAt.slice(0, 10)} · 第{rec.roundNumber}回 ·{' '}
                    {rec.isTeamSurvey ? `班 ${rec.participantNames.length}名` : '1人調査'} · 約
                    {rec.durationMinutes}分
                  </div>
                </div>
                {confirmDeleteId === rec.id ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteRecord(rec.id);
                        setConfirmDeleteId(null);
                      }}
                      className="px-2 py-1 text-[10px] font-bold text-white bg-rose-600 rounded-md"
                    >
                      削除する
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-1 text-[10px] font-medium text-slate-600 bg-slate-100 rounded-md"
                    >
                      戻す
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(rec.id)}
                    aria-label={`${rec.title}を履歴から削除`}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                <span>
                  踏破 <strong className="text-slate-900">{rec.biasSnapshot.coveragePct}%</strong>
                </span>
                <span>·</span>
                <span>
                  密度{' '}
                  <strong className="text-teal-800">
                    {rec.biasSnapshot.reportsPer100m}/100m
                  </strong>
                </span>
                <span>·</span>
                <span>
                  クリーン{' '}
                  <strong className="text-emerald-700">{rec.biasSnapshot.cleanRatePct}%</strong>
                </span>
                <span>·</span>
                <span>発見 {rec.biasSnapshot.totalMatchedReports}件</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  data-testid="history-open-report-btn"
                  onClick={() => onOpenReport(rec)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] text-[11px] font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  探究レポート
                </button>
                <button
                  type="button"
                  data-testid="history-resurvey-btn"
                  disabled={isBusy}
                  onClick={() => void onResurveySameArea(rec)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  {isBusy ? '作成中…' : '同じ範囲で再調査'}
                </button>
                {canCompare && (
                  <button
                    type="button"
                    data-testid="history-compare-btn"
                    onClick={() =>
                      setComparingGroupId((prev) =>
                        prev === rec.areaGroupId ? null : rec.areaGroupId,
                      )
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold rounded-lg border whitespace-nowrap ${
                      comparingGroupId === rec.areaGroupId
                        ? 'bg-teal-50 border-teal-600 text-teal-900'
                        : 'bg-white border-slate-200 text-teal-800 hover:bg-teal-50'
                    }`}
                  >
                    <GitCompare className="w-3.5 h-3.5 shrink-0" />
                    比較({groupPeers.length}回)
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
