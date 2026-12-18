const DB_NAME = 'machitrace_photos_v1';
const STORE_NAME = 'photos';
const DB_VERSION = 1;

export const LOCAL_PHOTO_PREFIX = 'local-photo://';

const objectUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;

export function isLocalPhotoRef(url?: string | null): boolean {
  return typeof url === 'string' && url.startsWith(LOCAL_PHOTO_PREFIX);
}

function getPhotoIdFromRef(photoRef: string): string {
  return photoRef.slice(LOCAL_PHOTO_PREFIX.length);
}

function openPhotoDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open photo store'));
    };
  });
  return dbPromise;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to encode photo fallback'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Persists a compressed photo Blob in IndexedDB so photos survive page reloads
 * and scale cleanly to dozens of bulk-registered photos without exceeding localStorage limits.
 * Returns a lightweight `local-photo://<id>` reference string.
 */
export async function saveLocalPhoto(photoId: string, blob: Blob): Promise<string> {
  const ref = `${LOCAL_PHOTO_PREFIX}${photoId}`;
  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, photoId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save photo'));
    });

    const prevUrl = objectUrlCache.get(ref);
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    objectUrlCache.set(ref, URL.createObjectURL(blob));
    return ref;
  } catch {
    // Graceful fallback when IndexedDB is restricted (e.g., strict private browsing)
    return blobToDataUrl(blob);
  }
}

/**
 * Resolves a `local-photo://<id>` reference into an object URL usable by <img>.
 * Caches object URLs in memory for instant zero-flicker re-renders.
 */
export async function loadLocalPhotoUrl(photoRef: string): Promise<string | null> {
  if (!isLocalPhotoRef(photoRef)) return photoRef;
  const cached = objectUrlCache.get(photoRef);
  if (cached) return cached;

  try {
    const db = await openPhotoDb();
    const id = getPhotoIdFromRef(photoRef);
    const blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result as Blob | undefined);
      req.onerror = () => reject(req.error ?? new Error('Failed to read photo'));
    });

    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    objectUrlCache.set(photoRef, url);
    return url;
  } catch {
    return null;
  }
}

export async function deleteLocalPhoto(photoRef?: string | null): Promise<void> {
  if (!isLocalPhotoRef(photoRef) || !photoRef) return;
  const cached = objectUrlCache.get(photoRef);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(photoRef);
  }
  try {
    const db = await openPhotoDb();
    const id = getPhotoIdFromRef(photoRef);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete photo'));
    });
  } catch {
    // Ignore storage cleanup errors
  }
}
