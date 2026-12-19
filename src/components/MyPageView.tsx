import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  Cloud,
  Download,
  Edit3,
  EyeOff,
  HardDrive,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  Plus,
  PlusCircle,
  Search,
  Shield,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  CATEGORY_META,
  ENVIRONMENT_META,
  MICRO_SPOT_META,
  QUANTITY_META,
  STATUS_LABELS,
  SURVEY_METHOD_LABELS,
  type LitterReport,
  type ReportStatus,
  type SurveyArea,
  type SurveyMethod,
  type SurveySession,
  type UserProfile,
} from '../types/litter';
import { isLocalPhotoRef } from '../utils/localPhotoStore';
import { computeCommunityRanking } from '../utils/ranking';
import type { WalkedTrack } from '../utils/walkedTracks';
import { PWAInstallCard } from './PWAInstallCard';
import { ReportImage } from './ReportImage';

interface MyPageViewProps {
  userProfile: UserProfile | null;
  isSignedIn: boolean;
  isAdmin: boolean;
  previewAdminMode: boolean;
  onTogglePreviewAdminMode: () => void;
  onSignIn: () => Promise<void>;
  signingIn?: boolean;
  authError?: string | null;
  onClearAuthError?: () => void;
  onSignOut: () => Promise<void>;
  onUpdateDisplayName: (name: string) => Promise<void>;
  onUpdatePreferAnonymousRanking?: (preferAnonymous: boolean) => Promise<void>;
  onOpenRanking?: () => void;
  reports: LitterReport[];
  walkedTracks?: WalkedTrack[];
  areas: SurveyArea[];
  sessions: SurveySession[];
  onSelectReport: (report: LitterReport) => void;
  onEditReport: (report: LitterReport) => void;
  onNavigateRegister?: () => void;
  onUpdateReportStatus: (reportId: string, status: ReportStatus) => Promise<void> | void;
  onDeleteReport: (reportId: string) => Promise<void> | void;
  onAddSurveySession: (input: {
    areaId: string;
    durationMinutes: number;
    surveyMethod: SurveyMethod;
    notes: string;
  }) => Promise<void>;
  onAddSurveyArea: (input: {
    name: string;
    description: string;
    centerLat: number;
    centerLng: number;
    radiusMeters: number;
  }) => Promise<void>;
  onExportCsv: () => void;
}

export function MyPageView({
  userProfile,
  isSignedIn,
  isAdmin,
  previewAdminMode,
  onTogglePreviewAdminMode,
  onSignIn,
  signingIn = false,
  authError = null,
  onClearAuthError,
  onSignOut,
  onUpdateDisplayName,
  onUpdatePreferAnonymousRanking,
  onOpenRanking,
  reports,
  walkedTracks = [],
  areas,
  sessions,
  onSelectReport,
  onEditReport,
  onNavigateRegister,
  onUpdateReportStatus,
  onDeleteReport,
  onAddSurveySession,
  onAddSurveyArea,
  onExportCsv,
}: MyPageViewProps) {
  const [nameInput, setNameInput] = useState(userProfile?.displayName ?? '');
  const [savingName, setSavingName] = useState(false);
  const [savingAnonPref, setSavingAnonPref] = useState(false);

  // Survey session form
  const [sessionAreaId, setSessionAreaId] = useState(areas[0]?.id ?? 'area-1');
  const [sessionMinutes, setSessionMinutes] = useState(30);
  const [sessionMethod, setSessionMethod] = useState<SurveyMethod>('walking');
  const [sessionNotes, setSessionNotes] = useState('');

  // Admin new area form & table filter/delete state
  const [newAreaName, setNewAreaName] = useState('');
  const [newAreaDesc, setNewAreaDesc] = useState('');
  const [adminStatusFilter, setAdminStatusFilter] = useState<'all' | ReportStatus>('all');
  const [adminQuery, setAdminQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (userProfile?.displayName) {
      setNameInput(userProfile.displayName);
    }
  }, [userProfile?.displayName]);

  useEffect(() => {
    if (areas.length > 0 && !areas.some((a) => a.id === sessionAreaId)) {
      setSessionAreaId(areas[0].id);
    }
  }, [areas, sessionAreaId]);

  const myUserId = userProfile?.uid ?? 'local-participant';
  const myRanking = useMemo(
    () =>
      computeCommunityRanking({
        reports,
        walkedTracks,
        period: 'month',
        metric: 'overall',
        currentUserId: myUserId,
        currentUserProfile: userProfile,
      }),
    [reports, walkedTracks, myUserId, userProfile],
  );
  const unlockedBadgeCount = myRanking.allTimeCurrentUserBadges.filter((b) => b.unlocked).length;

  const myReports = useMemo(
    () =>
      reports
        .filter((r) => r.userId === myUserId)
        .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt)),
    [reports, myUserId],
  );

  const photoStorageStats = useMemo(() => {
    let localIndexedDbCount = 0;
    let cloudStorageCount = 0;
    let dedupeProtectedCount = 0;
    for (const r of reports) {
      if (r.photoHash) dedupeProtectedCount += 1;
      if (!r.imageUrl) continue;
      if (isLocalPhotoRef(r.imageUrl) || r.imageUrl.startsWith('data:')) {
        localIndexedDbCount += 1;
      } else if (r.imageUrl.startsWith('http://') || r.imageUrl.startsWith('https://')) {
        cloudStorageCount += 1;
      }
    }
    return {
      localIndexedDbCount,
      cloudStorageCount,
      totalWithPhoto: localIndexedDbCount + cloudStorageCount,
      dedupeProtectedCount,
    };
  }, [reports]);

  const filteredAdminReports = useMemo(() => {
    const q = adminQuery.trim().toLowerCase();
    return [...reports]
      .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))
      .filter((r) => {
        if (adminStatusFilter !== 'all' && r.status !== adminStatusFilter) return false;
        if (!q) return true;
        const haystack = [
          CATEGORY_META[r.category].label,
          r.subCategory ?? '',
          r.spotType ? MICRO_SPOT_META[r.spotType].label : '',
          ENVIRONMENT_META[r.environment].label,
          r.comment ?? '',
          r.anonymousReporterId,
          r.observedAt.slice(0, 10),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
  }, [reports, adminStatusFilter, adminQuery]);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    setSavingName(true);
    try {
      await onUpdateDisplayName(nameInput.trim());
    } finally {
      setSavingName(false);
    }
  };

  const handleLogSession = async (e: React.FormEvent) => {
    e.preventDefault();
    await onAddSurveySession({
      areaId: sessionAreaId,
      durationMinutes: Math.max(5, sessionMinutes),
      surveyMethod: sessionMethod,
      notes: sessionNotes.trim(),
    });
    setSessionNotes('');
  };

  const handleCreateArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAreaName.trim()) return;
    await onAddSurveyArea({
      name: newAreaName.trim(),
      description: newAreaDesc.trim() || '地域調査対象エリア',
      centerLat: areas[0]?.centerLat ?? 35.6895,
      centerLng: areas[0]?.centerLng ?? 139.6917,
      radiusMeters: 800,
    });
    setNewAreaName('');
    setNewAreaDesc('');
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Account Profile Card */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">マイページ・調査管理</h1>
            <p className="text-xs text-slate-600 mt-1">
              {isSignedIn && userProfile
                ? `${userProfile.displayName} · 匿名調査ID: ${userProfile.anonymousId} · 権限: ${
                    userProfile.role === 'admin' ? '管理者' : '一般調査参加者'
                  }`
                : 'ゲスト調査モード（Googleアカウントでログインすると複数端末でクラウド同期できます）'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isSignedIn ? (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl whitespace-nowrap"
              >
                <LogOut className="w-4 h-4" />
                ログアウト
              </button>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="mypage-google-signin-btn"
                  disabled={signingIn}
                  onClick={() => void onSignIn()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-xl whitespace-nowrap"
                >
                  {signingIn ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <LogIn className="w-4 h-4" />
                  )}
                  {signingIn ? 'ログイン中...' : 'Googleでログイン'}
                </button>
                <button
                  type="button"
                  onClick={onTogglePreviewAdminMode}
                  aria-pressed={previewAdminMode}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-semibold rounded-xl border whitespace-nowrap ${
                    previewAdminMode
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  管理者プレビュー：{previewAdminMode ? 'ON' : 'OFF'}
                </button>
              </>
            )}
          </div>
        </div>

        {authError && !isSignedIn && (
          <div
            role="alert"
            data-testid="mypage-auth-error"
            className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start justify-between gap-2"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{authError}</p>
            </div>
            {onClearAuthError && (
              <button
                type="button"
                onClick={onClearAuthError}
                aria-label="エラーを閉じる"
                className="p-1 rounded-lg hover:bg-rose-100 text-rose-500 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {isSignedIn && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <form onSubmit={handleSaveName} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                maxLength={40}
                placeholder="表示名（ニックネーム）"
                className="px-3 py-2 min-h-[42px] text-base sm:text-xs border border-slate-300 rounded-xl bg-white min-w-[200px]"
              />
              <button
                type="submit"
                disabled={savingName}
                className="px-3.5 py-2 min-h-[42px] text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-xl whitespace-nowrap"
              >
                表示名を更新
              </button>
            </form>

            {onUpdatePreferAnonymousRanking && userProfile && (
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer min-h-[44px]">
                <div className="flex items-start gap-2 min-w-0">
                  <EyeOff className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-xs">
                    <div className="font-semibold text-slate-900">
                      ランキングや今後の投稿で匿名ID（{userProfile.anonymousId}）を優先表示する
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      ONにすると新規記録とランキングの自分の名前が匿名IDで表示されます。
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(userProfile.preferAnonymousRanking)}
                  disabled={savingAnonPref}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    setSavingAnonPref(true);
                    try {
                      await onUpdatePreferAnonymousRanking(next);
                    } finally {
                      setSavingAnonPref(false);
                    }
                  }}
                  className="w-5 h-5 accent-teal-700 rounded shrink-0"
                />
              </label>
            )}
          </div>
        )}
      </section>

      {/* Personal Ranking & Badges Summary */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900">あなたの今月ランキング・実績バッジ</h2>
          </div>
          <div className="text-xs text-slate-600 tabular-nums">
            {myRanking.currentUserEntry ? (
              <>
                今月 <strong className="text-slate-900">{myRanking.currentUserEntry.rank}位</strong>
                （{myRanking.currentUserEntry.score.toLocaleString()} pt） ·{' '}
                {myRanking.nextRankGap.summaryText}
              </>
            ) : (
              '今月の記録はまだありません。ゴミ記録または通った道の共有でランクインできます。'
            )}
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs text-teal-800 font-medium tabular-nums pt-0.5">
            <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              実績バッジ {unlockedBadgeCount} / {myRanking.allTimeCurrentUserBadges.length} 獲得
            </span>
            {myRanking.nextClosestBadge && (
              <span className="text-slate-500 font-normal">
                · 次：{myRanking.nextClosestBadge.title}（{myRanking.nextClosestBadge.progressText}）
              </span>
            )}
          </div>
        </div>
        {onOpenRanking && (
          <button
            type="button"
            onClick={onOpenRanking}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            ランキングを開く
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </button>
        )}
      </section>

      {/* Photo Storage Architecture & PWA App Install */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section
          data-testid="photo-storage-info-card"
          className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3"
        >
          <div className="flex items-center gap-2">
            {isSignedIn ? (
              <Cloud className="w-4 h-4 text-teal-700 shrink-0" />
            ) : (
              <HardDrive className="w-4 h-4 text-teal-700 shrink-0" />
            )}
            <h2 className="text-sm font-bold text-slate-900">写真の保存方式・重複防止</h2>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {isSignedIn
              ? '現在ログイン中のため、写真は長辺1200px JPEGへ圧縮（位置EXIF除去済）のうえ、端末内キャッシュ（IndexedDB）とクラウド（Firebase Storage）の両方に安全に保存されます。'
              : '現在はゲストモードのため、写真は長辺1200px JPEGへ圧縮（位置EXIF除去済）して端末内ブラウザ（IndexedDB）に保存されています。Googleログインするとクラウド（Firebase Storage）へ同期されます。'}
          </p>

          <dl className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div className="p-2 bg-slate-50 border border-slate-200/80 rounded-xl">
              <dt className="text-[10px] font-semibold text-slate-500">端末内保存</dt>
              <dd className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                {photoStorageStats.localIndexedDbCount}枚
              </dd>
            </div>
            <div className="p-2 bg-slate-50 border border-slate-200/80 rounded-xl">
              <dt className="text-[10px] font-semibold text-slate-500">クラウド保存</dt>
              <dd className="text-sm font-bold text-teal-800 tabular-nums mt-0.5">
                {photoStorageStats.cloudStorageCount}枚
              </dd>
            </div>
            <div className="p-2 bg-slate-50 border border-slate-200/80 rounded-xl">
              <dt className="text-[10px] font-semibold text-slate-500">重複検出登録</dt>
              <dd className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                {photoStorageStats.dedupeProtectedCount}件
              </dd>
            </div>
          </dl>
        </section>

        <PWAInstallCard />
      </div>

      {/* Own Survey History */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">
            自分の投稿履歴（<span className="tabular-nums">{myReports.length}</span>件）
          </h2>
          {myReports.length > 0 && onNavigateRegister && (
            <button
              type="button"
              onClick={onNavigateRegister}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg whitespace-nowrap"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              新規登録
            </button>
          )}
        </div>

        {myReports.length === 0 ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4 px-4 rounded-xl bg-slate-50 border border-slate-100">
            <p className="text-xs text-slate-600">
              まだこのアカウントでの投稿がありません。現地で見つけたゴミを「登録」画面から記録しましょう。
            </p>
            {onNavigateRegister && (
              <button
                type="button"
                onClick={onNavigateRegister}
                className="self-start sm:self-auto inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap shrink-0"
              >
                <PlusCircle className="w-4 h-4" />
                最初のゴミを登録する
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {myReports.map((r) => (
              <div
                key={r.id}
                className="py-3 flex items-center justify-between gap-3 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onSelectReport(r)}
                  className="text-left min-w-0 flex-1 flex items-center gap-3"
                >
                  <ReportImage
                    src={r.imageUrl}
                    alt={`${CATEGORY_META[r.category].label}の写真`}
                    compactFallback
                    className="w-12 h-12 rounded-lg object-cover shrink-0 border border-slate-200/80"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900 truncate">
                      {CATEGORY_META[r.category].label}
                      {r.subCategory ? `（${r.subCategory}）` : ''}
                    </div>
                    <div className="text-slate-500 mt-0.5 tabular-nums truncate">
                      {r.spotType ? `${MICRO_SPOT_META[r.spotType].label} · ` : ''}
                      {ENVIRONMENT_META[r.environment].label} · {QUANTITY_META[r.quantityLevel].label} ·{' '}
                      {r.observedAt.slice(0, 10)} · {STATUS_LABELS[r.status]}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onEditReport(r)}
                  className="inline-flex items-center gap-1 px-3 min-h-[38px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  編集
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Survey Effort Session Logger */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-700" />
            <h2 className="text-base font-bold text-slate-900">調査活動の時間を記録</h2>
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            記録済み：{sessions.length}件（合計{' '}
            {sessions.reduce((s, item) => s + item.durationMinutes, 0)}分）
          </div>
        </div>

        <form onSubmit={handleLogSession} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <label className="block space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600">調査エリア</span>
            <select
              value={sessionAreaId}
              onChange={(e) => setSessionAreaId(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] text-xs border border-slate-300 rounded-xl bg-white"
            >
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600">調査方法</span>
            <select
              value={sessionMethod}
              onChange={(e) => setSessionMethod(e.target.value as SurveyMethod)}
              className="w-full px-3 py-2 min-h-[40px] text-xs border border-slate-300 rounded-xl bg-white"
            >
              {Object.entries(SURVEY_METHOD_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600">活動時間（分）</span>
            <div className="relative">
              <input
                type="number"
                min={5}
                max={600}
                value={sessionMinutes}
                onChange={(e) => setSessionMinutes(Number(e.target.value))}
                className="w-full pl-3 pr-9 py-2 min-h-[40px] text-xs border border-slate-300 rounded-xl bg-white tabular-nums"
                placeholder="30"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">
                分
              </span>
            </div>
          </label>
          <button
            type="submit"
            className="px-4 py-2 min-h-[40px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap"
          >
            活動時間を追加
          </button>
          <label className="block sm:col-span-4 space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600">調査メモ（任意）</span>
            <input
              type="text"
              value={sessionNotes}
              onChange={(e) => setSessionNotes(e.target.value)}
              placeholder="天候・歩いたルート・清掃活動のメモなど"
              className="w-full px-3 py-2 min-h-[40px] text-xs border border-slate-300 rounded-xl bg-white"
            />
          </label>
        </form>
      </section>

      {/* Admin Management Console */}
      {isAdmin && (
        <section className="bg-white border border-slate-300 rounded-2xl p-5 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">管理者データ管理パネル</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                全調査記録の検索・確認・ステータス更新・削除、および調査エリアの追加を行えます。
              </p>
            </div>
            <button
              type="button"
              onClick={onExportCsv}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              全データCSV出力
            </button>
          </div>

          {/* Add Survey Area */}
          <form onSubmit={handleCreateArea} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={newAreaName}
              onChange={(e) => setNewAreaName(e.target.value)}
              placeholder="新しい調査エリア名"
              className="px-3 py-2 min-h-[40px] text-xs border border-slate-300 rounded-xl"
            />
            <input
              type="text"
              value={newAreaDesc}
              onChange={(e) => setNewAreaDesc(e.target.value)}
              placeholder="エリアの説明（任意）"
              className="px-3 py-2 min-h-[40px] text-xs border border-slate-300 rounded-xl"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-4 py-2 min-h-[40px] text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              エリアを追加
            </button>
          </form>

          {/* Admin Search & Status Filter */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={adminQuery}
                  onChange={(e) => setAdminQuery(e.target.value)}
                  placeholder="種類・場所・メモで検索"
                  className="w-full sm:w-56 pl-8 pr-3 py-2 min-h-[38px] text-xs border border-slate-300 rounded-xl bg-white"
                />
              </div>
              <select
                aria-label="ステータスで絞り込み"
                value={adminStatusFilter}
                onChange={(e) => setAdminStatusFilter(e.target.value as 'all' | ReportStatus)}
                className="px-3 py-2 min-h-[38px] text-xs border border-slate-300 rounded-xl bg-white"
              >
                <option value="all">すべての状態</option>
                <option value="published">{STATUS_LABELS.published}</option>
                <option value="verified">{STATUS_LABELS.verified}</option>
                <option value="flagged">{STATUS_LABELS.flagged}</option>
              </select>
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              表示中：{filteredAdminReports.length} / {reports.length} 件
            </div>
          </div>

          {/* All Reports Table */}
          <div className="overflow-x-auto max-h-[460px] overflow-y-auto border border-slate-100 rounded-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-50 z-10">
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 pl-3 pr-3 font-semibold whitespace-nowrap">日時</th>
                  <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">種類</th>
                  <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">落ちていた場所</th>
                  <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">回収規模</th>
                  <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">状態</th>
                  <th className="py-2.5 pr-3 text-right font-semibold whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAdminReports.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      条件に一致する記録がありません。
                    </td>
                  </tr>
                ) : (
                  filteredAdminReports.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pl-3 pr-3 tabular-nums whitespace-nowrap text-slate-600">
                        {r.observedAt.slice(0, 10)}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                        {CATEGORY_META[r.category].label}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700 whitespace-nowrap">
                        {r.spotType ? MICRO_SPOT_META[r.spotType].label : '—'}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap text-slate-700">
                        {QUANTITY_META[r.quantityLevel].label}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-slate-600">
                        {STATUS_LABELS[r.status]}
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                        {confirmDeleteId === r.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                void onDeleteReport(r.id);
                              }}
                              className="px-2.5 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                            >
                              確定
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onSelectReport(r)}
                              aria-label="詳細を見る"
                              className="p-1.5 text-slate-500 hover:text-teal-700"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                            </button>
                            {r.status !== 'verified' && (
                              <button
                                type="button"
                                onClick={() => onUpdateReportStatus(r.id, 'verified')}
                                aria-label="確認済にする"
                                className="p-1.5 text-slate-500 hover:text-teal-700"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(r.id)}
                              aria-label="削除する"
                              className="p-1.5 text-slate-500 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
