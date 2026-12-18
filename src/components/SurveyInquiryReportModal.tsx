import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  GitCompare,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  CATEGORY_META,
  CLEAN_REASON_TAG_META,
  MICRO_SPOT_META,
} from '../types/litter';
import {
  buildSegmentSummaryCsv,
  formatInquiryReportMarkdown,
  type InquiryProposal,
  type SavedSurveyRecord,
  type SurveyComparisonSummary,
} from '../utils/surveyInquiryReport';
import { buildExportFilename, triggerFileDownload } from '../utils/mapExportCanvas';

interface SurveyInquiryReportModalProps {
  record: SavedSurveyRecord | null;
  comparison?: SurveyComparisonSummary | null;
  onClose: () => void;
  onSaveEdits: (updated: SavedSurveyRecord) => void;
  onResurveySameArea?: (record: SavedSurveyRecord) => Promise<void>;
}

export function SurveyInquiryReportModal({
  record,
  comparison,
  onClose,
  onSaveEdits,
  onResurveySameArea,
}: SurveyInquiryReportModalProps) {
  const [title, setTitle] = useState('');
  const [reflectionNote, setReflectionNote] = useState('');
  const [proposals, setProposals] = useState<InquiryProposal[]>([]);
  const [copied, setCopied] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    if (!record) return;
    setTitle(record.title);
    setReflectionNote(record.inquirySummary.reflectionNote);
    setProposals(record.inquirySummary.proposals.map((p) => ({ ...p })));
    setSavedFeedback(false);
  }, [record]);

  if (!record) return null;

  const b = record.biasSnapshot;
  const s = record.inquirySummary;

  const buildUpdatedRecord = (): SavedSurveyRecord => ({
    ...record,
    title: title.trim() || record.title,
    updatedAt: new Date().toISOString(),
    inquirySummary: {
      ...record.inquirySummary,
      reflectionNote,
      proposals,
    },
  });

  const handleSave = () => {
    const next = buildUpdatedRecord();
    onSaveEdits(next);
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 2000);
  };

  const handleCopyMarkdown = async () => {
    const current = buildUpdatedRecord();
    onSaveEdits(current);
    const md = formatInquiryReportMarkdown(current, comparison);
    try {
      await navigator.clipboard.writeText(md);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = md;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2200);
  };

  const handleDownloadSegmentCsv = () => {
    const csv = buildSegmentSummaryCsv(buildUpdatedRecord());
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    triggerFileDownload(blob, buildExportFilename('gomilog-segments', 'csv'));
  };

  const handlePrint = () => {
    onSaveEdits(buildUpdatedRecord());
    window.print();
  };

  const updateProposal = (id: string, patch: Partial<InquiryProposal>) => {
    setProposals((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addProposal = () => {
    setProposals((prev) => [
      ...prev,
      {
        id: `prop-custom-${Date.now()}`,
        title: '新しい改善提案',
        targetAudience: '学校・自治体・地域住民',
        evidenceText: `今回の調査（${b.totalMatchedReports}件・密度${b.reportsPer100m}件/100m）の観察結果より`,
        hypothesis: '',
        actionPlan: '',
        verificationMetric: '次回の同一エリア再調査で該当区間の件数・密度を比較検証する。',
      },
    ]);
  };

  const removeProposal = (id: string) => {
    setProposals((prev) => prev.filter((p) => p.id !== id));
  };

  return (
    <div
      data-testid="survey-inquiry-report-modal"
      role="dialog"
      aria-modal="true"
      aria-label="探究調査サマリー・改善提案レポート"
      className="fixed inset-0 z-[1150] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4 print:static print:bg-white print:p-0"
      onClick={onClose}
    >
      <div
        className="w-full h-full sm:h-auto sm:max-h-[92vh] max-w-4xl bg-white sm:rounded-3xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden print:max-h-none print:border-0 print:shadow-none print:rounded-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Bar (Hidden in Print) */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
              探究調査サマリー＆改善案レポート
            </h2>
            <p className="text-[11px] text-slate-500 tabular-nums">
              {record.conductedAt.slice(0, 10)} · 第{record.roundNumber}回 · 参加{' '}
              {record.participantNames.join('・')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="inquiry-copy-report-btn"
              onClick={() => void handleCopyMarkdown()}
              className="inline-flex items-center gap-1 px-3 min-h-[38px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'コピー済' : 'レポートをコピー'}
            </button>
            <button
              type="button"
              onClick={handleDownloadSegmentCsv}
              className="inline-flex items-center gap-1 px-2.5 min-h-[38px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              区間別CSV
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1 px-2.5 min-h-[38px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              印刷 / PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="レポートを閉じる"
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-800 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Printable Report Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-7 py-5 space-y-6 print:overflow-visible print:px-0">
          {/* Editable Title Block */}
          <div className="space-y-1.5 border-b border-slate-200 pb-4">
            <label
              htmlFor="inquiry-report-title"
              className="text-[11px] font-semibold text-slate-500 print:hidden"
            >
              調査タイトル（編集可）
            </label>
            <input
              id="inquiry-report-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full text-lg sm:text-xl font-bold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-teal-700 focus:outline-none pb-1"
            />
            <div className="text-xs text-slate-500 tabular-nums">
              実施日 {record.conductedAt.slice(0, 10)} · 第{record.roundNumber}回調査 · 参加{' '}
              {record.participantNames.join('・')} · 所要約{record.durationMinutes}分 · 実歩行約
              {record.walkedMeters}m
            </div>
          </div>

          {/* Section 1: Quantitative Coverage & Bias Metrics */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold text-slate-500">01. 調査実績と分布の偏り（定量根拠）</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
                <div className="text-[11px] text-slate-500">エリア踏破率</div>
                <div className="text-2xl font-bold text-slate-900 mt-1">{b.coveragePct}%</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {b.visitedSegments}/{b.activeSegments}区間
                  {b.skippedSegments > 0 ? `（除外${b.skippedSegments}）` : ''}
                </div>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
                <div className="text-[11px] text-slate-500">100mあたり密度</div>
                <div className="text-2xl font-bold text-teal-800 mt-1">
                  {b.reportsPer100m}
                  <span className="text-xs font-medium text-slate-500 ml-0.5">件</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  計{b.totalMatchedReports}件 · {(b.visitedLengthMeters / 1000).toFixed(2)}km
                </div>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
                <div className="text-[11px] text-slate-500">上位20%道路への集中</div>
                <div className="text-2xl font-bold text-rose-700 mt-1">
                  {b.paretoTop20SharePct !== null ? `${b.paretoTop20SharePct}%` : '—'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  集中区間 {b.hotspotSegmentCount}か所
                </div>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
                <div className="text-[11px] text-slate-500">クリーン確認率</div>
                <div className="text-2xl font-bold text-emerald-700 mt-1">{b.cleanRatePct}%</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  ゴミ0確認 {b.cleanSegmentCount}区間
                </div>
              </div>
            </div>
            <p className="text-sm text-slate-800 leading-relaxed bg-teal-50/60 border border-teal-200 rounded-2xl px-4 py-3">
              {s.keyFinding}
            </p>
          </section>

          {/* Optional Before/After Comparison Section */}
          {comparison && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
                <GitCompare className="w-3.5 h-3.5 text-teal-700" />
                同一エリア再調査 Before / After 比較
              </h3>
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2 text-xs">
                <p className="font-semibold text-slate-900">{comparison.comparisonHeadline}</p>
                <div className="text-slate-600 tabular-nums">
                  改善 {comparison.improvedCount}区間 · 悪化 {comparison.worsenedCount}区間 ·
                  慢性ホットスポット {comparison.persistentHotspotCount}区間 · クリーン維持{' '}
                  {comparison.stayedCleanCount}区間
                </div>
              </div>
            </section>
          )}

          {/* Section 2: Hotspots vs Clean Streets + Breakdowns */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-slate-500">
                02. ゴミ集中区間 vs クリーン区間（対比）
              </h3>
              {b.topHotspots.length > 0 ? (
                <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden">
                  {b.topHotspots.map((spot) => (
                    <div
                      key={spot.segmentId}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">
                          #{spot.orderIndex} {spot.name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {spot.dominantCategory
                            ? CATEGORY_META[spot.dominantCategory].label
                            : '種類混在'}
                          {' · '}
                          {spot.dominantSpotType
                            ? MICRO_SPOT_META[spot.dominantSpotType].shortLabel
                            : '道路沿い'}
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="font-bold text-rose-700">{spot.reportCount}件</div>
                        <div className="text-[11px] text-slate-500">{spot.densityPer100m}/100m</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-900">
                  ゴミ集中区間は確認されませんでした。
                </div>
              )}

              {b.cleanHighlights.length > 0 && (
                <div className="border border-emerald-200 bg-emerald-50/40 rounded-2xl p-3.5 space-y-1.5">
                  <div className="text-[11px] font-bold text-emerald-900">
                    ゴミ0を確認できたクリーンな道（抜粋）
                  </div>
                  <ul className="space-y-1 text-xs text-slate-700">
                    {b.cleanHighlights.slice(0, 4).map((c) => (
                      <li key={c.segmentId} className="flex items-baseline justify-between gap-2">
                        <span className="font-medium truncate">
                          #{c.orderIndex} {c.name}
                        </span>
                        <span className="text-[11px] text-emerald-800 shrink-0">
                          {c.cleanReasonTag
                            ? CLEAN_REASON_TAG_META[c.cleanReasonTag].shortLabel
                            : c.cleanNote || 'ゴミ0確認'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-bold text-slate-500">03. 種類・場所メカニズムの内訳</h3>
              {s.categoryBreakdown.length > 0 ? (
                <div className="border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                  <div className="text-[11px] font-semibold text-slate-600">ゴミ種類（上位）</div>
                  {s.categoryBreakdown.slice(0, 5).map((item) => (
                    <div key={item.id} className="space-y-1">
                      <div className="flex justify-between text-xs tabular-nums">
                        <span className="font-semibold text-slate-800">{item.label}</span>
                        <span className="text-slate-600">
                          {item.count}件（{item.sharePct}%）
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-teal-700 rounded-full"
                          style={{ width: `${Math.min(100, item.sharePct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-xs text-slate-500">
                  ゴミ記録0件のため内訳はありません。
                </div>
              )}

              {s.spotGroupBreakdown.length > 0 && (
                <div className="border border-slate-200 rounded-2xl p-3.5 space-y-2">
                  <div className="text-[11px] font-semibold text-slate-600">
                    発生・滞留メカニズム（4分類）
                  </div>
                  <div className="space-y-1.5 text-xs tabular-nums">
                    {s.spotGroupBreakdown.map((g) => (
                      <div key={g.id} className="flex items-center justify-between gap-2">
                        <span className="text-slate-700">{g.label}</span>
                        <span className="font-bold text-slate-900">
                          {g.count}件 · {g.sharePct}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {s.contextTagBreakdown.length > 0 && (
                <div className="text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">現場の気づき：</span>
                  {s.contextTagBreakdown
                    .slice(0, 5)
                    .map((t) => `${t.label}(${t.count})`)
                    .join(' · ')}
                </div>
              )}
            </div>
          </section>

          {/* Section 4: Editable Evidence-Based Improvement Proposals */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-500">
                04. データ根拠に基づく原因仮説と改善提案（編集して発表に活用）
              </h3>
              <button
                type="button"
                onClick={addProposal}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg print:hidden"
              >
                <Plus className="w-3.5 h-3.5" />
                提案を追加
              </button>
            </div>

            <div className="space-y-3">
              {proposals.map((prop, idx) => (
                <div
                  key={prop.id}
                  data-testid={`inquiry-proposal-card-${idx}`}
                  className="p-4 bg-white border border-slate-200 rounded-2xl space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`prop-title-${prop.id}`}
                          className="block text-[10px] font-semibold text-slate-500 mb-0.5"
                        >
                          提案 {idx + 1} タイトル
                        </label>
                        <input
                          id={`prop-title-${prop.id}`}
                          type="text"
                          value={prop.title}
                          onChange={(e) => updateProposal(prop.id, { title: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`prop-target-${prop.id}`}
                          className="block text-[10px] font-semibold text-slate-500 mb-0.5"
                        >
                          主な提案先
                        </label>
                        <input
                          id={`prop-target-${prop.id}`}
                          type="text"
                          value={prop.targetAudience}
                          onChange={(e) =>
                            updateProposal(prop.id, { targetAudience: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                      </div>
                    </div>
                    {proposals.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeProposal(prop.id)}
                        aria-label={`提案${idx + 1}を削除`}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg print:hidden"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label
                        htmlFor={`prop-evidence-${prop.id}`}
                        className="block text-[10px] font-semibold text-slate-500 mb-0.5"
                      >
                        根拠データ（実測）
                      </label>
                      <textarea
                        id={`prop-evidence-${prop.id}`}
                        rows={2}
                        value={prop.evidenceText}
                        onChange={(e) => updateProposal(prop.id, { evidenceText: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`prop-hypo-${prop.id}`}
                        className="block text-[10px] font-semibold text-slate-500 mb-0.5"
                      >
                        考えられる原因仮説
                      </label>
                      <textarea
                        id={`prop-hypo-${prop.id}`}
                        rows={2}
                        value={prop.hypothesis}
                        onChange={(e) => updateProposal(prop.id, { hypothesis: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`prop-action-${prop.id}`}
                        className="block text-[10px] font-semibold text-slate-500 mb-0.5"
                      >
                        具体的な改善アクション
                      </label>
                      <textarea
                        id={`prop-action-${prop.id}`}
                        rows={2}
                        value={prop.actionPlan}
                        onChange={(e) => updateProposal(prop.id, { actionPlan: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`prop-verify-${prop.id}`}
                        className="block text-[10px] font-semibold text-slate-500 mb-0.5"
                      >
                        効果検証（次回再調査の目標）
                      </label>
                      <textarea
                        id={`prop-verify-${prop.id}`}
                        rows={2}
                        value={prop.verificationMetric}
                        onChange={(e) =>
                          updateProposal(prop.id, { verificationMetric: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 5: Student Reflection / Field Discussion Notes */}
          <section className="space-y-2">
            <label
              htmlFor="inquiry-reflection-note"
              className="block text-xs font-bold text-slate-500"
            >
              05. 班の考察・気づきメモ
            </label>
            <textarea
              id="inquiry-reflection-note"
              data-testid="inquiry-reflection-textarea"
              rows={3}
              value={reflectionNote}
              onChange={(e) => setReflectionNote(e.target.value)}
              placeholder="実際に歩いてみて気づいたこと、住民や店舗へヒアリングしたい点、次回の再調査で確かめたい仮説などを記入できます。"
              className="w-full px-3.5 py-2.5 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-2xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </section>
        </div>

        {/* Sticky Footer (Hidden in Print) */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 print:hidden">
          {onResurveySameArea ? (
            <button
              type="button"
              onClick={() => {
                onSaveEdits(buildUpdatedRecord());
                void onResurveySameArea(record);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] text-xs font-semibold text-teal-900 bg-white border border-teal-300 hover:bg-teal-50 rounded-xl whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              このエリアで次回再調査をはじめる
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="inquiry-save-edits-btn"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 min-h-[42px] text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl whitespace-nowrap"
            >
              {savedFeedback ? <Check className="w-4 h-4 text-emerald-400" /> : <Save className="w-4 h-4" />}
              {savedFeedback ? '考察を保存しました' : '編集内容を保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
