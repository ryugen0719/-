/**
 * Pure SHA-256 exact-duplicate image detection utility.
 * Works identically in modern browsers (Web Crypto API) and Node.js tests.
 */

export async function computeBufferSha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const hashBytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < hashBytes.length; i++) {
    hex += hashBytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  return computeBufferSha256Hex(buf);
}

export interface DuplicateFilterResult<T> {
  unique: T[];
  duplicateWithinBatch: number;
  duplicateExisting: number;
  totalDuplicates: number;
}

/**
 * Filters out exact-duplicate files by SHA-256 hash against both:
 * 1) already-known hashes (items currently in queue + previously saved reports)
 * 2) earlier files inside the same incoming batch
 */
export function filterDuplicateHashedFiles<T extends { hash: string }>(
  incoming: readonly T[],
  existingHashes: ReadonlySet<string>,
): DuplicateFilterResult<T> {
  const seenInBatch = new Set<string>();
  const unique: T[] = [];
  let duplicateWithinBatch = 0;
  let duplicateExisting = 0;

  for (const entry of incoming) {
    const normalized = entry.hash.trim().toLowerCase();
    if (!normalized) {
      unique.push(entry);
      continue;
    }
    if (existingHashes.has(normalized)) {
      duplicateExisting += 1;
      continue;
    }
    if (seenInBatch.has(normalized)) {
      duplicateWithinBatch += 1;
      continue;
    }
    seenInBatch.add(normalized);
    unique.push(entry);
  }

  return {
    unique,
    duplicateWithinBatch,
    duplicateExisting,
    totalDuplicates: duplicateWithinBatch + duplicateExisting,
  };
}

export function formatDuplicateNotice(result: {
  duplicateWithinBatch: number;
  duplicateExisting: number;
  totalDuplicates: number;
}): string | null {
  if (result.totalDuplicates <= 0) return null;
  const parts: string[] = [];
  if (result.duplicateExisting > 0) {
    parts.push(`登録済み・追加済みと一致 ${result.duplicateExisting}枚`);
  }
  if (result.duplicateWithinBatch > 0) {
    parts.push(`選択内の重複 ${result.duplicateWithinBatch}枚`);
  }
  return `全く同じ画像 ${result.totalDuplicates}枚を自動で除外しました（${parts.join(' / ')}）。`;
}
