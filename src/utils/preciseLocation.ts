import { haversineWalkMeters, roundCoord, type WalkedLatLng } from './walkedTracks';

export type LocationPrecisionQuality = 'high' | 'medium' | 'low';
export type ReportLocationSource = 'gps' | 'exif' | 'manual' | 'default';

export interface GpsSample {
  lat: number;
  lng: number;
  accuracyMeters: number;
  timestampMs: number;
}

export interface PreciseLocationResult {
  lat: number;
  lng: number;
  accuracyMeters: number;
  quality: LocationPrecisionQuality;
  sampleCount: number;
}

export interface AcquirePreciseGpsOptions {
  /** Target horizontal accuracy in meters to finish early (default: 12m). */
  targetAccuracyMeters?: number;
  /** Maximum time to wait for GPS convergence in ms (default: 6500ms). */
  maxWaitMs?: number;
  /** Maximum acceptable accuracy before warning/refining (default: 35m). */
  goodEnoughAfterMs?: number;
  /** Abort signal to cancel watching cleanly on unmount or re-trigger. */
  signal?: AbortSignal;
  /** Live progress callback as better GPS fixes arrive. */
  onProgress?: (currentBest: PreciseLocationResult) => void;
}

export const HIGH_PRECISION_METERS = 15;
export const MEDIUM_PRECISION_METERS = 40;
export const MAX_PLAUSIBLE_GPS_ACCURACY_METERS = 5000;

export function classifyLocationPrecision(accuracyMeters: number | null | undefined): LocationPrecisionQuality {
  if (typeof accuracyMeters !== 'number' || !Number.isFinite(accuracyMeters) || accuracyMeters <= 0) {
    return 'medium';
  }
  if (accuracyMeters <= HIGH_PRECISION_METERS) return 'high';
  if (accuracyMeters <= MEDIUM_PRECISION_METERS) return 'medium';
  return 'low';
}

export function formatLocationAccuracyLabel(
  accuracyMeters: number | null | undefined,
  source: ReportLocationSource,
): string {
  if (source === 'manual') {
    return '地図で位置を指定済';
  }
  if (source === 'exif') {
    if (typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 0) {
      return `写真の撮影位置（±${Math.max(1, Math.round(accuracyMeters))}m）`;
    }
    return '写真の撮影位置を反映';
  }
  if (source === 'default') {
    return '仮の基準位置（現在地取得または地図タップ推奨）';
  }
  if (typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 0) {
    const rounded = Math.max(1, Math.round(accuracyMeters));
    const q = classifyLocationPrecision(rounded);
    if (q === 'high') return `高精度GPS（±${rounded}m）`;
    if (q === 'medium') return `現在地GPS（±${rounded}m）`;
    return `GPS誤差大きめ（±${rounded}m · 地図微調整推奨）`;
  }
  return '現在地GPSを取得済';
}

/**
 * Selects and refines the most accurate coordinate from a burst of raw GPS readings.
 * - Filters out invalid coordinates and implausibly huge cell-tower fixes when better fixes exist.
 * - Combines tight, high-accuracy readings near the best fix via inverse-variance weighting (1 / sigma^2)
 *   to suppress single-sample multipath jitter while staying anchored to the sharpest reading.
 */
export function selectBestGpsEstimate(samples: readonly GpsSample[]): PreciseLocationResult | null {
  const valid = samples.filter(
    (s) =>
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lng) &&
      s.lat >= -90 &&
      s.lat <= 90 &&
      s.lng >= -180 &&
      s.lng <= 180 &&
      !(s.lat === 0 && s.lng === 0) &&
      Number.isFinite(s.accuracyMeters) &&
      s.accuracyMeters > 0 &&
      s.accuracyMeters <= MAX_PLAUSIBLE_GPS_ACCURACY_METERS,
  );
  if (valid.length === 0) return null;

  // Sort by sharpest accuracy first; break near-ties by most recent timestamp
  const sorted = [...valid].sort((a, b) => {
    if (Math.abs(a.accuracyMeters - b.accuracyMeters) > 1.5) {
      return a.accuracyMeters - b.accuracyMeters;
    }
    return b.timestampMs - a.timestampMs;
  });

  const anchor = sorted[0];
  // Only average readings that are nearly as accurate as the best fix AND spatially consistent with it
  const maxAllowedAccuracy = Math.max(anchor.accuracyMeters * 1.6, anchor.accuracyMeters + 6);
  const maxClusterRadius = Math.max(18, anchor.accuracyMeters * 1.8);

  const cluster = sorted.filter((s) => {
    if (s.accuracyMeters > maxAllowedAccuracy) return false;
    const dist = haversineWalkMeters({ lat: anchor.lat, lng: anchor.lng }, { lat: s.lat, lng: s.lng });
    return dist <= maxClusterRadius;
  });

  if (cluster.length <= 1) {
    const acc = Math.max(1, Math.round(anchor.accuracyMeters));
    return {
      lat: roundCoord(anchor.lat),
      lng: roundCoord(anchor.lng),
      accuracyMeters: acc,
      quality: classifyLocationPrecision(acc),
      sampleCount: valid.length,
    };
  }

  let weightSum = 0;
  let latSum = 0;
  let lngSum = 0;
  for (const s of cluster) {
    const sigma = Math.max(2, s.accuracyMeters);
    const w = 1 / (sigma * sigma);
    weightSum += w;
    latSum += s.lat * w;
    lngSum += s.lng * w;
  }

  const combinedAcc = Math.max(1, Math.round(anchor.accuracyMeters));
  return {
    lat: roundCoord(latSum / weightSum),
    lng: roundCoord(lngSum / weightSum),
    accuracyMeters: combinedAcc,
    quality: classifyLocationPrecision(combinedAcc),
    sampleCount: valid.length,
  };
}

/**
 * Acquires a high-precision GPS fix using `watchPosition` with `maximumAge: 0`
 * so smartphones warm up past stale Wi-Fi / cell-tower fixes before locking.
 * Resolves immediately once `targetAccuracyMeters` is achieved, or returns the
 * best refined reading when `maxWaitMs` elapses.
 */
export function acquirePreciseGpsPosition(
  options: AcquirePreciseGpsOptions = {},
): Promise<PreciseLocationResult> {
  const {
    targetAccuracyMeters = 12,
    maxWaitMs = 6500,
    goodEnoughAfterMs = 2800,
    signal,
    onProgress,
  } = options;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('GPS非対応のブラウザです'));
      return;
    }

    const samples: GpsSample[] = [];
    const startedAt = Date.now();
    let settled = false;
    let watchId: number | null = null;
    let maxTimer: number | null = null;
    let earlyTimer: number | null = null;

    const cleanup = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      if (maxTimer !== null) {
        window.clearTimeout(maxTimer);
        maxTimer = null;
      }
      if (earlyTimer !== null) {
        window.clearTimeout(earlyTimer);
        earlyTimer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };

    const finishWithBest = (fallbackErr?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      const best = selectBestGpsEstimate(samples);
      if (best) {
        resolve(best);
      } else {
        reject(fallbackErr ?? new Error('現在地を取得できませんでした'));
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    maxTimer = window.setTimeout(() => {
      finishWithBest(new Error('現在地の取得がタイムアウトしました'));
    }, maxWaitMs);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (settled) return;
        const sample: GpsSample = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters:
            Number.isFinite(pos.coords.accuracy) && pos.coords.accuracy > 0
              ? pos.coords.accuracy
              : 100,
          timestampMs: pos.timestamp || Date.now(),
        };
        samples.push(sample);

        const best = selectBestGpsEstimate(samples);
        if (!best) return;
        onProgress?.(best);

        const elapsed = Date.now() - startedAt;
        // Finish quickly once we achieve high-precision lock with at least 2 readings (or sub-8m lock)
        if (
          best.accuracyMeters <= 8 ||
          (best.accuracyMeters <= targetAccuracyMeters && samples.length >= 2)
        ) {
          finishWithBest();
          return;
        }

        // If we already have a decent fix (<= 22m) and waited >= goodEnoughAfterMs, finish smoothly
        if (best.accuracyMeters <= 22 && elapsed >= goodEnoughAfterMs) {
          finishWithBest();
          return;
        }

        // Schedule a gentle early-settle check once we have at least one good fix
        if (best.accuracyMeters <= 22 && earlyTimer === null) {
          const remaining = Math.max(300, goodEnoughAfterMs - elapsed);
          earlyTimer = window.setTimeout(() => {
            const latest = selectBestGpsEstimate(samples);
            if (latest && latest.accuracyMeters <= 22) {
              finishWithBest();
            }
          }, remaining);
        }
      },
      (err) => {
        if (settled) return;
        // Permission denied: abort immediately
        if (err.code === err.PERMISSION_DENIED) {
          finishWithBest(new Error('位置情報の利用が許可されていません'));
          return;
        }
        // If we already collected at least one sample, resolve with it instead of failing
        if (samples.length > 0) {
          finishWithBest();
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: Math.max(4000, maxWaitMs),
      },
    );
  });
}

export function isSameCoordinate(a: WalkedLatLng, b: WalkedLatLng, epsilonDeg = 0.000002): boolean {
  return Math.abs(a.lat - b.lat) <= epsilonDeg && Math.abs(a.lng - b.lng) <= epsilonDeg;
}
