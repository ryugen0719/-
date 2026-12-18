import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Circle,
  Compass,
  Crosshair,
  FileText,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Paintbrush,
  Pentagon,
  Plus,
  PlusCircle,
  RotateCcw,
  Trash2,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import {
  CLEAN_REASON_TAG_LIST,
  CLEAN_REASON_TAG_META,
  type CleanReasonTagId,
} from '../types/litter';
import {
  SKIP_REASON_LABELS,
  haversineMeters,
  type DistributionBiasSummary,
  type LatLngPoint,
  type RoadSegment,
  type SegmentSkipReason,
  type SurveyBoundary,
  type SurveyCoveragePlan,
} from '../utils/surveyCoveragePlanner';
import {
  type TeamMemberStats,
  type TeamSurveyRoom,
} from '../utils/teamSurvey';
import { TeamSurveyPanel } from './TeamSurveyPanel';

export type BoundaryDraftMode = 'radius' | 'polygon';
export type NavigatorDisplayMode = 'coloring' | 'bias';
type RoadListFilter = 'all' | 'unvisited' | 'visited';

export interface SurveyRouteNavigatorProps {
  plan: SurveyCoveragePlan | null;
  bias: DistributionBiasSummary | null;
  displayMode: NavigatorDisplayMode;
  onChangeDisplayMode: (mode: NavigatorDisplayMode) => void;
  draftMode: BoundaryDraftMode;
  onChangeDraftMode: (mode: BoundaryDraftMode) => void;
  radiusCenter: LatLngPoint;
  radiusMeters: number;
  onChangeRadiusMeters: (meters: number) => void;
  polygonPoints: LatLngPoint[];
  onUndoPolygonPoint: () => void;
  onClearPolygonPoints: () => void;
  onUseCurrentMapCenter: () => void;
  onGeneratePlan: (boundary: SurveyBoundary, name?: string) => Promise<void>;
  generating: boolean;
  planError: string | null;
  gpsTracking: boolean;
  gpsError: string | null;
  gpsPosition: LatLngPoint | null;
  walkedMeters: number;
  elapsedMinutes: number;
  onToggleGpsTracking: () => void;
  selectedSegment: RoadSegment | null;
  nearestUnvisited: { segment: RoadSegment; distanceMeters: number } | null;
  onSelectSegment: (segment: RoadSegment) => void;
  onFocusNearestUnvisited: () => void;
  onToggleSegmentVisited: (segmentId: string) => void;
  onCompleteSegmentClean: (
    segmentId: string,
    cleanInfo?: {
      cleanReasonTag?: CleanReasonTagId;
      cleanNote?: string;
    },
  ) => void;
  onSkipSegment: (segmentId: string, reason: SegmentSkipReason) => void;
  onUnskipSegment: (segmentId: string) => void;
  onFocusSegment: (segment: RoadSegment) => void;
  onFocusPoint: (pt: LatLngPoint) => void;
  onQuickLogAt: (lat: number, lng: number, segment?: RoadSegment | null) => void;
  onFinishAndSummarize: () => void;
  onResetPlan: () => void;
  onExpandOutward?: () => void;
  onFitLoadedCanvas?: () => void;
  onStartPolygonDraw?: () => void;
  onReturnToNormalMap?: () => void;
  expandingCanvas?: boolean;
  onClosePanel?: () => void;
  // Multi-user team survey props
  teamRoom: TeamSurveyRoom | null;
  teamMemberId: string;
  teamMemberStats: TeamMemberStats[];
  preferredTeamName: string;
  pendingInviteCode: string | null;
  teamBusy: boolean;
  teamError: string | null;
  onCreateTeamRoom: (displayName: string) => Promise<void>;
  onJoinTeamRoom: (code: string, displayName: string) => Promise<void>;
  onLeaveTeamRoom: () => void;
  onTeamAutoSplit: () => Promise<void>;
  onTeamSetFreeClaim: () => Promise<void>;
  onClaimSegment?: (segmentId: string) => void;
  onOpenTeamQr?: () => void;
  initialSetupTab?: 'create' | 'join';
}

const RADIUS_PRESETS = [150, 250, 400];
const SKIP_REASON_ENTRIES = Object.entries(SKIP_REASON_LABELS) as Array<
  [SegmentSkipReason, string]
>;

export function SurveyRouteNavigator({
  plan,
  bias,
  displayMode,
  onChangeDisplayMode,
  draftMode,
  onChangeDraftMode,
  radiusCenter,
  radiusMeters,
  onChangeRadiusMeters,
  polygonPoints,
  onUndoPolygonPoint,
  onClearPolygonPoints,
  onUseCurrentMapCenter,
  onGeneratePlan,
  generating,
  planError,
  gpsTracking,
  gpsError,
  gpsPosition,
  walkedMeters,
  elapsedMinutes,
  onToggleGpsTracking,
  selectedSegment,
  nearestUnvisited,
  onSelectSegment,
  onFocusNearestUnvisited,
  onToggleSegmentVisited,
  onCompleteSegmentClean,
  onSkipSegment,
  onUnskipSegment,
  onFocusSegment,
  onFocusPoint,
  onQuickLogAt,
  onFinishAndSummarize,
  onResetPlan,
  onExpandOutward,
  onFitLoadedCanvas,
  onStartPolygonDraw,
  onReturnToNormalMap,
  expandingCanvas = false,
  onClosePanel,
  teamRoom,
  teamMemberId,
  teamMemberStats,
  preferredTeamName,
  pendingInviteCode,
  teamBusy,
  teamError,
  onCreateTeamRoom,
  onJoinTeamRoom,
  onLeaveTeamRoom,
  onTeamAutoSplit,
  onTeamSetFreeClaim,
  onClaimSegment,
  onOpenTeamQr,
  initialSetupTab = 'create',
}: SurveyRouteNavigatorProps) {
  const [customName, setCustomName] = useState('');
  const [onlyMySegments, setOnlyMySegments] = useState(false);
  const [listFilter, setListFilter] = useState<RoadListFilter>('all');
  const [setupTab, setSetupTab] = useState<'create' | 'join'>(
    pendingInviteCode ? 'join' : initialSetupTab,
  );
  const [skipTargetId, setSkipTargetId] = useState<string | null>(null);
  const [cleanTagOpen, setCleanTagOpen] = useState(false);
  const [selectedCleanTag, setSelectedCleanTag] = useState<CleanReasonTagId | undefined>(undefined);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  useEffect(() => {
    if (pendingInviteCode) {
      setSetupTab('join');
    } else {
      setSetupTab(initialSetupTab);
    }
  }, [pendingInviteCode, initialSetupTab]);

  const canBuildPlan =
    draftMode === 'radius' || (draftMode === 'polygon' && polygonPoints.length >= 3);

  const memberById = useMemo(() => {
    const m = new Map<string, TeamSurveyRoom['members'][number]>();
    if (teamRoom) {
      for (const mem of teamRoom.members) {
        m.set(mem.memberId, mem);
      }
    }
    return m;
  }, [teamRoom]);

  const segmentStatMap = useMemo(() => {
    const m = new Map<string, DistributionBiasSummary['segmentStats'][number]>();
    if (bias) {
      for (const st of bias.segmentStats) {
        m.set(st.segmentId, st);
      }
    }
    return m;
  }, [bias]);

  const visibleSegments = useMemo(() => {
    if (!plan) return [];
    let list = plan.segments;
    if (teamRoom && onlyMySegments) {
      const mine = list.filter((seg) => {
        const st = teamRoom.segmentStates[seg.id];
        return st?.assignedMemberId === teamMemberId || st?.visitedByMemberId === teamMemberId;
      });
      if (mine.length > 0) list = mine;
    }
    if (listFilter === 'unvisited') {
      return list.filter((s) => !s.visited && !s.skipped);
    }
    if (listFilter === 'visited') {
      return list.filter((s) => s.visited || s.skipped);
    }
    return list;
  }, [plan, teamRoom, onlyMySegments, teamMemberId, listFilter]);

  const handleSubmitBoundary = async () => {
    if (!canBuildPlan || generating) return;
    const boundary: SurveyBoundary =
      draftMode === 'radius'
        ? { mode: 'radius', center: radiusCenter, radiusMeters }
        : { mode: 'polygon', polygon: polygonPoints };
    await onGeneratePlan(boundary, customName.trim() || undefined);
  };

  if (!plan) {
    return (
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Paintbrush className="w-4 h-4 text-teal-700 shrink-0" />
              塗り絵調査をはじめる
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              範囲を選ぶと通るべき道路が下絵として表示されます。歩いたりタップしたりして順番関係なく塗りつぶせます。
            </p>
          </div>
          {onClosePanel && (
            <button
              type="button"
              onClick={onClosePanel}
              aria-label="調査パネルを閉じる"
              className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* 2-Path Start Switcher */}
        <div
          role="group"
          aria-label="調査の開始方法"
          className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl"
        >
          <button
            type="button"
            data-testid="setup-tab-create"
            onClick={() => setSetupTab('create')}
            aria-pressed={setupTab === 'create'}
            className={`inline-flex items-center justify-center gap-1.5 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              setupTab === 'create'
                ? 'bg-white text-teal-800 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Paintbrush className="w-3.5 h-3.5 shrink-0" />
            新しく塗る
          </button>
          <button
            type="button"
            data-testid="setup-tab-join"
            onClick={() => setSetupTab('join')}
            aria-pressed={setupTab === 'join'}
            className={`inline-flex items-center justify-center gap-1.5 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              setupTab === 'join'
                ? 'bg-white text-teal-800 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            仲間と合流
          </button>
        </div>

        {setupTab === 'join' ? (
          <TeamSurveyPanel
            room={null}
            currentMemberId={teamMemberId}
            memberStats={teamMemberStats}
            preferredName={preferredTeamName}
            pendingInviteCode={pendingInviteCode}
            defaultJoinExpanded
            hasSoloPlan={false}
            busy={teamBusy}
            error={teamError}
            onlyMySegments={onlyMySegments}
            onChangeOnlyMySegments={setOnlyMySegments}
            onCreateRoom={onCreateTeamRoom}
            onJoinRoom={onJoinTeamRoom}
            onLeaveRoom={onLeaveTeamRoom}
            onAutoSplit={onTeamAutoSplit}
            onSetFreeClaim={onTeamSetFreeClaim}
          />
        ) : (
          <>
            <div
              role="group"
              aria-label="調査範囲の指定方法"
              className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl"
            >
              <button
                type="button"
                onClick={() => onChangeDraftMode('radius')}
                aria-pressed={draftMode === 'radius'}
                className={`inline-flex items-center justify-center gap-1.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors ${
                  draftMode === 'radius'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Compass className="w-3.5 h-3.5 text-teal-700" />
                半径で指定
              </button>
              <button
                type="button"
                onClick={() => onChangeDraftMode('polygon')}
                aria-pressed={draftMode === 'polygon'}
                className={`inline-flex items-center justify-center gap-1.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors ${
                  draftMode === 'polygon'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Pentagon className="w-3.5 h-3.5 text-teal-700" />
                自由囲み
              </button>
            </div>

            {draftMode === 'radius' ? (
              <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 tabular-nums">
                    <span>調査半径（徒歩で塗りきれる範囲）</span>
                    <span className="text-teal-800 font-bold">{radiusMeters}m</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {RADIUS_PRESETS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => onChangeRadiusMeters(r)}
                        aria-pressed={radiusMeters === r}
                        className={`py-2 min-h-[38px] text-xs font-semibold rounded-lg border tabular-nums transition-colors ${
                          radiusMeters === r
                            ? 'border-teal-700 bg-teal-50 text-teal-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        半径 {r}m
                      </button>
                    ))}
                  </div>
                  <input
                    type="range"
                    min={100}
                    max={500}
                    step={25}
                    aria-label="調査半径をスライダーで微調整"
                    value={radiusMeters}
                    onChange={(e) => onChangeRadiusMeters(Number(e.target.value))}
                    className="w-full accent-teal-700"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80">
                  <div className="text-[11px] text-slate-600 tabular-nums">
                    中心: {radiusCenter.lat.toFixed(4)}, {radiusCenter.lng.toFixed(4)}
                    <span className="block text-[10px] text-slate-500">
                      地図をタップすると中心位置を移動できます
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onUseCurrentMapCenter}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 bg-white border border-slate-200 hover:bg-teal-50 rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Crosshair className="w-3 h-3" />
                    地図中央
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="text-xs font-semibold text-slate-800">
                  地図上を3点以上タップして調査範囲を囲んでください
                </div>
                {onStartPolygonDraw && (
                  <button
                    type="button"
                    onClick={onStartPolygonDraw}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 min-h-[40px] text-xs font-bold text-teal-900 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                  >
                    <Pentagon className="w-3.5 h-3.5" />
                    地図を見ながら手描きする
                  </button>
                )}
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 tabular-nums">
                  <span>指定済みの頂点：{polygonPoints.length}点（3点以上で作成可）</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onUndoPolygonPoint}
                      disabled={polygonPoints.length === 0}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-40"
                    >
                      <Undo2 className="w-3 h-3" />
                      1点戻す
                    </button>
                    <button
                      type="button"
                      onClick={onClearPolygonPoints}
                      disabled={polygonPoints.length === 0}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-white border border-slate-200 rounded-lg hover:bg-rose-50 disabled:opacity-40"
                    >
                      <Trash2 className="w-3 h-3" />
                      クリア
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="survey-route-name"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                調査エリア名（任意）
              </label>
              <input
                id="survey-route-name"
                type="text"
                maxLength={60}
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder={
                  draftMode === 'radius'
                    ? `例：学校前通り 半径${radiusMeters}m 塗り絵調査`
                    : '例：通学路ブロック 塗り絵調査'
                }
                className="w-full px-3 py-2 min-h-[38px] text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            {planError && (
              <div
                role="alert"
                className="px-3 py-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl"
              >
                {planError}
              </div>
            )}

            <button
              type="button"
              data-testid="generate-survey-route-btn"
              onClick={() => void handleSubmitBoundary()}
              disabled={!canBuildPlan || generating}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 min-h-[44px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-xl transition-colors"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  道路データから下絵マップを作成中…
                </>
              ) : (
                <>
                  <Paintbrush className="w-4 h-4" />
                  塗り絵マップを作成
                </>
              )}
            </button>
          </>
        )}
      </div>
    );
  }

  const focusSeg = selectedSegment ?? nearestUnvisited?.segment ?? null;
  const isShowingSelected = Boolean(selectedSegment);
  const totalKm = (plan.totalLengthMeters / 1000).toFixed(2);
  const visitedCount = bias?.visitedSegments ?? 0;
  const skippedCount = bias?.skippedSegments ?? 0;
  const activeCount = bias?.activeSegments ?? plan.segments.length;
  const unvisitedCount = bias?.unvisitedSegments ?? 0;
  const coveragePct = bias?.coveragePct ?? 0;
  const distanceToFocusMeters =
    gpsPosition && focusSeg
      ? Math.round(haversineMeters(gpsPosition, focusSeg.midpoint))
      : !isShowingSelected && nearestUnvisited
        ? nearestUnvisited.distanceMeters
        : null;

  return (
    <div data-testid="survey-route-navigator" className="space-y-4">
      {/* Plan Header & Reset */}
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 truncate">
              {plan.name}
              {plan.roundNumber && plan.roundNumber > 1 ? `（第${plan.roundNumber}回）` : ''}
            </h2>
            <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
              {plan.source === 'osm_roads' ? 'OSM実道路' : '網羅ライン'} · {activeCount}本
              {skippedCount > 0 ? `（除外${skippedCount}）` : ''} · {totalKm}km · 経過
              {elapsedMinutes}分{walkedMeters > 0 ? ` · 実歩${walkedMeters}m` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onReturnToNormalMap && (
              <button
                type="button"
                onClick={onReturnToNormalMap}
                title="進捗を保持したまま通常マップへ戻る"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                <MapIcon className="w-3 h-3" />
                通常マップ
              </button>
            )}
            {!teamRoom && (
              <button
                type="button"
                onClick={() => setConfirmResetOpen((v) => !v)}
                title="塗り絵をリセットして新しく作り直す"
                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                リセット
              </button>
            )}
          </div>
        </div>

        {confirmResetOpen && !teamRoom && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2">
            <div className="text-[11px] font-semibold text-rose-900">
              現在の塗り絵進捗をリセットしますか？（通常マップに戻るだけなら進捗は消えません）
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setConfirmResetOpen(false);
                  onResetPlan();
                }}
                className="px-2.5 py-1.5 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg whitespace-nowrap"
              >
                リセットして作り直す
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
              >
                キャンセル
              </button>
            </div>
          </div>
        )}

        {plan.sourceNote && (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            {plan.sourceNote}
          </p>
        )}

        {/* Coloring Coverage Achievement Meter + Quick Expand */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
          <div className="flex items-baseline justify-between gap-2 tabular-nums">
            <span className="text-xs font-semibold text-slate-700">
              {teamRoom ? 'チーム達成度' : '塗り絵達成度'}
            </span>
            <span className="text-sm font-bold text-emerald-700">
              {coveragePct}%
              <span className="text-[11px] font-medium text-slate-500 ml-1.5">
                {visitedCount}/{activeCount}本 · {((bias?.visitedLengthMeters ?? 0) / 1000).toFixed(2)}/{totalKm}km
              </span>
            </span>
          </div>
          <div className="h-2.5 w-full bg-slate-200/80 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${Math.min(100, coveragePct)}%` }}
            />
          </div>
          {(onExpandOutward || onFitLoadedCanvas) && (
            <div className="flex items-center gap-1.5 pt-0.5">
              {onExpandOutward && (
                <button
                  type="button"
                  data-testid="nav-expand-outward-btn"
                  onClick={onExpandOutward}
                  disabled={expandingCanvas}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold text-teal-900 bg-white border border-teal-200 hover:bg-teal-50 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {expandingCanvas ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Plus className="w-3 h-3" />
                  )}
                  {expandingCanvas ? '周囲の道を追加中…' : '範囲を外側へ広げる'}
                </button>
              )}
              {onFitLoadedCanvas && (
                <button
                  type="button"
                  onClick={onFitLoadedCanvas}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
                >
                  <Maximize2 className="w-3 h-3" />
                  全体表示
                </button>
              )}
            </div>
          )}
        </div>

        {/* Multi-user Team Survey Room Panel */}
        <TeamSurveyPanel
          room={teamRoom}
          currentMemberId={teamMemberId}
          memberStats={teamMemberStats}
          preferredName={preferredTeamName}
          pendingInviteCode={pendingInviteCode}
          hasSoloPlan={!teamRoom}
          busy={teamBusy}
          error={teamError}
          onlyMySegments={onlyMySegments}
          onChangeOnlyMySegments={setOnlyMySegments}
          onCreateRoom={onCreateTeamRoom}
          onJoinRoom={onJoinTeamRoom}
          onLeaveRoom={onLeaveTeamRoom}
          onAutoSplit={onTeamAutoSplit}
          onSetFreeClaim={onTeamSetFreeClaim}
          onOpenQrModal={onOpenTeamQr}
        />

        {/* Display Mode Switch + GPS Auto-Paint Toggle */}
        <div className="flex items-center gap-1.5 pt-1">
          <div
            role="group"
            aria-label="調査マップ表示モード"
            className="flex-1 grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl"
          >
            <button
              type="button"
              data-testid="nav-mode-coloring"
              onClick={() => onChangeDisplayMode('coloring')}
              aria-pressed={displayMode === 'coloring'}
              className={`py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                displayMode === 'coloring'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              塗り絵マップ
            </button>
            <button
              type="button"
              data-testid="nav-mode-bias"
              onClick={() => onChangeDisplayMode('bias')}
              aria-pressed={displayMode === 'bias'}
              className={`py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                displayMode === 'bias'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              分布の偏り
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleGpsTracking}
            aria-pressed={gpsTracking}
            className={`inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] text-[11px] font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
              gpsTracking
                ? 'border-teal-700 bg-teal-700 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            {gpsTracking ? 'GPS塗り中' : 'GPS自動塗り'}
          </button>
        </div>

        {gpsError && (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            {gpsError}
          </p>
        )}
      </div>

      {displayMode === 'coloring' ? (
        <div className="space-y-3">
          {/* Compact Coloring Key */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 px-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-5 h-0.5 border-t-2 border-dashed border-slate-500" />
              未塗り（下絵）
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-5 h-1.5 rounded-full bg-emerald-500" />
              {teamRoom ? '塗り済み（各自の色）' : '塗り済み'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-5 h-0.5 border-t-2 border-dotted border-slate-300" />
              通行不可
            </span>
          </div>

          {/* Selected or Nearest Uncolored Context Card (No forced route order) */}
          {unvisitedCount === 0 && !selectedSegment ? (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
              <div className="text-xs font-bold text-emerald-900">
                全{activeCount}本の道路を塗り終えました！
              </div>
              <p className="text-[11px] text-emerald-800 leading-relaxed">
                探究レポートを作成して、分布の偏り・原因仮説・改善提案をまとめましょう。
              </p>
              <button
                type="button"
                onClick={onFinishAndSummarize}
                className="w-full py-2.5 min-h-[42px] text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center justify-center gap-1.5"
              >
                <FileText className="w-4 h-4" />
                探究レポートを作成・保存する
              </button>
            </div>
          ) : focusSeg ? (
            <div
              data-testid="active-coloring-road-card"
              className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-teal-800">
                    {isShowingSelected
                      ? '選択中の道路'
                      : 'いちばん近い未塗りの道'}
                  </div>
                  <div className="text-sm font-bold text-slate-900 truncate mt-0.5">
                    {focusSeg.name}
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums mt-0.5">
                    延長 約{focusSeg.lengthMeters}m
                    {distanceToFocusMeters !== null
                      ? ` · 距離 約${distanceToFocusMeters}m`
                      : ''}
                    {focusSeg.visited ? ' · 塗り済み' : focusSeg.skipped ? ' · 対象外' : ' · 未塗り'}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {unvisitedCount > 0 && (
                    <button
                      type="button"
                      onClick={onFocusNearestUnvisited}
                      title="現在地または地図中央から一番近い未塗り道路を表示"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 bg-white border border-teal-200 hover:bg-teal-50 rounded-lg whitespace-nowrap"
                    >
                      <LocateFixed className="w-3 h-3" />
                      近くの未塗りへ
                    </button>
                  )}
                </div>
              </div>

              {/* Primary Field Actions */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="nav-quick-log-btn"
                  onClick={() => {
                    const pt = gpsPosition ?? focusSeg.midpoint;
                    onQuickLogAt(pt.lat, pt.lng, focusSeg);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 py-2 min-h-[42px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                >
                  <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                  ここでゴミを記録
                </button>
                {focusSeg.skipped ? (
                  <button
                    type="button"
                    onClick={() => onUnskipSegment(focusSeg.id)}
                    className="inline-flex items-center justify-center gap-1.5 py-2 min-h-[42px] text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    除外を解除
                  </button>
                ) : focusSeg.visited ? (
                  <button
                    type="button"
                    data-testid="toggle-focus-segment-btn"
                    onClick={() => onToggleSegmentVisited(focusSeg.id)}
                    className="inline-flex items-center justify-center gap-1.5 py-2 min-h-[42px] text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    塗り済み（戻す）
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="complete-next-segment-btn"
                    onClick={() => {
                      onCompleteSegmentClean(
                        focusSeg.id,
                        selectedCleanTag ? { cleanReasonTag: selectedCleanTag } : undefined,
                      );
                      setSelectedCleanTag(undefined);
                      setCleanTagOpen(false);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 py-2 min-h-[42px] text-xs font-bold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-50 rounded-lg transition-colors"
                  >
                    <Paintbrush className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ゴミ0で塗る
                  </button>
                )}
              </div>

              {/* Secondary Clean-Reason & Unreachable Skip Row */}
              {!focusSeg.skipped && !focusSeg.visited && (
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCleanTagOpen((v) => !v)}
                    className="font-semibold text-teal-800 hover:underline"
                  >
                    {selectedCleanTag
                      ? `綺麗な理由：${CLEAN_REASON_TAG_META[selectedCleanTag].shortLabel}`
                      : '＋ 綺麗な理由をメモ（任意）'}
                  </button>
                  <button
                    type="button"
                    data-testid="nav-skip-next-btn"
                    onClick={() =>
                      setSkipTargetId((prev) => (prev === focusSeg.id ? null : focusSeg.id))
                    }
                    className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-rose-700"
                  >
                    <Ban className="w-3 h-3" />
                    通行不可で除外
                  </button>
                </div>
              )}

              {cleanTagOpen && !focusSeg.visited && !focusSeg.skipped && (
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  {CLEAN_REASON_TAG_LIST.map((tag) => {
                    const active = selectedCleanTag === tag.id;
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() =>
                          setSelectedCleanTag((prev) => (prev === tag.id ? undefined : tag.id))
                        }
                        aria-pressed={active}
                        className={`px-2 py-1.5 text-[11px] font-semibold rounded-lg border text-left transition-colors ${
                          active
                            ? 'bg-emerald-700 border-emerald-700 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-emerald-50'
                        }`}
                      >
                        {tag.shortLabel}
                      </button>
                    );
                  })}
                </div>
              )}

              {skipTargetId === focusSeg.id && (
                <div
                  data-testid="skip-reason-picker"
                  className="p-2.5 bg-white border border-slate-200 rounded-xl space-y-1.5"
                >
                  <div className="text-[11px] font-bold text-slate-700">
                    通行不可の理由を選択（塗り対象から除外されます）
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {SKIP_REASON_ENTRIES.map(([reasonKey, label]) => (
                      <button
                        key={reasonKey}
                        type="button"
                        data-testid={`skip-reason-${reasonKey}`}
                        onClick={() => {
                          onSkipSegment(focusSeg.id, reasonKey);
                          setSkipTargetId(null);
                        }}
                        className="px-2 py-1.5 min-h-[34px] text-[11px] font-semibold text-slate-700 bg-slate-50 border border-slate-200 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-800 rounded-lg text-left"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {/* Road List with Filter Tabs (All / Uncolored / Colored) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
              <span className="font-semibold text-slate-700">
                範囲内の道路（地図タップでも塗れます）
              </span>
              <span className="tabular-nums">未塗り {unvisitedCount}本</span>
            </div>

            <div
              role="group"
              aria-label="道路リストの絞り込み"
              className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl text-[11px] font-semibold"
            >
              <button
                type="button"
                onClick={() => setListFilter('all')}
                aria-pressed={listFilter === 'all'}
                className={`py-1.5 rounded-lg transition-colors tabular-nums ${
                  listFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                すべて ({plan.segments.length})
              </button>
              <button
                type="button"
                onClick={() => setListFilter('unvisited')}
                aria-pressed={listFilter === 'unvisited'}
                className={`py-1.5 rounded-lg transition-colors tabular-nums ${
                  listFilter === 'unvisited'
                    ? 'bg-white text-teal-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                未塗り ({unvisitedCount})
              </button>
              <button
                type="button"
                onClick={() => setListFilter('visited')}
                aria-pressed={listFilter === 'visited'}
                className={`py-1.5 rounded-lg transition-colors tabular-nums ${
                  listFilter === 'visited'
                    ? 'bg-white text-emerald-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                塗り済 ({visitedCount + skippedCount})
              </button>
            </div>

            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-[260px] overflow-y-auto bg-white">
              {visibleSegments.length === 0 ? (
                <li className="px-3 py-6 text-center text-xs text-slate-500">
                  {listFilter === 'unvisited'
                    ? '未塗りの道路は残っていません。'
                    : '該当する道路がありません。'}
                </li>
              ) : (
                visibleSegments.map((seg) => {
                  const isFocused = focusSeg?.id === seg.id;
                  const stat = segmentStatMap.get(seg.id);
                  const segState = teamRoom?.segmentStates[seg.id];
                  const assignedMember = segState?.assignedMemberId
                    ? memberById.get(segState.assignedMemberId)
                    : undefined;
                  const paintedMember = segState?.visitedByMemberId
                    ? memberById.get(segState.visitedByMemberId)
                    : undefined;
                  const isMine = segState?.assignedMemberId === teamMemberId;
                  const isSkipped = Boolean(seg.skipped);

                  return (
                    <li
                      key={seg.id}
                      className={`px-2.5 py-2 text-xs transition-colors ${
                        isSkipped
                          ? 'bg-slate-50/80'
                          : isFocused
                            ? 'bg-teal-50/70'
                            : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        {isSkipped ? (
                          <button
                            type="button"
                            onClick={() => onUnskipSegment(seg.id)}
                            aria-label={`${seg.name}の除外を解除`}
                            className="p-1 shrink-0 text-slate-400 hover:text-teal-700"
                            title="除外を解除して未塗りに戻す"
                          >
                            <Ban className="w-4 h-4" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onToggleSegmentVisited(seg.id)}
                            aria-label={`${seg.name}を${seg.visited ? '未塗りに戻す' : '塗り済みにする'}`}
                            className="p-1 shrink-0 text-teal-700 hover:text-teal-900"
                          >
                            {seg.visited ? (
                              <CheckCircle2
                                className="w-4 h-4"
                                style={{ color: paintedMember?.color ?? '#059669' }}
                              />
                            ) : (
                              <Circle className="w-4 h-4 text-slate-300" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSegment(seg);
                            onFocusSegment(seg);
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-semibold truncate ${
                                isSkipped
                                  ? 'text-slate-400 line-through'
                                  : seg.visited
                                    ? 'text-slate-700'
                                    : 'text-slate-900'
                              }`}
                            >
                              {seg.name}
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                              {seg.lengthMeters}m
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[10px] text-slate-500 tabular-nums mt-0.5">
                            {isSkipped && (
                              <span className="text-slate-500 font-medium">
                                通行不可：{seg.skipReason ? SKIP_REASON_LABELS[seg.skipReason] : '除外'}
                              </span>
                            )}
                            {!isSkipped && assignedMember && !seg.visited && (
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: assignedMember.color }}
                                />
                                {isMine ? 'あなた担当' : `${assignedMember.displayName}担当`}
                              </span>
                            )}
                            {!isSkipped && seg.visited && segState?.visitedByName && (
                              <span
                                className="font-medium"
                                style={{ color: paintedMember?.color ?? '#047857' }}
                              >
                                塗り：{segState.visitedByName}
                              </span>
                            )}
                            {!isSkipped && seg.visited && stat && (
                              <span>
                                {stat.reportCount === 0
                                  ? seg.cleanReasonTag
                                    ? `ゴミ0（${CLEAN_REASON_TAG_META[seg.cleanReasonTag].shortLabel}）`
                                    : 'ゴミ0件'
                                  : `発見 ${stat.reportCount}件 (${stat.densityPer100m}/100m)`}
                              </span>
                            )}
                          </div>
                        </button>

                        {isSkipped ? (
                          <button
                            type="button"
                            onClick={() => onUnskipSegment(seg.id)}
                            className="px-2 py-1 text-[10px] font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-md shrink-0"
                          >
                            戻す
                          </button>
                        ) : teamRoom && !seg.visited && onClaimSegment ? (
                          <button
                            type="button"
                            onClick={() => onClaimSegment(seg.id)}
                            className={`px-2 py-1 text-[10px] font-semibold rounded-md border shrink-0 transition-colors ${
                              isMine
                                ? 'border-teal-300 bg-teal-50 text-teal-800'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {isMine ? '担当中' : '担当'}
                          </button>
                        ) : !seg.visited ? (
                          <button
                            type="button"
                            onClick={() =>
                              setSkipTargetId((prev) => (prev === seg.id ? null : seg.id))
                            }
                            aria-label={`${seg.name}を通行不可として除外`}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded shrink-0"
                            title="通行不可として除外"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                      </div>

                      {skipTargetId === seg.id && focusSeg?.id !== seg.id && (
                        <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap gap-1">
                          {SKIP_REASON_ENTRIES.map(([reasonKey, label]) => (
                            <button
                              key={reasonKey}
                              type="button"
                              onClick={() => {
                                onSkipSegment(seg.id, reasonKey);
                                setSkipTargetId(null);
                              }}
                              className="px-2 py-1 text-[10px] font-semibold text-slate-700 bg-slate-100 hover:bg-rose-50 hover:text-rose-800 rounded-md"
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })
              )}
            </ul>
          </div>

          {/* Finish & Save Inquiry Report CTA */}
          <button
            type="button"
            data-testid="finish-survey-report-btn"
            onClick={onFinishAndSummarize}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 min-h-[44px] text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors"
          >
            <FileText className="w-4 h-4 text-teal-300 shrink-0" />
            調査を終了して探究レポートを作成
          </button>
        </div>
      ) : (
        /* Spatial Distribution Bias Mode */
        <div data-testid="distribution-bias-panel" className="space-y-3.5">
          {bias && (
            <>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="text-xs font-bold text-slate-900 leading-snug">
                  {bias.biasHeadline}
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  未塗り・通行不可の道路は分母から除外し、塗り終えた道路だけで密度・偏りを算出しています。
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-[10px] font-semibold text-slate-500">塗り率</div>
                  <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {bias.coveragePct}%
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-[10px] font-semibold text-slate-500">発見密度</div>
                  <div className="text-base font-bold text-teal-800 tabular-nums mt-0.5">
                    {bias.reportsPer100m}
                    <span className="text-[10px] font-medium text-slate-500 ml-0.5">/100m</span>
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded-xl">
                  <div className="text-[10px] font-semibold text-slate-500">上位20%集中</div>
                  <div className="text-base font-bold text-rose-700 tabular-nums mt-0.5">
                    {bias.paretoTop20SharePct !== null ? `${bias.paretoTop20SharePct}%` : '—'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px] tabular-nums">
                <div className="flex items-center justify-between px-2.5 py-2 bg-white border border-slate-200 rounded-lg">
                  <span className="flex items-center gap-1.5 text-slate-700">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-600 shrink-0" />
                    ゴミ集中道路
                  </span>
                  <span className="font-bold text-slate-900">{bias.hotspotSegmentCount}</span>
                </div>
                <div className="flex items-center justify-between px-2.5 py-2 bg-white border border-slate-200 rounded-lg">
                  <span className="flex items-center gap-1.5 text-slate-700">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                    発見あり
                  </span>
                  <span className="font-bold text-slate-900">
                    {Math.max(0, bias.litteredSegmentCount - bias.hotspotSegmentCount)}
                  </span>
                </div>
                <div className="flex items-center justify-between px-2.5 py-2 bg-white border border-slate-200 rounded-lg">
                  <span className="flex items-center gap-1.5 text-slate-700">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                    クリーン ({bias.cleanRatePct}%)
                  </span>
                  <span className="font-bold text-slate-900">{bias.cleanSegmentCount}</span>
                </div>
                <div className="flex items-center justify-between px-2.5 py-2 bg-white border border-slate-200 rounded-lg">
                  <span className="flex items-center gap-1.5 text-slate-700">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0" />
                    未塗り{bias.skippedSegments > 0 ? `/除外${bias.skippedSegments}` : ''}
                  </span>
                  <span className="font-bold text-slate-900">{bias.unvisitedSegments}</span>
                </div>
              </div>

              {bias.topHotspots.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700">
                    ゴミが集中している道路（上位）
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white overflow-hidden">
                    {bias.topHotspots.map((spot) => (
                      <button
                        key={spot.segmentId}
                        type="button"
                        onClick={() => onFocusPoint(spot.midpoint)}
                        className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 flex items-center justify-between gap-2"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <MapPin className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          <span className="font-semibold text-slate-900 truncate">
                            {spot.name}
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-600 tabular-nums whitespace-nowrap shrink-0">
                          {spot.reportCount}件 · {spot.densityPer100m}/100m
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {teamRoom && teamMemberStats.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700">
                    メンバー別の塗り絵実績（合算）
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white overflow-hidden">
                    {teamMemberStats.map((m) => (
                      <div
                        key={m.memberId}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: m.color }}
                          />
                          <span className="font-semibold text-slate-900 truncate">
                            {m.displayName}
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-600 tabular-nums whitespace-nowrap shrink-0">
                          {m.completedSegments}本（{m.completedMeters}m） · 発見{m.reportCount}件
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={onFinishAndSummarize}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 min-h-[42px] text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors"
              >
                <FileText className="w-4 h-4 text-teal-300" />
                探究サマリー＆改善案レポートを作成
              </button>

              {bias.unvisitedSegments > 0 && (
                <button
                  type="button"
                  onClick={() => onChangeDisplayMode('coloring')}
                  className="w-full py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-xl transition-colors"
                >
                  未塗りの{bias.unvisitedSegments}本を続けて塗る
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
