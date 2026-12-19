import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  LitterReport,
  SurveyArea,
  SurveyContextTagId,
  SurveySession,
  UserProfile,
} from '../types/litter';
import type { InquirySummaryDraft, SavedSurveyRecord } from '../utils/surveyInquiryReport';
import {
  flattenStrokesForFirestore,
  hydrateStrokesFromFirestore,
  roundCoord,
  type SerializedWalkedPoint,
  type WalkedLatLng,
  type WalkedTrack,
} from '../utils/walkedTracks';
import {
  MAX_ACTIVE_SURVEY_TRAIL_POINTS,
  type ActiveSurveyPresence,
} from '../utils/surveyOverlap';
import { generateAnonymousId } from '../utils/litterAnalytics';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const ADMIN_BOOTSTRAP_EMAIL = 'taach_7@hotmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

void testConnection();

export const signInWithGoogle = () => signInWithPopup(auth, googleProvider);
export const logOutUser = () => signOut(auth);

export function formatFirebaseAuthError(err: unknown): {
  code: string;
  message: string;
  isCancelled?: boolean;
} {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');

  if (code === 'auth/popup-closed-by-user') {
    return {
      code,
      isCancelled: true,
      message: 'Googleログイン画面が閉じられました。もう一度お試しください。',
    };
  }
  if (code === 'auth/cancelled-popup-request') {
    return {
      code,
      isCancelled: true,
      message: '前回のログイン画面と重複したためキャンセルされました。もう一度押してください。',
    };
  }
  if (code === 'auth/popup-blocked') {
    return {
      code,
      message:
        'ブラウザによりログインのポップアップがブロックされました。ポップアップを許可するか、アプリを新しいタブで開いてからログインしてください。',
    };
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    return {
      code,
      message: `このドメイン（${host || '現在のURL'}）はFirebaseの承認済みドメインに登録されていません。Firebase ConsoleのAuthentication設定でドメインを追加してください。`,
    };
  }
  if (code === 'auth/operation-not-allowed') {
    return {
      code,
      message:
        'FirebaseプロジェクトでGoogleログインが無効になっています。Firebase ConsoleのAuthenticationでGoogleプロバイダを有効にしてください。',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: 'ネットワーク接続を確認してから、もう一度ログインをお試しください。',
    };
  }
  if (code === 'auth/web-storage-unsupported' || code === 'auth/internal-error') {
    return {
      code,
      message:
        'ブラウザのCookie・ストレージ制限によりプレビュー枠内でログインできない可能性があります。アプリを新しいタブで開いてお試しください。',
    };
  }
  return {
    code: code || 'unknown',
    message: code
      ? `ログインに失敗しました（${code}）。ポップアップ許可や新しいタブでのアクセスをお試しください。`
      : `ログインに失敗しました（${rawMessage.slice(0, 100)}）。時間をおいて再度お試しください。`,
  };
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const VALID_CONTEXT_TAGS = new Set<SurveyContextTagId>([
  'no_bin',
  'vending_near',
  'wind_trap',
  'school_route',
  'blind_spot',
  'drain_risk',
]);

function sanitizeSafeId(value: string | undefined, maxLen = 64): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, maxLen);
  return cleaned.length > 0 && VALID_ID_REGEX.test(cleaned) ? cleaned : undefined;
}

function sanitizeContextTags(tags: readonly SurveyContextTagId[] | undefined): SurveyContextTagId[] | undefined {
  if (!Array.isArray(tags) || tags.length === 0) return undefined;
  const unique: SurveyContextTagId[] = [];
  for (const t of tags) {
    if (VALID_CONTEXT_TAGS.has(t) && !unique.includes(t)) {
      unique.push(t);
      if (unique.length >= 6) break;
    }
  }
  return unique.length > 0 ? unique : undefined;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Timestamp)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

const inFlightUserProfiles = new Map<string, Promise<UserProfile>>();

async function ensureUserProfileInternal(user: User): Promise<UserProfile> {
  const isExactBootstrapAdmin =
    Boolean(user.emailVerified) && user.email === ADMIN_BOOTSTRAP_EMAIL;
  const fallbackProfile: UserProfile = {
    uid: user.uid,
    displayName: (user.displayName || '調査参加者').trim().slice(0, 60) || '調査参加者',
    anonymousId: generateAnonymousId(user.uid),
    role: isExactBootstrapAdmin ? 'admin' : 'participant',
    email: user.email ?? undefined,
    createdAt: new Date().toISOString(),
  };

  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (snap.exists()) {
      const data = snap.data();
      if (user.email) {
        try {
          await setDoc(doc(db, 'users', user.uid, 'private', 'account'), {
            email: user.email.slice(0, 200),
            updatedAt: serverTimestamp(),
          });
        } catch (privErr) {
          console.warn('Skipped private account sync:', privErr);
        }
      }
      return {
        uid: user.uid,
        displayName: String(data.displayName ?? fallbackProfile.displayName),
        anonymousId: String(data.anonymousId ?? fallbackProfile.anonymousId),
        role: isExactBootstrapAdmin ? 'admin' : data.role === 'admin' ? 'admin' : 'participant',
        preferAnonymousRanking: Boolean(data.preferAnonymousRanking),
        email: user.email ?? undefined,
        createdAt: toIsoString(data.createdAt),
      };
    }

    const displayName = fallbackProfile.displayName;
    const anonymousId = fallbackProfile.anonymousId;
    let role: 'admin' | 'participant' = isExactBootstrapAdmin ? 'admin' : 'participant';

    try {
      await setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        displayName,
        anonymousId,
        role,
        createdAt: serverTimestamp(),
      });
    } catch (createErr) {
      // If bootstrap admin create fails (e.g. email case/verification mismatch), retry as participant
      if (role === 'admin') {
        role = 'participant';
        await setDoc(doc(db, 'users', user.uid), {
          uid: user.uid,
          displayName,
          anonymousId,
          role,
          createdAt: serverTimestamp(),
        });
      } else {
        throw createErr;
      }
    }

    if (user.email) {
      try {
        await setDoc(doc(db, 'users', user.uid, 'private', 'account'), {
          email: user.email.slice(0, 200),
          updatedAt: serverTimestamp(),
        });
      } catch (privErr) {
        console.warn('Skipped private account creation:', privErr);
      }
    }

    return {
      uid: user.uid,
      displayName,
      anonymousId,
      role,
      email: user.email ?? undefined,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    console.warn('User profile sync fell back to auth profile:', error);
    return fallbackProfile;
  }
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const existingPromise = inFlightUserProfiles.get(user.uid);
  if (existingPromise) return existingPromise;

  const task = ensureUserProfileInternal(user).finally(() => {
    inFlightUserProfiles.delete(user.uid);
  });
  inFlightUserProfiles.set(user.uid, task);
  return task;
}

export async function updateUserDisplayName(uid: string, displayName: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: displayName.trim().slice(0, 60),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserRankingAnonymousPreference(
  uid: string,
  preferAnonymousRanking: boolean,
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      preferAnonymousRanking: Boolean(preferAnonymousRanking),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeReports(
  isAdmin: boolean,
  onData: (reports: LitterReport[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'reports';
  // Avoid composite index requirement on (status IN [...] + orderBy observedAt)
  // by bounding with limit(250) and sorting client-side by observedAt descending.
  const q = isAdmin
    ? query(collection(db, path), orderBy('observedAt', 'desc'), limit(250))
    : query(
        collection(db, path),
        where('status', 'in', ['published', 'verified']),
        limit(250),
      );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: LitterReport[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: String(data.userId),
          anonymousReporterId: String(data.anonymousReporterId),
          reporterDisplayName: String(data.reporterDisplayName),
          latitude: Number(data.latitude),
          longitude: Number(data.longitude),
          category: data.category,
          subCategory: data.subCategory ? String(data.subCategory) : undefined,
          count: typeof data.count === 'number' ? data.count : null,
          quantityLevel: data.quantityLevel,
          shotScale: data.shotScale ?? undefined,
          countType: data.countType,
          condition: data.condition,
          environment: data.environment,
          spotType: data.spotType ?? undefined,
          areaId: String(data.areaId),
          comment: String(data.comment ?? ''),
          imageUrl: data.imageUrl ? String(data.imageUrl) : undefined,
          photoHash: data.photoHash ? String(data.photoHash) : undefined,
          observedAt: toIsoString(data.observedAt),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
          status: data.status,
          revisionCount: Number(data.revisionCount ?? 0),
          hasTrashBin: typeof data.hasTrashBin === 'boolean' ? data.hasTrashBin : undefined,
          nearDrain: typeof data.nearDrain === 'boolean' ? data.nearDrain : undefined,
          hasShrubs: typeof data.hasShrubs === 'boolean' ? data.hasShrubs : undefined,
          hasFence: typeof data.hasFence === 'boolean' ? data.hasFence : undefined,
          footTraffic: data.footTraffic,
          cleanupState: data.cleanupState,
          contextTags: Array.isArray(data.contextTags)
            ? sanitizeContextTags(data.contextTags as SurveyContextTagId[])
            : undefined,
          surveyPlanId: typeof data.surveyPlanId === 'string' ? data.surveyPlanId : undefined,
          segmentId: typeof data.segmentId === 'string' ? data.segmentId : undefined,
          source: 'cloud',
        };
      });
      items.sort((a, b) => b.observedAt.localeCompare(a.observedAt));
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    },
  );
}

export async function createCloudReport(
  report: Omit<LitterReport, 'createdAt' | 'updatedAt' | 'source'>,
): Promise<void> {
  const path = `reports/${report.id}`;
  try {
    const payload: Record<string, unknown> = {
      userId: report.userId,
      anonymousReporterId: report.anonymousReporterId,
      reporterDisplayName: report.reporterDisplayName.slice(0, 60),
      latitude: Number(report.latitude),
      longitude: Number(report.longitude),
      category: report.category,
      count: report.count,
      quantityLevel: report.quantityLevel,
      countType: report.countType,
      condition: report.condition,
      environment: report.environment,
      areaId: report.areaId,
      comment: report.comment.slice(0, 500),
      observedAt: report.observedAt.slice(0, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      status: 'published',
      revisionCount: 0,
    };
    if (report.spotType) payload.spotType = report.spotType;
    if (report.subCategory) payload.subCategory = report.subCategory.slice(0, 80);
    if (report.shotScale) payload.shotScale = report.shotScale;
    if (report.imageUrl && report.imageUrl.length <= 600) payload.imageUrl = report.imageUrl;
    if (report.photoHash && /^[a-f0-9]{64}$/i.test(report.photoHash)) {
      payload.photoHash = report.photoHash.toLowerCase();
    }
    if (typeof report.hasTrashBin === 'boolean') payload.hasTrashBin = report.hasTrashBin;
    if (typeof report.nearDrain === 'boolean') payload.nearDrain = report.nearDrain;
    if (typeof report.hasShrubs === 'boolean') payload.hasShrubs = report.hasShrubs;
    if (typeof report.hasFence === 'boolean') payload.hasFence = report.hasFence;
    if (report.footTraffic) payload.footTraffic = report.footTraffic;
    if (report.cleanupState) payload.cleanupState = report.cleanupState;
    const cleanContextTags = sanitizeContextTags(report.contextTags);
    if (cleanContextTags) payload.contextTags = cleanContextTags;
    const cleanPlanId = sanitizeSafeId(report.surveyPlanId, 64);
    if (cleanPlanId) payload.surveyPlanId = cleanPlanId;
    const cleanSegmentId = sanitizeSafeId(report.segmentId, 64);
    if (cleanSegmentId) payload.segmentId = cleanSegmentId;

    await setDoc(doc(db, 'reports', report.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudReport(
  reportId: string,
  updates: Partial<LitterReport>,
): Promise<void> {
  const path = `reports/${reportId}`;
  try {
    const allowed: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    const copyIfDefined = (key: keyof LitterReport) => {
      if (updates[key] !== undefined) allowed[key] = updates[key];
    };
    copyIfDefined('latitude');
    copyIfDefined('longitude');
    copyIfDefined('category');
    copyIfDefined('subCategory');
    copyIfDefined('count');
    copyIfDefined('quantityLevel');
    copyIfDefined('shotScale');
    copyIfDefined('countType');
    copyIfDefined('condition');
    copyIfDefined('environment');
    copyIfDefined('spotType');
    copyIfDefined('areaId');
    copyIfDefined('comment');
    copyIfDefined('imageUrl');
    copyIfDefined('photoHash');
    copyIfDefined('observedAt');
    copyIfDefined('status');
    copyIfDefined('revisionCount');
    copyIfDefined('hasTrashBin');
    copyIfDefined('nearDrain');
    copyIfDefined('hasShrubs');
    copyIfDefined('hasFence');
    copyIfDefined('footTraffic');
    copyIfDefined('cleanupState');
    if (updates.contextTags !== undefined) {
      const cleanTags = sanitizeContextTags(updates.contextTags);
      if (cleanTags) allowed.contextTags = cleanTags;
    }
    if (updates.surveyPlanId !== undefined) {
      const cleanPlanId = sanitizeSafeId(updates.surveyPlanId, 64);
      if (cleanPlanId) allowed.surveyPlanId = cleanPlanId;
    }
    if (updates.segmentId !== undefined) {
      const cleanSegmentId = sanitizeSafeId(updates.segmentId, 64);
      if (cleanSegmentId) allowed.segmentId = cleanSegmentId;
    }

    await updateDoc(doc(db, 'reports', reportId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudReport(reportId: string): Promise<void> {
  const path = `reports/${reportId}`;
  try {
    await deleteDoc(doc(db, 'reports', reportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSurveyAreas(): Promise<SurveyArea[]> {
  const path = 'surveyAreas';
  try {
    const q = query(collection(db, path), where('radiusMeters', '>', 0), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name),
        description: String(data.description ?? ''),
        centerLat: Number(data.centerLat),
        centerLng: Number(data.centerLng),
        radiusMeters: Number(data.radiusMeters),
        createdBy: String(data.createdBy),
        createdAt: toIsoString(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCloudSurveyArea(area: Omit<SurveyArea, 'createdAt'>): Promise<void> {
  const path = `surveyAreas/${area.id}`;
  try {
    await setDoc(doc(db, 'surveyAreas', area.id), {
      name: area.name.slice(0, 80),
      description: area.description.slice(0, 300),
      centerLat: Number(area.centerLat),
      centerLng: Number(area.centerLng),
      radiusMeters: Number(area.radiusMeters),
      createdBy: area.createdBy,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchSurveySessions(uid: string, isAdmin: boolean): Promise<SurveySession[]> {
  const path = 'surveySessions';
  try {
    // Avoid composite index on (userId == uid + orderBy startedAt); sort client-side.
    const q = isAdmin
      ? query(collection(db, path), orderBy('startedAt', 'desc'), limit(100))
      : query(collection(db, path), where('userId', '==', uid), limit(100));
    const snap = await getDocs(q);
    const items: SurveySession[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        userId: String(data.userId),
        anonymousReporterId: String(data.anonymousReporterId),
        areaId: String(data.areaId),
        startedAt: toIsoString(data.startedAt),
        endedAt: toIsoString(data.endedAt),
        durationMinutes: Number(data.durationMinutes),
        surveyMethod: data.surveyMethod,
        notes: data.notes ? String(data.notes) : undefined,
        createdAt: toIsoString(data.createdAt),
      };
    });
    items.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCloudSurveySession(
  session: Omit<SurveySession, 'createdAt'>,
): Promise<void> {
  const path = `surveySessions/${session.id}`;
  try {
    const payload: Record<string, unknown> = {
      userId: session.userId,
      anonymousReporterId: session.anonymousReporterId,
      areaId: session.areaId,
      startedAt: session.startedAt.slice(0, 40),
      endedAt: session.endedAt.slice(0, 40),
      durationMinutes: Number(session.durationMinutes),
      surveyMethod: session.surveyMethod,
      createdAt: serverTimestamp(),
    };
    if (session.notes) payload.notes = session.notes.slice(0, 300);
    await setDoc(doc(db, 'surveySessions', session.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function uploadReportPhoto(reportId: string, blob: Blob): Promise<string> {
  const storageRef = ref(storage, `report-photos/${reportId}.jpg`);
  await uploadBytes(storageRef, blob, { contentType: 'image/jpeg' });
  return getDownloadURL(storageRef);
}

export async function saveCloudTeamSurvey(params: {
  roomCode: string;
  name: string;
  hostUserId: string;
  hostDisplayName: string;
  divisionMode: 'auto_split' | 'free_claim';
  memberCount: number;
  totalSegments: number;
  visitedSegments: number;
  totalLengthMeters: number;
}): Promise<void> {
  const path = `teamSurveys/${params.roomCode}`;
  try {
    const docRef = doc(db, 'teamSurveys', params.roomCode);
    const snap = await getDoc(docRef);
    const status =
      params.visitedSegments >= params.totalSegments ? 'completed' : 'active';
    if (!snap.exists()) {
      await setDoc(docRef, {
        roomCode: params.roomCode,
        name: params.name.slice(0, 80),
        hostUserId: params.hostUserId,
        hostDisplayName: params.hostDisplayName.slice(0, 60),
        divisionMode: params.divisionMode,
        memberCount: Math.max(1, Math.min(20, Math.round(params.memberCount))),
        totalSegments: Math.max(1, Math.min(90, Math.round(params.totalSegments))),
        visitedSegments: Math.max(
          0,
          Math.min(params.totalSegments, Math.round(params.visitedSegments)),
        ),
        totalLengthMeters: Math.max(10, Math.min(50000, Number(params.totalLengthMeters))),
        status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.status === 'active' && snap.data()?.hostUserId === params.hostUserId) {
      await updateDoc(docRef, {
        name: params.name.slice(0, 80),
        divisionMode: params.divisionMode,
        memberCount: Math.max(1, Math.min(20, Math.round(params.memberCount))),
        visitedSegments: Math.max(
          0,
          Math.min(params.totalSegments, Math.round(params.visitedSegments)),
        ),
        status,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function sanitizeInquirySummaryForCloud(summary: InquirySummaryDraft): InquirySummaryDraft {
  return stripUndefinedDeep({
    ...summary,
    keyFinding: String(summary.keyFinding ?? '').slice(0, 1000),
    reflectionNote: String(summary.reflectionNote ?? '').slice(0, 4000),
    proposals: (summary.proposals ?? []).slice(0, 20),
    categoryBreakdown: summary.categoryBreakdown ?? [],
    spotGroupBreakdown: summary.spotGroupBreakdown ?? [],
    contextTagBreakdown: summary.contextTagBreakdown ?? [],
    cleanReasonBreakdown: summary.cleanReasonBreakdown ?? [],
  });
}

export function subscribeSurveyRecords(
  uid: string,
  isAdmin: boolean,
  onData: (records: SavedSurveyRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'surveyRecords';
  const q = isAdmin
    ? query(collection(db, path), limit(80))
    : query(collection(db, path), where('userId', '==', uid), limit(60));

  return onSnapshot(
    q,
    (snapshot) => {
      const records: SavedSurveyRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          if (!data.planSnapshot || !data.biasSnapshot || !data.inquirySummary) {
            return null;
          }
          return {
            id: d.id,
            areaGroupId: String(data.areaGroupId),
            roundNumber: Math.max(1, Math.round(Number(data.roundNumber) || 1)),
            title: String(data.title ?? 'フィールド調査'),
            conductedAt: toIsoString(data.conductedAt),
            durationMinutes: Math.max(1, Math.round(Number(data.durationMinutes) || 1)),
            walkedMeters: Math.max(0, Math.round(Number(data.walkedMeters) || 0)),
            participantNames: Array.isArray(data.participantNames)
              ? data.participantNames.map((n: unknown) => String(n))
              : ['調査員'],
            isTeamSurvey: Boolean(data.isTeamSurvey),
            roomCode: typeof data.roomCode === 'string' ? data.roomCode : undefined,
            planSnapshot: data.planSnapshot,
            biasSnapshot: data.biasSnapshot,
            matchedReports: Array.isArray(data.matchedReports) ? data.matchedReports : [],
            inquirySummary: data.inquirySummary,
            updatedAt: toIsoString(data.updatedAt),
          } as SavedSurveyRecord;
        })
        .filter((item): item is SavedSurveyRecord => item !== null);
      records.sort((a, b) => b.conductedAt.localeCompare(a.conductedAt));
      onData(records);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    },
  );
}

export async function createCloudSurveyRecord(
  uid: string,
  record: SavedSurveyRecord,
): Promise<void> {
  const safeId = sanitizeSafeId(record.id, 128) ?? `surv-${Date.now()}`;
  const path = `surveyRecords/${safeId}`;
  try {
    const cleanParticipants = (record.participantNames ?? [])
      .map((n) => String(n).trim().slice(0, 60))
      .filter((n) => n.length > 0)
      .slice(0, 20);
    const payload: Record<string, unknown> = {
      userId: uid,
      areaGroupId: sanitizeSafeId(record.areaGroupId, 64) ?? `area-grp-${Date.now().toString(36)}`,
      roundNumber: Math.max(1, Math.min(1000, Math.round(record.roundNumber || 1))),
      title: (record.title.trim() || 'フィールド調査').slice(0, 120),
      conductedAt: record.conductedAt.slice(0, 40),
      durationMinutes: Math.max(1, Math.min(1440, Math.round(record.durationMinutes || 1))),
      walkedMeters: Math.max(0, Math.min(200000, Math.round(record.walkedMeters || 0))),
      participantNames: cleanParticipants.length > 0 ? cleanParticipants : ['調査員'],
      isTeamSurvey: Boolean(record.isTeamSurvey),
      planSnapshot: stripUndefinedDeep({
        ...record.planSnapshot,
        segments: (record.planSnapshot.segments ?? []).slice(0, 90),
      }),
      biasSnapshot: stripUndefinedDeep(record.biasSnapshot),
      matchedReports: stripUndefinedDeep((record.matchedReports ?? []).slice(0, 300)),
      inquirySummary: sanitizeInquirySummaryForCloud(record.inquirySummary),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (record.roomCode && /^[A-Z0-9]{6}$/.test(record.roomCode)) {
      payload.roomCode = record.roomCode;
    }
    await setDoc(doc(db, 'surveyRecords', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudSurveyRecord(
  recordId: string,
  updates: { title: string; inquirySummary: InquirySummaryDraft },
): Promise<void> {
  const path = `surveyRecords/${recordId}`;
  try {
    await updateDoc(doc(db, 'surveyRecords', recordId), {
      title: (updates.title.trim() || 'フィールド調査').slice(0, 120),
      inquirySummary: sanitizeInquirySummaryForCloud(updates.inquirySummary),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudSurveyRecord(recordId: string): Promise<void> {
  const path = `surveyRecords/${recordId}`;
  try {
    await deleteDoc(doc(db, 'surveyRecords', recordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function parseWalkedTrackDoc(id: string, data: Record<string, unknown>): WalkedTrack | null {
  const rawPoints = Array.isArray(data.points)
    ? (data.points as Partial<SerializedWalkedPoint>[])
    : [];
  const strokes = hydrateStrokesFromFirestore(rawPoints);
  if (strokes.length === 0) return null;

  return {
    id,
    userId: String(data.userId ?? ''),
    recorderDisplayName: String(data.recorderDisplayName ?? '調査員'),
    title: String(data.title ?? '歩いた記録'),
    startedAt: toIsoString(data.startedAt),
    endedAt: toIsoString(data.endedAt),
    durationMinutes: Math.max(0, Math.round(Number(data.durationMinutes) || 0)),
    distanceMeters: Math.max(0, Math.round(Number(data.distanceMeters) || 0)),
    recordMode:
      data.recordMode === 'manual' || data.recordMode === 'mixed' ? data.recordMode : 'gps',
    visibility: data.visibility === 'private' ? 'private' : 'shared',
    strokes,
    notes: typeof data.notes === 'string' && data.notes.trim() ? data.notes : undefined,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
    source: 'cloud',
  };
}

export function subscribeWalkedTracks(
  uid: string,
  isAdmin: boolean,
  onData: (tracks: WalkedTrack[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'walkedTracks';
  let sharedItems: WalkedTrack[] = [];
  let ownItems: WalkedTrack[] = [];

  const emitMerged = () => {
    const byId = new Map<string, WalkedTrack>();
    for (const t of sharedItems) byId.set(t.id, t);
    for (const t of ownItems) byId.set(t.id, t);
    const merged = Array.from(byId.values()).sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
    onData(merged);
  };

  if (isAdmin) {
    const qAll = query(collection(db, path), limit(180));
    return onSnapshot(
      qAll,
      (snap) => {
        sharedItems = snap.docs
          .map((d) => parseWalkedTrackDoc(d.id, d.data() as Record<string, unknown>))
          .filter((item): item is WalkedTrack => item !== null);
        emitMerged();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          if (onError && wrapped instanceof Error) onError(wrapped);
        }
      },
    );
  }

  const qShared = query(collection(db, path), where('visibility', '==', 'shared'), limit(120));
  const qOwn = query(collection(db, path), where('userId', '==', uid), limit(80));

  const unsubShared = onSnapshot(
    qShared,
    (snap) => {
      sharedItems = snap.docs
        .map((d) => parseWalkedTrackDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item): item is WalkedTrack => item !== null);
      emitMerged();
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    },
  );

  const unsubOwn = onSnapshot(
    qOwn,
    (snap) => {
      ownItems = snap.docs
        .map((d) => parseWalkedTrackDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item): item is WalkedTrack => item !== null);
      emitMerged();
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    },
  );

  return () => {
    unsubShared();
    unsubOwn();
  };
}

export async function createCloudWalkedTrack(uid: string, track: WalkedTrack): Promise<void> {
  const safeId = sanitizeSafeId(track.id, 128) ?? `track-${Date.now()}`;
  const path = `walkedTracks/${safeId}`;
  const points = flattenStrokesForFirestore(track.strokes);
  if (points.length < 2) return;

  try {
    const payload: Record<string, unknown> = {
      userId: uid,
      recorderDisplayName: (track.recorderDisplayName.trim() || '調査員').slice(0, 60),
      title: (track.title.trim() || '調査ルート').slice(0, 80),
      startedAt: track.startedAt.slice(0, 40),
      endedAt: track.endedAt.slice(0, 40),
      durationMinutes: Math.max(0, Math.min(1440, Math.round(track.durationMinutes || 0))),
      distanceMeters: Math.max(0, Math.min(200000, Math.round(track.distanceMeters || 0))),
      recordMode: track.recordMode,
      visibility: track.visibility === 'private' ? 'private' : 'shared',
      points,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (track.notes && track.notes.trim()) {
      payload.notes = track.notes.trim().slice(0, 300);
    }
    await setDoc(doc(db, 'walkedTracks', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudWalkedTrack(
  trackId: string,
  updates: {
    title?: string;
    notes?: string;
    visibility?: 'shared' | 'private';
  },
): Promise<void> {
  const path = `walkedTracks/${trackId}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof updates.title === 'string') {
      payload.title = (updates.title.trim() || '調査ルート').slice(0, 80);
    }
    if (typeof updates.notes === 'string') {
      payload.notes = updates.notes.trim().slice(0, 300);
    }
    if (updates.visibility === 'shared' || updates.visibility === 'private') {
      payload.visibility = updates.visibility;
    }
    await updateDoc(doc(db, 'walkedTracks', trackId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudWalkedTrack(trackId: string): Promise<void> {
  const path = `walkedTracks/${trackId}`;
  try {
    await deleteDoc(doc(db, 'walkedTracks', trackId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function parseActiveSurveyDoc(
  id: string,
  data: Record<string, unknown>,
): ActiveSurveyPresence | null {
  const lat = Number(data.latitude);
  const lng = Number(data.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (data.status !== 'active') return null;

  const rawTrail = Array.isArray(data.recentTrail) ? data.recentTrail : [];
  const recentTrail: WalkedLatLng[] = [];
  for (const item of rawTrail.slice(-MAX_ACTIVE_SURVEY_TRAIL_POINTS)) {
    const obj = item as Partial<WalkedLatLng>;
    const pLat = Number(obj?.lat);
    const pLng = Number(obj?.lng);
    if (Number.isFinite(pLat) && Number.isFinite(pLng)) {
      recentTrail.push({ lat: roundCoord(pLat), lng: roundCoord(pLng) });
    }
  }
  if (recentTrail.length === 0) {
    recentTrail.push({ lat: roundCoord(lat), lng: roundCoord(lng) });
  }

  return {
    userId: String(data.userId ?? id),
    displayName: String(data.displayName ?? '調査員'),
    status: 'active',
    latitude: roundCoord(lat),
    longitude: roundCoord(lng),
    recentTrail,
    startedAt: toIsoString(data.startedAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function subscribeActiveSurveys(
  onData: (surveys: ActiveSurveyPresence[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'activeSurveys';
  const qActive = query(collection(db, path), where('status', '==', 'active'), limit(40));

  return onSnapshot(
    qActive,
    (snap) => {
      const items = snap.docs
        .map((d) => parseActiveSurveyDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item): item is ActiveSurveyPresence => item !== null);
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    },
  );
}

export async function upsertActiveSurvey(
  uid: string,
  input: {
    displayName: string;
    latitude: number;
    longitude: number;
    recentTrail: WalkedLatLng[];
    startedAt: string;
  },
): Promise<void> {
  if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude)) return;
  const lat = Math.max(-90, Math.min(90, roundCoord(input.latitude)));
  const lng = Math.max(-180, Math.min(180, roundCoord(input.longitude)));
  const safeTrail = input.recentTrail
    .filter((pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lng))
    .slice(-MAX_ACTIVE_SURVEY_TRAIL_POINTS)
    .map((pt) => ({
      lat: Math.max(-90, Math.min(90, roundCoord(pt.lat))),
      lng: Math.max(-180, Math.min(180, roundCoord(pt.lng))),
    }));
  if (safeTrail.length === 0) {
    safeTrail.push({ lat, lng });
  }

  const path = `activeSurveys/${uid}`;
  try {
    await setDoc(doc(db, 'activeSurveys', uid), {
      userId: uid,
      displayName: (input.displayName.trim() || '調査員').slice(0, 60),
      status: 'active',
      latitude: lat,
      longitude: lng,
      recentTrail: safeTrail,
      startedAt: (input.startedAt || new Date().toISOString()).slice(0, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function clearActiveSurvey(uid: string): Promise<void> {
  const path = `activeSurveys/${uid}`;
  try {
    await deleteDoc(doc(db, 'activeSurveys', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
