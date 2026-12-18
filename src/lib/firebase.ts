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
import type { LitterReport, SurveyArea, SurveySession, UserProfile } from '../types/litter';
import { generateAnonymousId } from '../utils/litterAnalytics';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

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

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const userPath = `users/${user.uid}`;
  const isBootstrapAdmin =
    Boolean(user.emailVerified) && user.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL;

  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (snap.exists()) {
      const data = snap.data();
      if (user.email) {
        await setDoc(doc(db, 'users', user.uid, 'private', 'account'), {
          email: user.email.slice(0, 200),
          updatedAt: serverTimestamp(),
        });
      }
      return {
        uid: user.uid,
        displayName: String(data.displayName ?? user.displayName ?? '調査参加者'),
        anonymousId: String(data.anonymousId ?? generateAnonymousId(user.uid)),
        role: isBootstrapAdmin ? 'admin' : data.role === 'admin' ? 'admin' : 'participant',
        email: user.email ?? undefined,
        createdAt: toIsoString(data.createdAt),
      };
    }

    const displayName = (user.displayName || '調査参加者').trim().slice(0, 60);
    const anonymousId = generateAnonymousId(user.uid);
    const role = isBootstrapAdmin ? 'admin' : 'participant';

    await setDoc(doc(db, 'users', user.uid), {
      uid: user.uid,
      displayName,
      anonymousId,
      role,
      createdAt: serverTimestamp(),
    });

    if (user.email) {
      await setDoc(doc(db, 'users', user.uid, 'private', 'account'), {
        email: user.email.slice(0, 200),
        updatedAt: serverTimestamp(),
      });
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
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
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

export function subscribeReports(
  isAdmin: boolean,
  onData: (reports: LitterReport[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'reports';
  const q = isAdmin
    ? query(collection(db, path), orderBy('observedAt', 'desc'), limit(250))
    : query(
        collection(db, path),
        where('status', 'in', ['published', 'verified']),
        orderBy('observedAt', 'desc'),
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
          source: 'cloud',
        };
      });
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
    const q = isAdmin
      ? query(collection(db, path), orderBy('startedAt', 'desc'), limit(100))
      : query(
          collection(db, path),
          where('userId', '==', uid),
          orderBy('startedAt', 'desc'),
          limit(100),
        );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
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
