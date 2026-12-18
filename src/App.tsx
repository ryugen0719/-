import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ArrowLeft,
  BarChart3,
  LayoutGrid,
  PlusCircle,
  Route,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  createCloudReport,
  createCloudSurveyArea,
  createCloudSurveySession,
  deleteCloudReport,
  ensureUserProfile,
  fetchSurveyAreas,
  fetchSurveySessions,
  logOutUser,
  signInWithGoogle,
  subscribeReports,
  updateCloudReport,
  updateUserDisplayName,
  uploadReportPhoto,
} from './lib/firebase';
import {
  SEED_REPORTS,
  SEED_SURVEY_AREAS,
  SEED_SURVEY_SESSIONS,
} from './data/seedData';
import type {
  LitterReport,
  MicroSpotType,
  NavTab,
  ReportStatus,
  SurveyArea,
  SurveyMethod,
  SurveySession,
  UserProfile,
} from './types/litter';
import { buildAnonymizedCsv } from './utils/litterAnalytics';
import { deleteLocalPhoto, saveLocalPhoto } from './utils/localPhotoStore';
import { mergeTeamReports } from './utils/teamSurvey';
import { useTeamSurveyRoom } from './hooks/useTeamSurveyRoom';
import { HomeView } from './components/HomeView';
import { LitterMapView } from './components/LitterMapView';
import { RegisterReportView } from './components/RegisterReportView';
import type { BatchRegisterSubmitItem } from './components/BulkPhotoRegister';
import { AnalyticsView } from './components/AnalyticsView';
import { MyPageView } from './components/MyPageView';
import { ReportDetailModal } from './components/ReportDetailModal';

const LOCAL_REPORTS_KEY = 'littermap_local_reports_v4';
const LOCAL_AREAS_KEY = 'littermap_local_areas_v1';
const LOCAL_SESSIONS_KEY = 'littermap_local_sessions_v4';
const LEGACY_REPORT_KEYS = [
  'littermap_local_reports_v3',
  'littermap_local_reports_v2',
  'littermap_local_reports_v1',
];
const LEGACY_SESSION_KEYS = [
  'littermap_local_sessions_v3',
  'littermap_local_sessions_v2',
  'littermap_local_sessions_v1',
];

function isSeedDummyItem(item: { id: string }): boolean {
  return item.id.startsWith('seed-');
}

function loadLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function loadUserRecordsPurgingDummy<T extends { id: string }>(
  currentKey: string,
  legacyKeys: string[],
  fallback: T[],
): T[] {
  try {
    const currentRaw = window.localStorage.getItem(currentKey);
    if (currentRaw) {
      const parsed = JSON.parse(currentRaw) as T[];
      return Array.isArray(parsed) ? parsed.filter((item) => !isSeedDummyItem(item)) : fallback;
    }
    for (const legacyKey of legacyKeys) {
      const legacyRaw = window.localStorage.getItem(legacyKey);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as T[];
        if (Array.isArray(parsed)) {
          return parsed.filter((item) => !isSeedDummyItem(item));
        }
      }
    }
  } catch {
    // Fall back to clean empty state
  }
  return fallback;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Route }[] = [
  { id: 'map', label: '調査', icon: Route },
  { id: 'register', label: '登録', icon: PlusCircle },
  { id: 'analytics', label: '分析', icon: BarChart3 },
  { id: 'home', label: '概要', icon: LayoutGrid },
  { id: 'mypage', label: 'マイページ', icon: UserIcon },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('map');
  const [returnTabAfterEdit, setReturnTabAfterEdit] = useState<NavTab>('map');
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [previewAdminMode, setPreviewAdminMode] = useState(false);

  const [localReports, setLocalReports] = useState<LitterReport[]>(() =>
    loadUserRecordsPurgingDummy(LOCAL_REPORTS_KEY, LEGACY_REPORT_KEYS, SEED_REPORTS),
  );
  const [cloudReports, setCloudReports] = useState<LitterReport[]>([]);

  const [areas, setAreas] = useState<SurveyArea[]>(() =>
    loadLocalJson(LOCAL_AREAS_KEY, SEED_SURVEY_AREAS),
  );
  const [sessions, setSessions] = useState<SurveySession[]>(() =>
    loadUserRecordsPurgingDummy(LOCAL_SESSIONS_KEY, LEGACY_SESSION_KEYS, SEED_SURVEY_SESSIONS),
  );

  const [selectedReport, setSelectedReport] = useState<LitterReport | null>(null);
  const [editingReport, setEditingReport] = useState<LitterReport | null>(null);
  const [registerInitialLoc, setRegisterInitialLoc] = useState<{ lat: number; lng: number } | null>(
    null,
  );
  const [mapFocusTarget, setMapFocusTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
  } | null>(null);
  const [mapInitialSpotFilter, setMapInitialSpotFilter] = useState<MicroSpotType | null>(null);
  const [openNavigatorSignal, setOpenNavigatorSignal] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const isSignedIn = Boolean(firebaseUser && userProfile);
  const isAdmin = isSignedIn ? userProfile?.role === 'admin' : previewAdminMode;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  const team = useTeamSurveyRoom({
    signedInUserId: firebaseUser?.uid,
    signedInDisplayName: userProfile?.displayName,
    onRoomJoined: () => {
      setActiveTab('map');
    },
    onToast: showToast,
  });

  // Automatically jump to Map + Navigator when landing on an invite link (?room=CODE)
  useEffect(() => {
    if (team.pendingInviteCode) {
      setActiveTab('map');
      setOpenNavigatorSignal((n) => n + 1);
    }
  }, [team.pendingInviteCode]);

  // Reset scroll position when switching primary navigation views
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeTab]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Clean up legacy localStorage keys that previously held dummy data
  useEffect(() => {
    try {
      for (const key of [...LEGACY_REPORT_KEYS, ...LEGACY_SESSION_KEYS]) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Persist local preview state
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(localReports));
    } catch {
      // Ignore storage quota errors
    }
  }, [localReports]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_AREAS_KEY, JSON.stringify(areas));
    } catch {
      // Ignore storage quota errors
    }
  }, [areas]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_SESSIONS_KEY, JSON.stringify(sessions));
    } catch {
      // Ignore storage quota errors
    }
  }, [sessions]);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          const profile = await ensureUserProfile(user);
          setUserProfile(profile);
        } catch (err) {
          console.error('Failed to sync user profile:', err);
          setUserProfile({
            uid: user.uid,
            displayName: user.displayName || '調査参加者',
            anonymousId: 'SURV-USER',
            role: 'participant',
            email: user.email ?? undefined,
            createdAt: new Date().toISOString(),
          });
        }
      } else {
        setUserProfile(null);
        setCloudReports([]);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Live Firestore subscriptions when signed in
  useEffect(() => {
    if (!authReady || !firebaseUser || !userProfile) return;
    const isCloudAdmin = userProfile.role === 'admin';

    const unsub = subscribeReports(
      isCloudAdmin,
      (items) => setCloudReports(items),
      () => {
        showToast('クラウドデータの同期中に権限エラーが発生しました。');
      },
    );

    fetchSurveyAreas()
      .then((cloudAreas) => {
        if (cloudAreas.length > 0) {
          setAreas((prev) => {
            const ids = new Set(cloudAreas.map((a) => a.id));
            return [...cloudAreas, ...prev.filter((a) => !ids.has(a.id))];
          });
        }
      })
      .catch(() => {
        // Keep seeded areas gracefully
      });

    fetchSurveySessions(firebaseUser.uid, isCloudAdmin)
      .then((cloudSessions) => {
        if (cloudSessions.length > 0) {
          setSessions((prev) => {
            const ids = new Set(cloudSessions.map((s) => s.id));
            return [...cloudSessions, ...prev.filter((s) => !ids.has(s.id))];
          });
        }
      })
      .catch(() => {
        // Keep seeded sessions gracefully
      });

    return unsub;
  }, [authReady, firebaseUser, userProfile, showToast]);

  // Merge cloud reports, local reports, and live team survey shared reports (deduplicated by id)
  const reports = useMemo(() => {
    const base = !isSignedIn
      ? localReports
      : (() => {
          const cloudIds = new Set(cloudReports.map((r) => r.id));
          return [...cloudReports, ...localReports.filter((r) => !cloudIds.has(r.id))];
        })();
    return team.room ? mergeTeamReports(base, team.room.sharedReports) : base;
  }, [isSignedIn, cloudReports, localReports, team.room]);

  const handleSubmitReport = async (
    data: {
      latitude: number;
      longitude: number;
      category: LitterReport['category'];
      subCategory?: string;
      count: number | null;
      quantityLevel: LitterReport['quantityLevel'];
      shotScale?: LitterReport['shotScale'];
      countType: LitterReport['countType'];
      condition: LitterReport['condition'];
      environment: LitterReport['environment'];
      spotType: NonNullable<LitterReport['spotType']>;
      areaId: string;
      comment: string;
      observedAt: string;
      hasTrashBin?: boolean;
      nearDrain?: boolean;
      hasShrubs?: boolean;
      hasFence?: boolean;
      footTraffic?: LitterReport['footTraffic'];
      cleanupState?: LitterReport['cleanupState'];
      existingImageUrl?: string;
      photoHash?: string;
      photoBlob?: Blob | null;
      photoPreviewUrl?: string | null;
    },
    editingId?: string,
    options?: { continueAfterSubmit?: boolean; silentToast?: boolean },
  ): Promise<LitterReport | undefined> => {
    const nowIso = new Date().toISOString();
    const reportId = editingId ?? `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    let resolvedImageUrl = data.existingImageUrl;
    if (data.photoBlob) {
      const localPhotoRef = await saveLocalPhoto(reportId, data.photoBlob);
      if (isSignedIn) {
        try {
          resolvedImageUrl = await uploadReportPhoto(reportId, data.photoBlob);
        } catch {
          // Graceful fallback to persistent local-photo:// reference (<=60 chars, valid in Firestore rules)
          resolvedImageUrl = localPhotoRef;
        }
      } else {
        resolvedImageUrl = localPhotoRef;
      }
    }

    if (editingId) {
      const target = reports.find((r) => r.id === editingId);
      const nextRev = (target?.revisionCount ?? 0) + 1;
      const updates: Partial<LitterReport> = {
        latitude: data.latitude,
        longitude: data.longitude,
        category: data.category,
        subCategory: data.subCategory,
        count: data.count,
        quantityLevel: data.quantityLevel,
        shotScale: data.shotScale,
        countType: data.countType,
        condition: data.condition,
        environment: data.environment,
        spotType: data.spotType,
        areaId: data.areaId,
        comment: data.comment,
        imageUrl: resolvedImageUrl,
        photoHash: data.photoHash ?? target?.photoHash,
        observedAt: data.observedAt,
        updatedAt: nowIso,
        revisionCount: nextRev,
        hasTrashBin: data.hasTrashBin,
        nearDrain: data.nearDrain,
        hasShrubs: data.hasShrubs,
        hasFence: data.hasFence,
        footTraffic: data.footTraffic,
        cleanupState: data.cleanupState,
      };

      if (isSignedIn && target?.source === 'cloud') {
        await updateCloudReport(editingId, updates);
      } else {
        setLocalReports((prev) =>
          prev.map((r) => (r.id === editingId ? { ...r, ...updates } : r)),
        );
      }

      setEditingReport(null);
      setActiveTab('map');
      setMapFocusTarget({ lat: data.latitude, lng: data.longitude, zoom: 17 });
      showToast('調査記録を更新しました。');
      return target ? { ...target, ...updates } : undefined;
    }

    const newReport: LitterReport = {
      id: reportId,
      userId: userProfile?.uid ?? (team.room ? team.memberId : 'local-participant'),
      anonymousReporterId: userProfile?.anonymousId ?? 'SURV-LOCAL',
      reporterDisplayName:
        userProfile?.displayName ?? team.currentMember?.displayName ?? 'ゲスト調査員',
      latitude: data.latitude,
      longitude: data.longitude,
      category: data.category,
      subCategory: data.subCategory,
      count: data.count,
      quantityLevel: data.quantityLevel,
      shotScale: data.shotScale,
      countType: data.countType,
      condition: data.condition,
      environment: data.environment,
      spotType: data.spotType,
      areaId: data.areaId,
      comment: data.comment,
      imageUrl: resolvedImageUrl,
      photoHash: data.photoHash,
      observedAt: data.observedAt,
      createdAt: nowIso,
      updatedAt: nowIso,
      status: 'published',
      revisionCount: 0,
      hasTrashBin: data.hasTrashBin,
      nearDrain: data.nearDrain,
      hasShrubs: data.hasShrubs,
      hasFence: data.hasFence,
      footTraffic: data.footTraffic,
      cleanupState: data.cleanupState,
      source: isSignedIn ? 'cloud' : 'local',
    };

    if (isSignedIn) {
      await createCloudReport(newReport);
    } else {
      setLocalReports((prev) => [newReport, ...prev]);
    }

    if (team.room) {
      void team.broadcastReport(newReport);
    }

    if (options?.continueAfterSubmit) {
      if (!options.silentToast) {
        showToast('登録しました。続けて次のゴミを記録できます。');
      }
      return newReport;
    }

    setRegisterInitialLoc(null);
    setMapFocusTarget({ lat: data.latitude, lng: data.longitude, zoom: 17 });
    setActiveTab('map');
    showToast(
      isSignedIn
        ? '調査データを共有データベースへ登録しました。'
        : '調査データを登録し、マップと統計へ反映しました。',
    );
    return newReport;
  };

  const handleSubmitBatchReports = async (
    batchItems: BatchRegisterSubmitItem[],
    onProgress?: (saved: number, total: number) => void,
  ): Promise<LitterReport[]> => {
    const created: LitterReport[] = [];
    const baseTs = Date.now();
    const total = batchItems.length;

    for (let i = 0; i < total; i++) {
      const item = batchItems[i];
      const nowIso = new Date().toISOString();
      const reportId = `rep-${baseTs + i}-${Math.random().toString(36).slice(2, 7)}`;

      let resolvedImageUrl: string | undefined;
      if (item.photoBlob) {
        const localPhotoRef = await saveLocalPhoto(reportId, item.photoBlob);
        if (isSignedIn) {
          try {
            resolvedImageUrl = await uploadReportPhoto(reportId, item.photoBlob);
          } catch {
            resolvedImageUrl = localPhotoRef;
          }
        } else {
          resolvedImageUrl = localPhotoRef;
        }
      }

      const newReport: LitterReport = {
        id: reportId,
        userId: userProfile?.uid ?? (team.room ? team.memberId : 'local-participant'),
        anonymousReporterId: userProfile?.anonymousId ?? 'SURV-LOCAL',
        reporterDisplayName:
          userProfile?.displayName ?? team.currentMember?.displayName ?? 'ゲスト調査員',
        latitude: item.latitude,
        longitude: item.longitude,
        category: item.category,
        subCategory: item.subCategory,
        count: item.count,
        quantityLevel: item.quantityLevel,
        shotScale: item.shotScale,
        countType: item.countType,
        condition: item.condition,
        environment: item.environment,
        spotType: item.spotType,
        areaId: item.areaId,
        comment: item.comment,
        imageUrl: resolvedImageUrl,
        photoHash: item.photoHash,
        observedAt: item.observedAt,
        createdAt: nowIso,
        updatedAt: nowIso,
        status: 'published',
        revisionCount: 0,
        hasTrashBin: item.hasTrashBin,
        nearDrain: item.nearDrain,
        hasShrubs: item.hasShrubs,
        hasFence: item.hasFence,
        cleanupState: 'routine',
        source: isSignedIn ? 'cloud' : 'local',
      };

      if (isSignedIn) {
        await createCloudReport(newReport);
      }
      if (team.room) {
        void team.broadcastReport(newReport);
      }
      created.push(newReport);
      onProgress?.(i + 1, total);

      // Yield briefly every 3 saves so progress bar and touch input never freeze on 50-photo saves
      if ((i + 1) % 3 === 0) {
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }

    if (!isSignedIn && created.length > 0) {
      setLocalReports((prev) => [...created, ...prev]);
    }

    const withPhotoCount = created.filter((r) => Boolean(r.imageUrl)).length;
    showToast(
      withPhotoCount > 0
        ? `${created.length}件（うち写真付き${withPhotoCount}件）を登録しました。`
        : `${created.length}件を登録しました。`,
    );
    return created;
  };

  const handleUpdateReportStatus = async (reportId: string, status: ReportStatus) => {
    const target = reports.find((r) => r.id === reportId);
    if (!target) return;
    if (isSignedIn && target.source === 'cloud') {
      await updateCloudReport(reportId, { status });
    } else {
      setLocalReports((prev) =>
        prev.map((r) =>
          r.id === reportId ? { ...r, status, updatedAt: new Date().toISOString() } : r,
        ),
      );
    }
    setSelectedReport((prev) => (prev && prev.id === reportId ? { ...prev, status } : prev));
    showToast('投稿ステータスを更新しました。');
  };

  const handleDeleteReport = async (reportId: string) => {
    if (!isAdmin) return;
    const target = reports.find((r) => r.id === reportId);
    if (!target) return;
    if (isSignedIn && target.source === 'cloud') {
      await deleteCloudReport(reportId);
    } else {
      setLocalReports((prev) => prev.filter((r) => r.id !== reportId));
    }
    void deleteLocalPhoto(target.imageUrl);
    showToast('投稿を削除しました。');
  };

  const handleUndoReport = async (reportId: string) => {
    const target = reports.find((r) => r.id === reportId);
    if (!target) return;
    const myUid = userProfile?.uid ?? 'local-participant';
    const canUndo = isAdmin || (target.userId === myUid && target.status === 'published');
    if (!canUndo) return;

    if (isSignedIn && target.source === 'cloud') {
      await deleteCloudReport(reportId);
    } else {
      setLocalReports((prev) => prev.filter((r) => r.id !== reportId));
    }
    void deleteLocalPhoto(target.imageUrl);
    showToast('記録を取り消しました。');
  };

  const handleAttachPhotoToReport = async (
    reportId: string,
    photoBlob: Blob,
    _photoPreviewUrl: string,
  ) => {
    const target = reports.find((r) => r.id === reportId);
    if (!target) return;

    const localPhotoRef = await saveLocalPhoto(reportId, photoBlob);
    let resolvedUrl = localPhotoRef;
    if (isSignedIn) {
      try {
        resolvedUrl = await uploadReportPhoto(reportId, photoBlob);
      } catch {
        resolvedUrl = localPhotoRef;
      }
    }

    const nowIso = new Date().toISOString();
    const nextRev = (target.revisionCount ?? 0) + 1;
    if (isSignedIn && target.source === 'cloud') {
      await updateCloudReport(reportId, {
        imageUrl: resolvedUrl,
        updatedAt: nowIso,
        revisionCount: nextRev,
      });
    } else {
      setLocalReports((prev) =>
        prev.map((r) =>
          r.id === reportId
            ? { ...r, imageUrl: resolvedUrl, updatedAt: nowIso, revisionCount: nextRev }
            : r,
        ),
      );
    }
    showToast('記録に写真を追加しました。');
  };

  const handleAddSurveySession = async (input: {
    areaId: string;
    durationMinutes: number;
    surveyMethod: SurveyMethod;
    notes: string;
  }) => {
    const now = new Date();
    const start = new Date(now.getTime() - input.durationMinutes * 60 * 1000);
    const newSession: SurveySession = {
      id: `sess-${Date.now()}`,
      userId: userProfile?.uid ?? 'local-participant',
      anonymousReporterId: userProfile?.anonymousId ?? 'SURV-LOCAL',
      areaId: input.areaId,
      startedAt: start.toISOString(),
      endedAt: now.toISOString(),
      durationMinutes: input.durationMinutes,
      surveyMethod: input.surveyMethod,
      notes: input.notes || undefined,
      createdAt: now.toISOString(),
    };

    if (isSignedIn) {
      await createCloudSurveySession(newSession);
    }
    setSessions((prev) => [newSession, ...prev]);
    showToast(`調査活動（${input.durationMinutes}分）を記録しました。`);
  };

  const handleAddSurveyArea = async (input: {
    name: string;
    description: string;
    centerLat: number;
    centerLng: number;
    radiusMeters: number;
  }) => {
    const newArea: SurveyArea = {
      id: `area-${Date.now()}`,
      name: input.name,
      description: input.description,
      centerLat: input.centerLat,
      centerLng: input.centerLng,
      radiusMeters: input.radiusMeters,
      createdBy: userProfile?.uid ?? 'local-admin',
      createdAt: new Date().toISOString(),
    };

    if (isSignedIn && userProfile?.role === 'admin') {
      await createCloudSurveyArea(newArea);
    }
    setAreas((prev) => [...prev, newArea]);
    showToast(`調査エリア「${input.name}」を追加しました。`);
  };

  const handleExportCsv = (subset?: LitterReport[]) => {
    const target = subset ?? reports;
    if (target.length === 0) {
      showToast('出力できる調査データがまだありません。');
      return;
    }
    const csv = buildAnonymizedCsv(target, areas);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gomilog-survey-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(
      subset && subset.length !== reports.length
        ? `絞り込み結果（${target.length}件）の匿名化CSVを出力しました。`
        : '個人情報を含まない匿名化CSVを出力しました。',
    );
  };

  const handleFocusLocationOnMap = (lat: number, lng: number) => {
    setMapFocusTarget({ lat, lng, zoom: 17 });
    setActiveTab('map');
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Desktop 3-Zone Top Bar & Compact Mobile Header */}
      <header className="sticky top-0 z-40 h-12 md:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setEditingReport(null);
              setActiveTab('map');
            }}
            className="text-base md:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-teal-700 rounded-md"
          >
            ごみログ
          </button>

          {/* Zone 2: Desktop 5-item Navigation Links */}
          <nav
            aria-label="メインナビゲーション"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id !== 'register') setEditingReport(null);
                    setActiveTab(item.id);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`py-2 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                    active
                      ? 'border-teal-700 text-teal-800 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setEditingReport(null);
                setActiveTab('register');
              }}
              className={`${
                activeTab === 'register' ? 'hidden md:inline-flex' : 'inline-flex'
              } items-center justify-center px-3.5 md:px-4 py-1.5 md:py-2 min-h-[36px] md:min-h-[40px] text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0`}
            >
              ゴミを登録
            </button>
          </div>
        </div>
      </header>

      {/* Toast Feedback */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-6 right-4 z-50 max-w-sm bg-slate-900 text-white text-xs font-medium px-4 py-3 rounded-xl shadow-lg flex items-center gap-3"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="通知を閉じる"
            className="text-slate-300 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className={`flex-1 ${activeTab === 'map' ? 'pb-16 md:pb-0' : 'pb-20 md:pb-10'}`}>
        {activeTab === 'home' && (
          <HomeView
            reports={reports}
            areas={areas}
            sessions={sessions}
            activeTeamRoom={team.room}
            onNavigate={(tab) => {
              if (tab !== 'register') setEditingReport(null);
              setActiveTab(tab);
            }}
            onStartSurvey={() => {
              setEditingReport(null);
              setActiveTab('map');
              setOpenNavigatorSignal((n) => n + 1);
            }}
            onSelectReport={setSelectedReport}
            onFocusLocationOnMap={handleFocusLocationOnMap}
            onFilterSpotOnMap={(spot) => {
              setMapInitialSpotFilter(spot);
              setActiveTab('map');
            }}
          />
        )}

        {activeTab === 'map' && (
          <LitterMapView
            reports={reports}
            areas={areas}
            focusTarget={mapFocusTarget}
            initialSpotFilter={mapInitialSpotFilter}
            onClearInitialSpotFilter={() => setMapInitialSpotFilter(null)}
            onClearFocusTarget={() => setMapFocusTarget(null)}
            onSelectReport={setSelectedReport}
            onNavigateRegisterAt={(lat, lng) => {
              setEditingReport(null);
              setRegisterInitialLoc({ lat, lng });
              setActiveTab('register');
            }}
            teamRoom={team.room}
            teamMemberId={team.memberId}
            preferredTeamName={team.preferredName}
            pendingInviteCode={team.pendingInviteCode}
            teamBusy={team.busy}
            teamError={team.error}
            openNavigatorSignal={openNavigatorSignal}
            onCreateTeamRoom={async (plan, name) => {
              await team.createRoom(plan, name, reports);
            }}
            onJoinTeamRoom={async (code, name) => {
              await team.joinRoom(code, name);
            }}
            onLeaveTeamRoom={team.leaveRoom}
            onTeamSegmentAction={team.sendSegmentAction}
            onTeamLocationUpdate={team.broadcastLocation}
          />
        )}

        {activeTab === 'register' && (
          <>
            {team.room ? (
              <div
                data-testid="register-team-sync-banner"
                className="max-w-5xl mx-auto px-3 sm:px-6 pt-4"
              >
                <div className="px-3.5 py-2.5 bg-teal-50 border border-teal-200 rounded-xl flex items-center justify-between gap-2 text-xs text-teal-900">
                  <span className="flex items-center gap-2 min-w-0">
                    <Users className="w-4 h-4 text-teal-700 shrink-0" />
                    <span className="truncate">
                      チーム調査 <strong className="font-mono">{team.room.code}</strong>（
                      {team.room.members.length}名）に参加中 — 登録内容は仲間のマップへ即時共有されます
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('map')}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:underline whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    調査へ戻る
                  </button>
                </div>
              </div>
            ) : registerInitialLoc && !editingReport ? (
              <div className="max-w-5xl mx-auto px-3 sm:px-6 pt-4">
                <div className="px-3.5 py-2 bg-slate-100 border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-xs text-slate-700">
                  <span className="truncate tabular-nums">
                    調査マップから地点を指定中（{registerInitialLoc.lat.toFixed(4)},{' '}
                    {registerInitialLoc.lng.toFixed(4)}）
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('map')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 hover:underline whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    調査へ戻る
                  </button>
                </div>
              </div>
            ) : null}
            <RegisterReportView
              key={editingReport?.id ?? 'new'}
              existingReports={reports}
              areas={areas}
              initialLocation={registerInitialLoc}
              editingReport={editingReport}
              isSignedIn={isSignedIn}
              onCancelEdit={() => {
                setEditingReport(null);
                setActiveTab(returnTabAfterEdit);
              }}
              onSubmitReport={handleSubmitReport}
              onSubmitBatch={handleSubmitBatchReports}
              onUndoReport={handleUndoReport}
              onAttachPhoto={handleAttachPhotoToReport}
              onEditReport={(r) => {
                setReturnTabAfterEdit(activeTab);
                setEditingReport(r);
                setActiveTab('register');
              }}
              onSaveWalkingSession={handleAddSurveySession}
              onNavigateTab={(tab) => {
                setEditingReport(null);
                setActiveTab(tab);
              }}
            />
          </>
        )}

        {activeTab === 'analytics' && (
          <AnalyticsView
            reports={reports}
            areas={areas}
            sessions={sessions}
            onExportCsv={handleExportCsv}
            onFocusLocationOnMap={handleFocusLocationOnMap}
            onNavigateRegister={() => {
              setEditingReport(null);
              setActiveTab('register');
            }}
          />
        )}

        {activeTab === 'mypage' && (
          <MyPageView
            userProfile={userProfile}
            isSignedIn={isSignedIn}
            isAdmin={isAdmin}
            previewAdminMode={previewAdminMode}
            onTogglePreviewAdminMode={() => setPreviewAdminMode((v) => !v)}
            onSignIn={async () => {
              try {
                await signInWithGoogle();
                showToast('Googleアカウントでログインしました。');
              } catch (err: unknown) {
                const code =
                  typeof err === 'object' && err !== null && 'code' in err
                    ? String((err as { code?: unknown }).code)
                    : '';
                if (
                  code === 'auth/popup-closed-by-user' ||
                  code === 'auth/cancelled-popup-request'
                ) {
                  showToast('ログインをキャンセルしました。');
                } else if (code === 'auth/popup-blocked') {
                  showToast(
                    'ポップアップがブロックされました。ブラウザの設定でポップアップを許可してください。',
                  );
                } else {
                  showToast('ログインに失敗しました。時間をおいて再度お試しください。');
                }
              }
            }}
            onSignOut={async () => {
              try {
                await logOutUser();
                showToast('ログアウトしました。');
              } catch {
                showToast('ログアウトに失敗しました。');
              }
            }}
            onUpdateDisplayName={async (name) => {
              if (!firebaseUser) return;
              try {
                await updateUserDisplayName(firebaseUser.uid, name);
                setUserProfile((p) => (p ? { ...p, displayName: name } : p));
                showToast('表示名を更新しました。');
              } catch {
                showToast('表示名の更新に失敗しました。');
              }
            }}
            reports={reports}
            areas={areas}
            sessions={sessions}
            onSelectReport={setSelectedReport}
            onEditReport={(r) => {
              setReturnTabAfterEdit('mypage');
              setEditingReport(r);
              setActiveTab('register');
            }}
            onUpdateReportStatus={handleUpdateReportStatus}
            onDeleteReport={handleDeleteReport}
            onAddSurveySession={handleAddSurveySession}
            onAddSurveyArea={handleAddSurveyArea}
            onExportCsv={() => handleExportCsv()}
            onNavigateRegister={() => {
              setEditingReport(null);
              setActiveTab('register');
            }}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (5 destinations, 64px height) */}
      <nav
        aria-label="モバイルナビゲーション"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id !== 'register') setEditingReport(null);
                  setActiveTab(item.id);
                }}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] transition-colors ${
                  active ? 'text-teal-700 font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden="true" />
                <span className="text-[10px] leading-tight whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Report Detail Modal */}
      <ReportDetailModal
        report={selectedReport}
        allReports={reports}
        areas={areas}
        currentUserId={userProfile?.uid ?? 'local-participant'}
        isAdmin={isAdmin}
        onClose={() => setSelectedReport(null)}
        onEdit={(r) => {
          setReturnTabAfterEdit(activeTab);
          setEditingReport(r);
          setActiveTab('register');
        }}
        onUpdateStatus={handleUpdateReportStatus}
        onDelete={handleDeleteReport}
        onSelectReport={setSelectedReport}
        onFocusLocationOnMap={handleFocusLocationOnMap}
      />
    </div>
  );
}
