import { useMemo, useState } from 'react';
import {
  Check,
  Cloud,
  Eraser,
  Eye,
  EyeOff,
  Footprints,
  Globe,
  HardDrive,
  Lock,
  Navigation,
  Pencil,
  Play,
  PlusCircle,
  Save,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  buildDefaultTrackTitle,
  computeTrackDistanceMeters,
  formatWalkDistance,
  type WalkedStroke,
  type WalkedTrack,
  type WalkedTrackVisibility,
} from '../utils/walkedTracks';

export type ManualTrackTool = 'none' | 'draw' | 'erase';

export interface WalkedTracksPanelProps {
  gpsRecording: boolean;
  gpsError: string | null;
  manualTool: ManualTrackTool;
  onToggleGpsRecording: () => void;
  onChangeManualTool: (tool: ManualTrackTool) => void;
  draftStrokes: WalkedStroke[];
  draftElapsedMinutes: number;
  onUndoDraftStroke: () => void;
  onClearDraft: () => void;
  onSaveDraft: (input: {
    title: string;
    visibility: WalkedTrackVisibility;
  }) => Promise<void> | void;
  savingDraft: boolean;
  onQuickLogHere: () => void;
  // Saved tracks & visibility controls
  tracks: WalkedTrack[];
  showTracksOnMap: boolean;
  onToggleShowTracksOnMap: () => void;
  hiddenTrackIds: ReadonlySet<string>;
  onToggleTrackVisibilityOnMap: (trackId: string) => void;
  trackAuthorFilter: 'all' | 'mine';
  onChangeTrackAuthorFilter: (filter: 'all' | 'mine') => void;
  onFocusTrack: (track: WalkedTrack) => void;
  onUpdateTrack: (
    trackId: string,
    updates: { title?: string; visibility?: WalkedTrackVisibility },
  ) => Promise<void> | void;
  onDeleteTrack: (trackId: string) => Promise<void> | void;
  currentUserId: string;
  isAdmin: boolean;
  isSignedIn: boolean;
  onSignIn: () => Promise<void>;
  onClosePanel?: () => void;
}

function formatTrackDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}/${day} ${hh}:${mm}`;
}

function recordModeLabel(mode: WalkedTrack['recordMode']): string {
  if (mode === 'manual') return '手動';
  if (mode === 'mixed') return 'GPS+手動';
  return 'GPS';
}

export function WalkedTracksPanel({
  gpsRecording,
  gpsError,
  manualTool,
  onToggleGpsRecording,
  onChangeManualTool,
  draftStrokes,
  draftElapsedMinutes,
  onUndoDraftStroke,
  onClearDraft,
  onSaveDraft,
  savingDraft,
  onQuickLogHere,
  tracks,
  showTracksOnMap,
  onToggleShowTracksOnMap,
  hiddenTrackIds,
  onToggleTrackVisibilityOnMap,
  trackAuthorFilter,
  onChangeTrackAuthorFilter,
  onFocusTrack,
  onUpdateTrack,
  onDeleteTrack,
  currentUserId,
  isAdmin,
  isSignedIn,
  onSignIn,
  onClosePanel,
}: WalkedTracksPanelProps) {
  const [draftTitle, setDraftTitle] = useState('');
  const [draftVisibility, setDraftVisibility] = useState<WalkedTrackVisibility>('shared');
  const [confirmClearDraft, setConfirmClearDraft] = useState(false);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [deletingTrackId, setDeletingTrackId] = useState<string | null>(null);

  const validDraftStrokes = useMemo(
    () => draftStrokes.filter((s) => s.points.length >= 2),
    [draftStrokes],
  );
  const draftDistanceMeters = useMemo(
    () => computeTrackDistanceMeters(draftStrokes),
    [draftStrokes],
  );
  const hasDraftPoints = draftStrokes.some((s) => s.points.length > 0);
  const canSaveDraft = validDraftStrokes.length > 0;

  const filteredTracks = useMemo(() => {
    if (trackAuthorFilter === 'mine') {
      return tracks.filter((t) => t.userId === currentUserId || t.source === 'local');
    }
    return tracks;
  }, [tracks, trackAuthorFilter, currentUserId]);

  const totalSavedMeters = useMemo(
    () => filteredTracks.reduce((sum, t) => sum + t.distanceMeters, 0),
    [filteredTracks],
  );

  const handleConfirmSave = async () => {
    if (!canSaveDraft || savingDraft) return;
    const finalTitle = draftTitle.trim() || buildDefaultTrackTitle();
    await onSaveDraft({ title: finalTitle, visibility: draftVisibility });
    setDraftTitle('');
    setConfirmClearDraft(false);
  };

  return (
    <div data-testid="walked-tracks-panel" className="space-y-5">
      {/* Section 1: Record Walked Path */}
      <section className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Footprints className="w-4 h-4 text-teal-700 shrink-0" />
              通った道を記録
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              歩いた道に印を残すと、ゴミがなく写真を撮らなかった場所も「調査済み」と一目で分かります。
            </p>
          </div>
          {onClosePanel && (
            <button
              type="button"
              onClick={onClosePanel}
              aria-label="パネルを閉じる"
              className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Primary GPS Recording CTA */}
        <button
          type="button"
          data-testid="toggle-gps-record-btn"
          onClick={onToggleGpsRecording}
          className={`w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 min-h-[44px] text-xs font-bold rounded-xl transition-colors whitespace-nowrap ${
            gpsRecording
              ? 'bg-rose-600 hover:bg-rose-700 text-white'
              : 'bg-teal-700 hover:bg-teal-800 text-white'
          }`}
        >
          {gpsRecording ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current shrink-0" />
              GPS記録を停止
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              GPSで記録を開始
            </>
          )}
        </button>

        {/* Manual Trace & Erase Row */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="toggle-manual-draw-btn"
            onClick={() => onChangeManualTool(manualTool === 'draw' ? 'none' : 'draw')}
            aria-pressed={manualTool === 'draw'}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 min-h-[40px] text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap ${
              manualTool === 'draw'
                ? 'border-teal-700 bg-teal-50 text-teal-900'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" />
            {manualTool === 'draw' ? 'なぞり中（終了）' : '地図をなぞる'}
          </button>
          <button
            type="button"
            data-testid="toggle-manual-erase-btn"
            onClick={() => onChangeManualTool(manualTool === 'erase' ? 'none' : 'erase')}
            aria-pressed={manualTool === 'erase'}
            disabled={!hasDraftPoints}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 min-h-[40px] text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap disabled:opacity-40 ${
              manualTool === 'erase'
                ? 'border-rose-600 bg-rose-50 text-rose-900'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Eraser className="w-3.5 h-3.5 shrink-0" />
            {manualTool === 'erase' ? '消去モード中' : '線をタップで消す'}
          </button>
        </div>

        {manualTool === 'draw' && (
          <p className="text-[11px] text-teal-800 bg-teal-50 border border-teal-200/80 rounded-lg px-3 py-2 leading-relaxed">
            地図上で歩いた道をドラッグしてなぞると印がつきます。地図を動かしたいときは「なぞり中（終了）」を押してください。
          </p>
        )}

        {manualTool === 'erase' && (
          <p className="text-[11px] text-rose-800 bg-rose-50 border border-rose-200/80 rounded-lg px-3 py-2 leading-relaxed">
            記録中のラインをタップすると、その1本だけ消せます。
          </p>
        )}

        {gpsError && (
          <p
            role="alert"
            className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
          >
            {gpsError}
          </p>
        )}

        {/* Active Draft Summary & Save Controls */}
        {(gpsRecording || hasDraftPoints) && (
          <div
            data-testid="active-draft-track-box"
            className="pt-3 border-t border-slate-200 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
              <span className="font-semibold text-slate-800">
                {gpsRecording ? '現在の調査（記録中）' : '保存前の軌跡'}
              </span>
              <span className="text-slate-600 font-medium">
                {formatWalkDistance(draftDistanceMeters)} · {draftElapsedMinutes}分 ·{' '}
                {validDraftStrokes.length}本
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onQuickLogHere}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 min-h-[38px] text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg whitespace-nowrap"
              >
                <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                ゴミを登録
              </button>
              <button
                type="button"
                onClick={onUndoDraftStroke}
                disabled={!hasDraftPoints}
                className="inline-flex items-center justify-center gap-1 py-2 px-2.5 min-h-[38px] text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 rounded-lg whitespace-nowrap shrink-0"
              >
                <Undo2 className="w-3.5 h-3.5" />
                1本戻す
              </button>
            </div>

            {canSaveDraft && (
              <div className="space-y-2 pt-1">
                <input
                  type="text"
                  maxLength={80}
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder={`メモ名（空欄なら「${buildDefaultTrackTitle()}」）`}
                  aria-label="軌跡のタイトル"
                  className="w-full px-3 py-2 min-h-[38px] text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />

                {isSignedIn && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span>公開範囲</span>
                    <div
                      role="group"
                      aria-label="軌跡の公開範囲"
                      className="inline-flex p-0.5 bg-slate-100 rounded-lg"
                    >
                      <button
                        type="button"
                        onClick={() => setDraftVisibility('shared')}
                        aria-pressed={draftVisibility === 'shared'}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                          draftVisibility === 'shared'
                            ? 'bg-white text-teal-800 shadow-2xs'
                            : 'text-slate-600'
                        }`}
                      >
                        <Globe className="w-3 h-3" />
                        みんなと共有
                      </button>
                      <button
                        type="button"
                        onClick={() => setDraftVisibility('private')}
                        aria-pressed={draftVisibility === 'private'}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                          draftVisibility === 'private'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-600'
                        }`}
                      >
                        <Lock className="w-3 h-3" />
                        自分のみ
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="save-walked-track-btn"
                    onClick={() => void handleConfirmSave()}
                    disabled={savingDraft}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[42px] text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    {savingDraft ? '保存中…' : '通った道を保存'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearDraft((v) => !v)}
                    className="px-3 py-2.5 min-h-[42px] text-xs font-semibold text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl whitespace-nowrap shrink-0"
                  >
                    破棄
                  </button>
                </div>

                {confirmClearDraft && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-rose-900 font-medium">保存せずに消しますか？</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmClearDraft(false);
                          setDraftTitle('');
                          onClearDraft();
                        }}
                        className="px-2.5 py-1 font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-md"
                      >
                        消す
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearDraft(false)}
                        className="px-2 py-1 font-semibold text-slate-700 bg-white border border-slate-200 rounded-md"
                      >
                        戻す
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 2: Saved History & Map Overlay Controls */}
      <section className="pt-4 border-t border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-900">保存済みの通った道</h3>
            <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
              {filteredTracks.length}件 · 合計 {formatWalkDistance(totalSavedMeters)}
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleShowTracksOnMap}
            aria-pressed={showTracksOnMap}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold rounded-lg border whitespace-nowrap transition-colors ${
              showTracksOnMap
                ? 'border-teal-300 bg-teal-50 text-teal-900'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {showTracksOnMap ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            {showTracksOnMap ? '地図に表示中' : '非表示中'}
          </button>
        </div>

        {/* Color Legend (clean inline text, no pill boxes) */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-teal-600/75" />
            自分の調査
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-sky-600/65" />
            他メンバーの共有
          </span>
        </div>

        {isSignedIn ? (
          <div
            role="group"
            aria-label="軌跡の絞り込み"
            className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl text-[11px] font-semibold"
          >
            <button
              type="button"
              onClick={() => onChangeTrackAuthorFilter('all')}
              aria-pressed={trackAuthorFilter === 'all'}
              className={`py-1.5 rounded-lg transition-colors whitespace-nowrap ${
                trackAuthorFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              全員の軌跡 ({tracks.length})
            </button>
            <button
              type="button"
              onClick={() => onChangeTrackAuthorFilter('mine')}
              aria-pressed={trackAuthorFilter === 'mine'}
              className={`py-1.5 rounded-lg transition-colors whitespace-nowrap ${
                trackAuthorFilter === 'mine'
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              自分の軌跡
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600">
            <span className="leading-snug">
              ログインするとクラウド保存・他メンバーの軌跡とも重ねて見られます。
            </span>
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="text-teal-800 font-bold hover:underline whitespace-nowrap shrink-0"
            >
              ログイン
            </button>
          </div>
        )}

        {filteredTracks.length === 0 ? (
          <div className="py-6 px-3 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
            まだ保存された軌跡がありません。「GPSで記録を開始」または「地図をなぞる」で通った道に印を残せます。
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white overflow-hidden">
            {filteredTracks.map((track) => {
              const isOwn = track.userId === currentUserId || track.source === 'local';
              const canManage = isOwn || isAdmin;
              const isHidden = hiddenTrackIds.has(track.id);
              const isEditing = editingTrackId === track.id;
              const isDeleting = deletingTrackId === track.id;

              return (
                <li key={track.id} className="px-3 py-2.5 space-y-1.5">
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleTrackVisibilityOnMap(track.id)}
                      aria-label={isHidden ? `${track.title}を表示` : `${track.title}を非表示`}
                      title={isHidden ? '地図に表示する' : 'この軌跡だけ隠す'}
                      className={`p-1 mt-0.5 rounded shrink-0 ${
                        isHidden ? 'text-slate-300 hover:text-slate-500' : 'text-teal-700 hover:text-teal-900'
                      }`}
                    >
                      {isHidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>

                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            maxLength={80}
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            className="flex-1 min-w-0 px-2 py-1 text-xs border border-teal-500 rounded-md focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              void onUpdateTrack(track.id, {
                                title: editingTitle.trim() || track.title,
                              });
                              setEditingTrackId(null);
                            }}
                            aria-label="タイトルを保存"
                            className="p-1 text-teal-700 hover:bg-teal-50 rounded"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTrackId(null)}
                            aria-label="編集をキャンセル"
                            className="p-1 text-slate-400 hover:bg-slate-100 rounded"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onFocusTrack(track)}
                          className="w-full text-left group"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`w-1.5 h-3.5 rounded-full shrink-0 ${
                                isOwn ? 'bg-teal-600' : 'bg-sky-600'
                              }`}
                            />
                            <span
                              className={`text-xs font-semibold truncate group-hover:text-teal-800 ${
                                isHidden ? 'text-slate-400 line-through' : 'text-slate-900'
                              }`}
                            >
                              {track.title}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums mt-0.5 flex flex-wrap items-center gap-x-1.5">
                            <span>{formatTrackDate(track.startedAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatWalkDistance(track.distanceMeters)}</span>
                            {track.durationMinutes > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{track.durationMinutes}分</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>{recordModeLabel(track.recordMode)}</span>
                            {!isOwn && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate max-w-[90px]">
                                  {track.recorderDisplayName}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-0.5">
                              {track.source === 'cloud' ? (
                                <>
                                  <Cloud className="w-3 h-3 text-teal-600" />
                                  {track.visibility === 'private' ? '自分のみ' : '共有'}
                                </>
                              ) : (
                                <>
                                  <HardDrive className="w-3 h-3 text-slate-400" />
                                  端末
                                </>
                              )}
                            </span>
                          </div>
                        </button>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onFocusTrack(track)}
                          title="地図でこの軌跡へ移動"
                          aria-label={`${track.title}へ移動`}
                          className="p-1.5 text-slate-400 hover:text-teal-700 rounded"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTrackId(track.id);
                                setEditingTitle(track.title);
                              }}
                              title="名前を変更"
                              aria-label={`${track.title}の名前を変更`}
                              className="p-1.5 text-slate-400 hover:text-slate-700 rounded"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeletingTrackId((prev) => (prev === track.id ? null : track.id))
                              }
                              title="削除"
                              aria-label={`${track.title}を削除`}
                              className="p-1.5 text-slate-400 hover:text-rose-600 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {isDeleting && canManage && (
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-[11px]">
                      <span className="text-rose-800 font-medium">この軌跡を削除しますか？</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setDeletingTrackId(null);
                            void onDeleteTrack(track.id);
                          }}
                          className="px-2.5 py-1 font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-md"
                        >
                          削除
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingTrackId(null)}
                          className="px-2 py-1 font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
                        >
                          キャンセル
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
