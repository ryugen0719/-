import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Loader2,
  LogOut,
  QrCode,
  Shuffle,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  TeamMemberStats,
  TeamSurveyRoom,
} from '../utils/teamSurvey';

export interface TeamSurveyPanelProps {
  room: TeamSurveyRoom | null;
  currentMemberId: string;
  memberStats: TeamMemberStats[];
  preferredName: string;
  pendingInviteCode: string | null;
  defaultJoinExpanded?: boolean;
  hasSoloPlan: boolean;
  busy: boolean;
  error: string | null;
  onlyMySegments: boolean;
  onChangeOnlyMySegments: (val: boolean) => void;
  onCreateRoom: (displayName: string) => Promise<void>;
  onJoinRoom: (code: string, displayName: string) => Promise<void>;
  onLeaveRoom: () => void;
  onAutoSplit: () => Promise<void>;
  onSetFreeClaim: () => Promise<void>;
  onOpenQrModal?: () => void;
}

export function TeamSurveyPanel({
  room,
  currentMemberId,
  memberStats,
  preferredName,
  pendingInviteCode,
  defaultJoinExpanded = false,
  hasSoloPlan,
  busy,
  error,
  onlyMySegments,
  onChangeOnlyMySegments,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onAutoSplit,
  onSetFreeClaim,
  onOpenQrModal,
}: TeamSurveyPanelProps) {
  const [joinOpen, setJoinOpen] = useState(Boolean(pendingInviteCode || defaultJoinExpanded));
  const [createOpen, setCreateOpen] = useState(false);
  const [joinCode, setJoinCode] = useState(pendingInviteCode ?? '');
  const [displayName, setDisplayName] = useState(preferredName);
  const [copiedType, setCopiedType] = useState<'link' | 'code' | null>(null);

  useEffect(() => {
    if (pendingInviteCode) {
      setJoinCode(pendingInviteCode);
      setJoinOpen(true);
    } else if (defaultJoinExpanded) {
      setJoinOpen(true);
    }
  }, [pendingInviteCode, defaultJoinExpanded]);

  useEffect(() => {
    if (preferredName && !displayName) {
      setDisplayName(preferredName);
    }
  }, [preferredName, displayName]);

  const handleCopy = async (kind: 'link' | 'code') => {
    if (!room) return;
    const text =
      kind === 'link'
        ? `${window.location.origin}/?room=${room.code}`
        : room.code;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 2200);
    } catch {
      const input = document.createElement('input');
      input.value = text;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 2200);
    }
  };

  if (room) {
    const onlineCount = room.members.filter((m) => m.online).length;
    return (
      <div
        data-testid="active-team-survey-panel"
        className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
      >
        {/* Room Code & Share Actions */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="text-[11px] font-bold text-slate-800">
                複数人調査ルーム
              </span>
              <span className="text-[10px] font-semibold text-emerald-700 tabular-nums">
                {onlineCount}/{room.members.length}名参加中
              </span>
            </div>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="text-[11px] text-slate-500">招待コード</span>
              <code
                data-testid="team-room-code"
                className="px-2 py-0.5 bg-white border border-slate-300 rounded-md text-xs font-bold tracking-widest text-slate-900 font-mono"
              >
                {room.code}
              </code>
              <button
                type="button"
                onClick={() => void handleCopy('code')}
                aria-label="招待コードをコピー"
                className="p-1 text-slate-500 hover:text-slate-900 rounded"
              >
                {copiedType === 'code' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onLeaveRoom}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 rounded-lg whitespace-nowrap shrink-0 transition-colors"
          >
            <LogOut className="w-3 h-3" />
            退出
          </button>
        </div>

        {/* Invite QR & URL Share Row */}
        <div className="grid grid-cols-2 gap-1.5">
          {onOpenQrModal && (
            <button
              type="button"
              data-testid="open-team-qr-btn"
              onClick={onOpenQrModal}
              className="inline-flex items-center justify-center gap-1.5 py-2 min-h-[38px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5 shrink-0" />
              招待QRを表示
            </button>
          )}
          <button
            type="button"
            data-testid="copy-invite-link-btn"
            onClick={() => void handleCopy('link')}
            className={`${
              onOpenQrModal ? '' : 'col-span-2'
            } inline-flex items-center justify-center gap-1.5 py-2 min-h-[38px] text-xs font-semibold text-teal-900 bg-white border border-teal-300 hover:bg-teal-50 rounded-lg transition-colors whitespace-nowrap`}
          >
            {copiedType === 'link' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                コピー済
              </>
            ) : (
              <>
                <Link2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                リンクをコピー
              </>
            )}
          </button>
        </div>

        {/* Route Division Controls */}
        <div className="space-y-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="team-auto-split-btn"
              onClick={() => void onAutoSplit()}
              aria-pressed={room.divisionMode === 'auto_split'}
              className={`inline-flex items-center justify-center gap-1.5 py-2 min-h-[36px] text-[11px] font-bold rounded-lg border transition-colors ${
                room.divisionMode === 'auto_split'
                  ? 'border-teal-700 bg-teal-700 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-teal-50 hover:border-teal-300'
              }`}
            >
              <Shuffle className="w-3.5 h-3.5 shrink-0" />
              人数でエリア分担
            </button>
            <button
              type="button"
              data-testid="team-free-claim-btn"
              onClick={() => void onSetFreeClaim()}
              aria-pressed={room.divisionMode === 'free_claim'}
              className={`inline-flex items-center justify-center gap-1.5 py-2 min-h-[36px] text-[11px] font-semibold rounded-lg border transition-colors ${
                room.divisionMode === 'free_claim'
                  ? 'border-slate-800 bg-slate-800 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              各自で自由塗り
            </button>
          </div>
          <p className="text-[10px] text-slate-500 leading-relaxed">
            {room.divisionMode === 'auto_split'
              ? '未塗りの道路をメンバー人数でエリア分けしています。歩いたりタップすると各自の色で塗られます。'
              : '歩いた道やタップした道が自分のペイント色でリアルタイムに塗られ、全員の地図に同期されます。'}
          </p>
        </div>

        {/* Member Roster with Live Progress Bars */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-600">
            <span className="font-semibold text-slate-700">参加メンバー</span>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyMySegments}
                onChange={(e) => onChangeOnlyMySegments(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              自分の担当のみ表示
            </label>
          </div>
          <ul
            data-testid="team-member-list"
            className="divide-y divide-slate-100 bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            {memberStats.map((m) => {
              const isSelf = m.memberId === currentMemberId;
              const denom = Math.max(1, m.assignedTotal || m.completedSegments);
              const pct = Math.min(100, Math.round((m.completedSegments / denom) * 100));
              return (
                <li
                  key={m.memberId}
                  className="px-2.5 py-2 space-y-1 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-white"
                        style={{ backgroundColor: m.color }}
                      />
                      <span className="font-semibold text-slate-900 truncate">
                        {m.displayName}
                        {isSelf && (
                          <span className="ml-1 text-[10px] font-medium text-teal-700">
                            (あなた)
                          </span>
                        )}
                      </span>
                      <span
                        className={`text-[10px] shrink-0 ${
                          m.online ? 'text-emerald-600' : 'text-slate-400'
                        }`}
                      >
                        {m.online ? '接続中' : '待機'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                      踏破 {m.completedSegments}
                      {m.assignedRemaining > 0 ? ` · 残${m.assignedRemaining}` : ''}
                      {m.reportCount > 0 ? ` · 発見${m.reportCount}` : ''}
                    </div>
                  </div>
                  {(m.assignedTotal > 0 || m.completedSegments > 0) && (
                    <div className="h-1 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${pct}%`, backgroundColor: m.color }}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {error && (
          <p role="alert" className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
      {hasSoloPlan ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Users className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              複数人で分担調査する
            </div>
            {!createOpen && !joinOpen && (
              <button
                type="button"
                data-testid="open-create-team-room-btn"
                onClick={() => {
                  setCreateOpen(true);
                  setJoinOpen(false);
                }}
                className="px-2.5 py-1.5 text-[11px] font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap transition-colors"
              >
                招待コード発行
              </button>
            )}
          </div>
          {!createOpen && !joinOpen && (
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500">
                仲間と色分けして地図を塗りつぶし、踏破状況とゴミ発見をリアルタイム同期します。
              </p>
              <button
                type="button"
                onClick={() => {
                  setJoinOpen(true);
                  setCreateOpen(false);
                }}
                className="text-[11px] font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap shrink-0"
              >
                参加する
              </button>
            </div>
          )}

          {createOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onCreateRoom(displayName);
              }}
              className="space-y-2 pt-1"
            >
              <div>
                <label
                  htmlFor="create-team-display-name"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  あなたの表示名（仲間から見える名前）
                </label>
                <input
                  id="create-team-display-name"
                  data-testid="create-room-name-input"
                  type="text"
                  maxLength={32}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="例：田中"
                  className="w-full px-2.5 py-2 min-h-[36px] text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="submit"
                  data-testid="create-team-room-submit-btn"
                  disabled={busy}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 min-h-[38px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Users className="w-3.5 h-3.5" />}
                  複数人ルームを作成
                </button>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-3 py-2 min-h-[38px] text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                >
                  閉じる
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <UserPlus className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            仲間の調査ルームに参加
          </div>
          {!joinOpen && (
            <button
              type="button"
              data-testid="open-join-team-room-btn"
              onClick={() => setJoinOpen(true)}
              className="px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 rounded-lg whitespace-nowrap"
            >
              招待コードを入力
            </button>
          )}
        </div>
      )}

      {joinOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onJoinRoom(joinCode, displayName);
          }}
          className="space-y-2 pt-1"
        >
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="join-team-code"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                招待コード（6文字）
              </label>
              <input
                id="join-team-code"
                data-testid="join-room-code-input"
                type="text"
                maxLength={8}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="例：MT4K9P"
                className="w-full px-2.5 py-2 min-h-[36px] text-xs font-mono tracking-wider uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label
                htmlFor="join-team-name"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                あなたの表示名
              </label>
              <input
                id="join-team-name"
                data-testid="join-room-name-input"
                type="text"
                maxLength={32}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例：佐藤"
                className="w-full px-2.5 py-2 min-h-[36px] text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="submit"
              data-testid="join-room-submit-btn"
              disabled={busy || joinCode.trim().length < 6}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 min-h-[38px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
              このルームに参加する
            </button>
            <button
              type="button"
              onClick={() => setJoinOpen(false)}
              className="px-3 py-2 min-h-[38px] text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
            >
              閉じる
            </button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
          {error}
        </p>
      )}
    </div>
  );
}
