import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ArrowLeft,
  BarChart3,
  LayoutGrid,
  Map as MapIcon,
  PlusCircle,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  auth,
  clearActiveSurvey,
  createCloudReport,
  createCloudSurveyArea,
  createCloudSurveySession,
  createCloudWalkedTrack,
  deleteCloudReport,
  deleteCloudWalkedTrack,
  ensureUserProfile,
  fetchSurveyAreas,
  fetchSurveySessions,
  formatFirebaseAuthError,
  logOutUser,
  signInWithGoogle,
  subscribeActiveSurveys,
  subscribeReports,
  subscribeWalkedTracks,
  updateCloudReport,
  updateCloudWalkedTrack,
  updateUserDisplayName,
  updateUserRankingAnonymousPreference,
  uploadReportPhoto,
  upsertActiveSurvey,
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
import {
  haversineWalkMeters,
  loadLocalWalkedTracks,
  saveLocalWalkedTracks,
  type WalkedLatLng,
  type WalkedTrack,
  type WalkedTrackVisibility,
} from './utils/walkedTracks';
import type { ActiveSurveyPresence } from './utils/surveyOverlap';
import { HomeView } from './components/HomeView';
import { LitterMapView } from './components/LitterMapView';
import type { QuickSurveyLogPayload } from './components/SurveyQuickLogSheet';
import { RegisterReportView } from './components/RegisterReportView';
import type { BatchRegisterSubmitItem } from './components/BulkPhotoRegister';
import { AnalyticsView, type AnalyticsLensTab } from './components/AnalyticsView';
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

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof MapIcon }[] = [
  { id: 'map', label: 'マップ', icon: MapIcon },
  { id: 'register', label: '登録', icon: PlusCircle },
  { id: 'analytics', label: '分析', icon: BarChart3 },
  { id: 'home', label: '概要', icon: LayoutGrid },
  { id: 'mypage', label: 'マイページ', icon: UserIcon },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('map');
  const [returnTabAfterEdit, setReturnTabAfterEdit] = useState<NavTab>('map');
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [previewAdminMode, setPreviewAdminMode] = useState(false);

  const [localReports, setLocalReports] = useState<LitterReport[]>(() =>
    loadUserRecordsPurgingDummy(LOCAL_REPORTS_KEY, LEGACY_REPORT_KEYS, SEED_REPORTS),
  );
  const [cloudReports, setCloudReports] = useState<LitterReport[]>([]);
  const [localWalkedTracks, setLocalWalkedTracks] = useState<WalkedTrack[]>(() =>
    loadLocalWalkedTracks(),
  );
  const [cloudWalkedTracks, setCloudWalkedTracks] = useState<WalkedTrack[]>([]);
  const [activeSurveys, setActiveSurveys] = useState<ActiveSurveyPresence[]>([]);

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
  const [openTracksSignal, setOpenTracksSignal] = useState(0);
  const [analyticsInitialLens, setAnalyticsInitialLens] = useState<AnalyticsLensTab>('overview');
  const [analyticsLensSignal, setAnalyticsLensSignal] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const isSignedIn = Boolean(firebaseUser && userProfile);
  const isAdmin = isSignedIn ? userProfile?.role === 'admin' : previewAdminMode;
  const effectiveSubmissionDisplayName = userProfile
    ? userProfile.preferAnonymousRanking
      ? userProfile.anonymousId
      : userProfile.displayName
    : 'ゲスト調査員';

  const handleOpenRanking = useCallback(() => {
    setEditingReport(null);
    setAnalyticsInitialLens('ranking');
    setAnalyticsLensSignal((n) => n + 1);
    setActiveTab('analytics');
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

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

  useEffect(() => {
    saveLocalWalkedTracks(localWalkedTracks);
  }, [localWalkedTracks]);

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
        setCloudWalkedTracks([]);
        setActiveSurveys([]);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Live Firestore subscriptions when signed in
  useEffect(() => {
    if (!authReady || !firebaseUser || !userProfile) return;
    const isCloudAdmin = userProfile.role === 'admin';

    const unsubReports = subscribeReports(
      isCloudAdmin,
      (items) => setCloudReports(items),
      () => {
        showToast('クラウドデータの同期中に権限エラーが発生しました。');
      },
    );

    const unsubWalkedTracks = subscribeWalkedTracks(
      firebaseUser.uid,
      isCloudAdmin,
      (items) => setCloudWalkedTracks(items),
      () => {
        showToast('通った道のクラウド同期中にエラーが発生しました。');
      },
    );

    const unsubActiveSurveys = subscribeActiveSurveys(
      (items) => setActiveSurveys(items),
      () => {
        // Non-blocking: live presence is an enhancement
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

    return () => {
      unsubReports();
      unsubWalkedTracks();
      unsubActiveSurveys();
    };
  }, [authReady, firebaseUser, userProfile, showToast]);

  // Merge cloud reports and local reports (deduplicated by id)
  const reports = useMemo(() => {
    if (!isSignedIn) return localReports;
    const cloudIds = new Set(cloudReports.map((r) => r.id));
    return [...cloudReports, ...localReports.filter((r) => !cloudIds.has(r.id))];
  }, [isSignedIn, cloudReports, localReports]);

  // Merge cloud and local walked tracks (deduplicated by id, newest first)
  const walkedTracks = useMemo(() => {
    const merged = !isSignedIn
      ? localWalkedTracks
      : (() => {
          const cloudIds = new Set(cloudWalkedTracks.map((t) => t.id));
          return [
            ...cloudWalkedTracks,
            ...localWalkedTracks.filter((t) => !cloudIds.has(t.id)),
          ];
        })();
    return [...merged].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [isSignedIn, cloudWalkedTracks, localWalkedTracks]);

  // One-time sync of locally created guest records up to Firestore when the user signs in
  const syncLocalDataToCloud = useCallback(
    async (user: User, profile: UserProfile) => {
      let syncedReports = 0;
      let syncedTracks = 0;

      const resolvedProfileName = profile.preferAnonymousRanking
        ? profile.anonymousId
        : profile.displayName;
      const unsyncedReports = localReports.filter((r) => r.source !== 'cloud');
      for (const rep of unsyncedReports.slice(0, 50)) {
        try {
          await createCloudReport({
            ...rep,
            userId: user.uid,
            anonymousReporterId: profile.anonymousId,
            reporterDisplayName: resolvedProfileName,
            status: 'published',
            revisionCount: 0,
          });
          syncedReports += 1;
        } catch {
          // Skip items that already exist or cannot be uploaded
        }
      }
      if (syncedReports > 0) {
        setLocalReports((prev) =>
          prev.map((r) =>
            unsyncedReports.some((u) => u.id === r.id)
              ? { ...r, userId: user.uid, source: 'cloud' }
              : r,
          ),
        );
      }

      const unsyncedTracks = localWalkedTracks.filter((t) => t.source !== 'cloud');
      const syncedTrackIds = new Set<string>();
      for (const tr of unsyncedTracks.slice(0, 30)) {
        try {
          await createCloudWalkedTrack(user.uid, {
            ...tr,
            userId: user.uid,
            recorderDisplayName: resolvedProfileName,
          });
          syncedTrackIds.add(tr.id);
          syncedTracks += 1;
        } catch {
          // Skip already-synced items
        }
      }
      if (syncedTrackIds.size > 0) {
        setLocalWalkedTracks((prev) =>
          prev.map((t) =>
            syncedTrackIds.has(t.id)
              ? {
                  ...t,
                  userId: user.uid,
                  recorderDisplayName: resolvedProfileName,
                  source: 'cloud',
                }
              : t,
          ),
        );
      }

      if (syncedReports > 0 || syncedTracks > 0) {
        showToast(
          `端末のデータ（ゴミ記録${syncedReports}件・通った道${syncedTracks}件）をクラウドへ同期しました。`,
        );
      }
    },
    [localReports, localWalkedTracks, showToast],
  );

  const handleSignInWithGoogle = useCallback(async () => {
    if (signingIn) return;
    setSigningIn(true);
    setAuthError(null);
    try {
      const cred = await signInWithGoogle();
      setFirebaseUser(cred.user);
      const profile = await ensureUserProfile(cred.user);
      setUserProfile(profile);
      setAuthError(null);
      showToast('Googleアカウントでログインしました。');
      void syncLocalDataToCloud(cred.user, profile);
    } catch (err: unknown) {
      const parsed = formatFirebaseAuthError(err);
      console.error('[Auth] Google sign-in failed:', parsed.code, err);
      if (!parsed.isCancelled) {
        setAuthError(parsed.message);
      }
      showToast(parsed.message);
    } finally {
      setSigningIn(false);
    }
  }, [signingIn, showToast, syncLocalDataToCloud]);

  const handleSaveWalkedTrack = useCallback(
    async (track: WalkedTrack) => {
      setLocalWalkedTracks((prev) => [
        track,
        ...prev.filter((item) => item.id !== track.id),
      ]);
      if (isSignedIn && firebaseUser && userProfile) {
        try {
          const cloudTrack: WalkedTrack = {
            ...track,
            userId: firebaseUser.uid,
            recorderDisplayName: effectiveSubmissionDisplayName,
            source: 'cloud',
          };
          await createCloudWalkedTrack(firebaseUser.uid, cloudTrack);
          setLocalWalkedTracks((prev) =>
            prev.map((item) => (item.id === track.id ? cloudTrack : item)),
          );
          showToast(
            track.visibility === 'shared'
              ? '通った道をクラウドへ保存・共有しました。'
              : '通った道をクラウド（自分のみ）に保存しました。',
          );
          return;
        } catch {
          showToast('クラウド保存に失敗したため、この端末に保存しました。');
          return;
        }
      }
      showToast('通った道をこの端末に保存しました。');
    },
    [isSignedIn, firebaseUser, userProfile, effectiveSubmissionDisplayName, showToast],
  );

  const handleUpdateWalkedTrack = useCallback(
    async (
      trackId: string,
      updates: { title?: string; visibility?: WalkedTrackVisibility },
    ) => {
      const nowIso = new Date().toISOString();
      const target = walkedTracks.find((item) => item.id === trackId);
      setLocalWalkedTracks((prev) =>
        prev.map((item) =>
          item.id === trackId ? { ...item, ...updates, updatedAt: nowIso } : item,
        ),
      );
      if (isSignedIn && firebaseUser && userProfile) {
        try {
          await updateCloudWalkedTrack(trackId, updates);
          showToast('通った道の情報をクラウドに保存しました。');
          return;
        } catch {
          if (target) {
            try {
              await createCloudWalkedTrack(firebaseUser.uid, {
                ...target,
                ...updates,
                userId: firebaseUser.uid,
                recorderDisplayName: effectiveSubmissionDisplayName,
                updatedAt: nowIso,
              });
              showToast('通った道をクラウドに保存しました。');
              return;
            } catch {
              showToast('変更内容をこの端末に保存しました。');
              return;
            }
          }
        }
      }
      showToast('通った道の情報を更新しました。');
    },
    [walkedTracks, isSignedIn, firebaseUser, userProfile, effectiveSubmissionDisplayName, showToast],
  );

  const handleDeleteWalkedTrack = useCallback(
    async (trackId: string) => {
      setLocalWalkedTracks((prev) => prev.filter((item) => item.id !== trackId));
      if (isSignedIn && firebaseUser) {
        try {
          await deleteCloudWalkedTrack(trackId);
        } catch {
          // Ignore if track was local-only
        }
      }
      showToast('通った道の履歴を削除しました。');
    },
    [isSignedIn, firebaseUser, showToast],
  );

  const handlePublishActiveSurvey = useCallback(
    async (payload: {
      latitude: number;
      longitude: number;
      recentTrail: WalkedLatLng[];
      startedAt: string;
    }) => {
      if (!isSignedIn || !firebaseUser) return;
      try {
        await upsertActiveSurvey(firebaseUser.uid, {
          displayName: effectiveSubmissionDisplayName,
          ...payload,
        });
      } catch {
        // Live presence updates fail silently to never disrupt field recording
      }
    },
    [isSignedIn, firebaseUser, effectiveSubmissionDisplayName],
  );

  const handleClearActiveSurvey = useCallback(async () => {
    if (!isSignedIn || !firebaseUser) return;
    try {
      await clearActiveSurvey(firebaseUser.uid);
    } catch {
      // Ignore cleanup errors when offline or already removed
    }
  }, [isSignedIn, firebaseUser]);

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
      contextTags?: LitterReport['contextTags'];
      surveyPlanId?: string;
      segmentId?: string;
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
        contextTags: data.contextTags ?? target?.contextTags,
        surveyPlanId: data.surveyPlanId ?? target?.surveyPlanId,
        segmentId: data.segmentId ?? target?.segmentId,
      };

      if (isSignedIn && target?.source === 'cloud') {
        try {
          await updateCloudReport(editingId, updates);
        } catch {
          setLocalReports((prev) =>
            prev.map((r) => (r.id === editingId ? { ...r, ...updates } : r)),
          );
          showToast('クラウド更新に失敗したため端末側に保存しました。');
        }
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
      userId: userProfile?.uid ?? 'local-participant',
      anonymousReporterId: userProfile?.anonymousId ?? 'SURV-LOCAL',
      reporterDisplayName: effectiveSubmissionDisplayName,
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
      contextTags: data.contextTags,
      surveyPlanId: data.surveyPlanId,
      segmentId: data.segmentId,
      source: isSignedIn ? 'cloud' : 'local',
    };

    let savedToCloud = false;
    if (isSignedIn) {
      try {
        await createCloudReport(newReport);
        savedToCloud = true;
      } catch {
        // Fallback to local storage so field observations are never lost
        setLocalReports((prev) => [{ ...newReport, source: 'local' }, ...prev]);
      }
    } else {
      setLocalReports((prev) => [newReport, ...prev]);
    }

    if (options?.continueAfterSubmit) {
      if (!options.silentToast) {
        showToast(
          savedToCloud
            ? 'クラウドに記録しました。続けて次のゴミを記録できます。'
            : '登録しました。続けて次のゴミを記録できます。',
        );
      }
      return newReport;
    }

    setRegisterInitialLoc(null);
    setMapFocusTarget({ lat: data.latitude, lng: data.longitude, zoom: 17 });
    setActiveTab('map');
    showToast(
      savedToCloud
        ? '調査データを共有データベースへ保存しました。'
        : '調査データを保存し、マップと統計へ反映しました。',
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
        userId: userProfile?.uid ?? 'local-participant',
        anonymousReporterId: userProfile?.anonymousId ?? 'SURV-LOCAL',
        reporterDisplayName: effectiveSubmissionDisplayName,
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

      let savedBatchToCloud = false;
      if (isSignedIn) {
        try {
          await createCloudReport(newReport);
          savedBatchToCloud = true;
        } catch {
          setLocalReports((prev) => [{ ...newReport, source: 'local' }, ...prev]);
        }
      }
      if (!savedBatchToCloud && !isSignedIn) {
        // Added in bulk below for guest mode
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
      try {
        await createCloudSurveySession(newSession);
      } catch {
        // Keep locally persisted session even if offline
      }
    }
    setSessions((prev) => [newSession, ...prev]);
    showToast(`調査活動（${input.durationMinutes}分）を保存しました。`);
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
            walkedTracks={walkedTracks}
            currentUserId={userProfile?.uid ?? 'local-participant'}
            currentUserProfile={userProfile}
            onNavigate={(tab) => {
              if (tab !== 'register') setEditingReport(null);
              setActiveTab(tab);
            }}
            onOpenRanking={handleOpenRanking}
            onStartSurvey={() => {
              setEditingReport(null);
              setActiveTab('map');
              setOpenTracksSignal((n) => n + 1);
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
            onQuickSaveReport={async (payload: QuickSurveyLogPayload) => {
              let nearestAreaId = areas[0]?.id ?? 'area-default';
              let bestDist = Infinity;
              for (const area of areas) {
                const d = haversineWalkMeters(
                  { lat: payload.latitude, lng: payload.longitude },
                  { lat: area.centerLat, lng: area.centerLng },
                );
                if (d < bestDist) {
                  bestDist = d;
                  nearestAreaId = area.id;
                }
              }
              return handleSubmitReport(
                {
                  ...payload,
                  count: null,
                  countType: 'visual',
                  areaId: nearestAreaId,
                  observedAt: new Date().toISOString(),
                  cleanupState: 'routine',
                },
                undefined,
                { continueAfterSubmit: true, silentToast: true },
              );
            }}
            onUndoQuickReport={handleUndoReport}
            walkedTracks={walkedTracks}
            activeSurveys={activeSurveys}
            onPublishActiveSurvey={handlePublishActiveSurvey}
            onClearActiveSurvey={handleClearActiveSurvey}
            onSaveWalkedTrack={handleSaveWalkedTrack}
            onUpdateWalkedTrack={handleUpdateWalkedTrack}
            onDeleteWalkedTrack={handleDeleteWalkedTrack}
            currentUserId={userProfile?.uid ?? 'local-participant'}
            currentUserDisplayName={effectiveSubmissionDisplayName}
            isAdmin={isAdmin}
            isSignedIn={isSignedIn}
            onSignIn={handleSignInWithGoogle}
            openTracksSignal={openTracksSignal}
          />
        )}

        {activeTab === 'register' && (
          <>
            {registerInitialLoc && !editingReport ? (
              <div className="max-w-5xl mx-auto px-3 sm:px-6 pt-4">
                <div className="px-3.5 py-2 bg-slate-100 border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-xs text-slate-700">
                  <span className="truncate tabular-nums">
                    マップから地点を指定中（{registerInitialLoc.lat.toFixed(4)},{' '}
                    {registerInitialLoc.lng.toFixed(4)}）
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('map')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 hover:underline whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    マップへ戻る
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
            walkedTracks={walkedTracks}
            currentUserId={userProfile?.uid ?? 'local-participant'}
            currentUserProfile={userProfile}
            isSignedIn={isSignedIn}
            onSignIn={handleSignInWithGoogle}
            onExportCsv={handleExportCsv}
            onFocusLocationOnMap={handleFocusLocationOnMap}
            onNavigateRegister={() => {
              setEditingReport(null);
              setActiveTab('register');
            }}
            onStartSurvey={() => {
              setEditingReport(null);
              setActiveTab('map');
              setOpenTracksSignal((n) => n + 1);
            }}
            initialLens={analyticsInitialLens}
            initialLensSignal={analyticsLensSignal}
          />
        )}

        {activeTab === 'mypage' && (
          <MyPageView
            userProfile={userProfile}
            isSignedIn={isSignedIn}
            isAdmin={isAdmin}
            previewAdminMode={previewAdminMode}
            onTogglePreviewAdminMode={() => setPreviewAdminMode((v) => !v)}
            onSignIn={handleSignInWithGoogle}
            signingIn={signingIn}
            authError={authError}
            onClearAuthError={() => setAuthError(null)}
            onSignOut={async () => {
              try {
                if (firebaseUser) {
                  await clearActiveSurvey(firebaseUser.uid).catch(() => {});
                }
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
            onUpdatePreferAnonymousRanking={async (preferAnonymous) => {
              if (!firebaseUser) return;
              try {
                await updateUserRankingAnonymousPreference(firebaseUser.uid, preferAnonymous);
                setUserProfile((p) =>
                  p ? { ...p, preferAnonymousRanking: preferAnonymous } : p,
                );
                showToast(
                  preferAnonymous
                    ? '匿名ID優先表示をONにしました。'
                    : 'ニックネーム表示に戻しました。',
                );
              } catch {
                showToast('表示設定の更新に失敗しました。');
              }
            }}
            onOpenRanking={handleOpenRanking}
            reports={reports}
            walkedTracks={walkedTracks}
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
