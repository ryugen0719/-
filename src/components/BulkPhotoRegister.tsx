import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  BarChart3,
  Camera,
  CheckCircle2,
  Clock,
  Edit3,
  Images,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  RotateCcw,
  Save,
  ShieldAlert,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  CATEGORY_META,
  CONDITION_LABELS,
  ENVIRONMENT_META,
  MICRO_SPOT_META,
  QUANTITY_META,
  SHOT_SCALE_META,
  SPOT_GROUP_META,
  type EnvironmentType,
  type LitterCategory,
  type LitterReport,
  type MicroSpotType,
  type NavTab,
  type QuantityLevel,
  type ShotScale,
  type SurveyArea,
} from '../types/litter';
import { compressSurveyPhoto, isLikelyImageFile } from '../utils/imageCompressor';
import { classifyLitterPhotoBlob } from '../utils/aiClassifyClient';
import { findNearestSurveyArea } from '../utils/litterAnalytics';
import {
  computeBlobSha256Hex,
  filterDuplicateHashedFiles,
  formatDuplicateNotice,
} from '../utils/photoDedupe';
import {
  MAX_BATCH_PHOTOS,
  RECOMMENDED_BATCH_PHOTOS,
  applyClassificationToItem,
  applyRunnerUpToItem,
  clampIncomingFiles,
  createQueuedBatchItem,
  getSavableItems,
  isItemSavable,
  summarizeBatchQueue,
  updateItemDraft,
  type BatchEditableField,
  type BatchPhotoDraft,
  type BatchPhotoItem,
} from '../utils/batchPhotoQueue';
import {
  acquirePreciseGpsPosition,
  classifyLocationPrecision,
  formatLocationAccuracyLabel,
  type ReportLocationSource,
} from '../utils/preciseLocation';
import { CategoryIcon } from './CategoryIcon';
import { ReportImage } from './ReportImage';
import { BatchItemEditor } from './BatchItemEditor';

export interface BatchRegisterSubmitItem {
  latitude: number;
  longitude: number;
  category: LitterCategory;
  subCategory?: string;
  count: number | null;
  quantityLevel: QuantityLevel;
  shotScale?: ShotScale;
  countType: BatchPhotoDraft['countType'];
  condition: BatchPhotoDraft['condition'];
  environment: EnvironmentType;
  spotType: MicroSpotType;
  areaId: string;
  comment: string;
  observedAt: string;
  nearDrain?: boolean;
  hasTrashBin?: boolean;
  hasShrubs?: boolean;
  hasFence?: boolean;
  photoHash?: string;
  photoBlob?: Blob | null;
  photoPreviewUrl?: string | null;
}

interface BulkPhotoRegisterProps {
  areas: SurveyArea[];
  initialLocation: { lat: number; lng: number } | null;
  existingPhotoHashes?: ReadonlySet<string>;
  onSubmitBatch: (
    items: BatchRegisterSubmitItem[],
    onProgress?: (saved: number, total: number) => void,
  ) => Promise<LitterReport[]>;
  onUndoReport?: (reportId: string) => Promise<void>;
  onNavigateTab?: (tab: NavTab) => void;
}

const SHORT_CONDITION_LABELS: Record<string, string> = {
  scattered: '散乱',
  concentrated: '集中',
  piled: '堆積',
};

const INITIAL_VISIBLE_ROWS = 20;
const AI_CONCURRENCY = 3;

function getFieldLabel(field: BatchEditableField, value: string): string {
  if (field === 'category') {
    return CATEGORY_META[value as keyof typeof CATEGORY_META]?.label ?? value;
  }
  if (field === 'spotType') {
    return MICRO_SPOT_META[value as keyof typeof MICRO_SPOT_META]?.label ?? value;
  }
  if (field === 'quantityLevel') {
    return QUANTITY_META[value as keyof typeof QUANTITY_META]?.label ?? value;
  }
  if (field === 'environment') {
    return ENVIRONMENT_META[value as keyof typeof ENVIRONMENT_META]?.label ?? value;
  }
  return CONDITION_LABELS[value as keyof typeof CONDITION_LABELS] ?? value;
}

function revokeItemUrls(item: BatchPhotoItem) {
  if (item.photoPreviewUrl && item.photoPreviewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(item.photoPreviewUrl);
  }
  if (
    item.thumbnailUrl &&
    item.thumbnailUrl !== item.photoPreviewUrl &&
    item.thumbnailUrl.startsWith('blob:')
  ) {
    URL.revokeObjectURL(item.thumbnailUrl);
  }
}

async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function BulkPhotoRegister({
  areas,
  initialLocation,
  existingPhotoHashes,
  onSubmitBatch,
  onUndoReport,
  onNavigateTab,
}: BulkPhotoRegisterProps) {
  const [defaultLat, setDefaultLat] = useState<number>(
    initialLocation?.lat ?? areas[0]?.centerLat ?? 35.6895,
  );
  const [defaultLng, setDefaultLng] = useState<number>(
    initialLocation?.lng ?? areas[0]?.centerLng ?? 139.6917,
  );
  const [defaultLocationSource, setDefaultLocationSource] = useState<ReportLocationSource>(
    initialLocation ? 'manual' : 'default',
  );
  const [defaultAccuracyMeters, setDefaultAccuracyMeters] = useState<number | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const [showLocationMap, setShowLocationMap] = useState(false);

  const [items, setItems] = useState<BatchPhotoItem[]>([]);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_ROWS);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [savingBatch, setSavingBatch] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [recentlySaved, setRecentlySaved] = useState<LitterReport[]>([]);
  const [zoomedImage, setZoomedImage] = useState<{ url: string; title: string } | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const gpsAbortRef = useRef<AbortController | null>(null);
  const userLockedDefaultLocRef = useRef<boolean>(Boolean(initialLocation));
  const itemsRef = useRef<BatchPhotoItem[]>([]);
  const defaultLocRef = useRef({
    lat: defaultLat,
    lng: defaultLng,
    source: defaultLocationSource,
    accuracyMeters: defaultAccuracyMeters,
  });
  const areasRef = useRef(areas);

  // Single coordinated worker pool, serialized compression mutex & synchronous removal tracker
  const pendingQueueRef = useRef<Array<{ id: string; file: File; captureOrigin: 'camera' | 'gallery' }>>([]);
  const removedIdsRef = useRef<Set<string>>(new Set());
  const rawFilesRef = useRef<Map<string, { file: File; captureOrigin: 'camera' | 'gallery' }>>(new Map());
  const activeWorkersRef = useRef(0);
  const compressChainRef = useRef<Promise<void>>(Promise.resolve());
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    defaultLocRef.current = {
      lat: defaultLat,
      lng: defaultLng,
      source: defaultLocationSource,
      accuracyMeters: defaultAccuracyMeters,
    };
    areasRef.current = areas;
  }, [defaultLat, defaultLng, defaultLocationSource, defaultAccuracyMeters, areas]);

  // Abort pending work and revoke object URLs on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      gpsAbortRef.current?.abort();
      pendingQueueRef.current = [];
      rawFilesRef.current.clear();
      for (const item of itemsRef.current) {
        revokeItemUrls(item);
      }
    };
  }, []);

  const applyDefaultLocationToPendingItems = (
    nextLat: number,
    nextLng: number,
    nextAccuracyMeters?: number | null,
  ) => {
    const nextArea = findNearestSurveyArea(nextLat, nextLng, areasRef.current);
    setItems((prev) =>
      prev.map((item) =>
        item.draft.locationSource === 'default' && item.status !== 'saved'
          ? {
              ...item,
              draft: {
                ...item.draft,
                latitude: nextLat,
                longitude: nextLng,
                locationAccuracyMeters: nextAccuracyMeters ?? item.draft.locationAccuracyMeters,
                areaId: nextArea?.id ?? item.draft.areaId,
              },
            }
          : item,
      ),
    );
  };

  const runPreciseDefaultGps = (options?: { background?: boolean }) => {
    const background = options?.background ?? false;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!background) {
        setLocationNote('GPS非対応のため地図から指定してください');
        setShowLocationMap(true);
      }
      return;
    }
    gpsAbortRef.current?.abort();
    const ctrl = new AbortController();
    gpsAbortRef.current = ctrl;
    setLocating(true);
    if (!background) {
      setLocationNote('現在地を高精度測位中…');
    }

    void acquirePreciseGpsPosition({
      targetAccuracyMeters: 12,
      maxWaitMs: 6500,
      signal: ctrl.signal,
      onProgress: (progress) => {
        if (ctrl.signal.aborted || (background && userLockedDefaultLocRef.current)) return;
        setDefaultLat(progress.lat);
        setDefaultLng(progress.lng);
        setDefaultLocationSource('gps');
        setDefaultAccuracyMeters(progress.accuracyMeters);
        setLocationNote(`現在地を測位中（±${progress.accuracyMeters}m）…`);
        applyDefaultLocationToPendingItems(progress.lat, progress.lng, progress.accuracyMeters);
      },
    })
      .then((res) => {
        if (ctrl.signal.aborted || (background && userLockedDefaultLocRef.current)) return;
        setDefaultLat(res.lat);
        setDefaultLng(res.lng);
        setDefaultLocationSource('gps');
        setDefaultAccuracyMeters(res.accuracyMeters);
        setLocationNote(null);
        setLocating(false);
        applyDefaultLocationToPendingItems(res.lat, res.lng, res.accuracyMeters);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setLocating(false);
        if (!background) {
          setLocationNote(
            err instanceof Error ? err.message : '現在地を取得できませんでした',
          );
          setShowLocationMap(true);
        } else {
          setLocationNote(null);
        }
      });
  };

  // Auto-acquire high-precision GPS once on mount when no map coordinate was passed
  useEffect(() => {
    if (initialLocation) return;
    runPreciseDefaultGps({ background: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLocation]);

  const nearestArea = useMemo(
    () => findNearestSurveyArea(defaultLat, defaultLng, areas) ?? areas[0],
    [defaultLat, defaultLng, areas],
  );

  useEffect(() => {
    if (!showLocationMap || !mapContainerRef.current || mapRef.current) return;
    const container = mapContainerRef.current;

    const map = L.map(container, {
      center: [defaultLat, defaultLng],
      zoom: 18,
      maxZoom: 19,
      zoomAnimation: false,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      crossOrigin: 'anonymous',
    }).addTo(map);

    const pinIcon = L.divIcon({
      className: '',
      html: `<div style="width:26px;height:26px;border-radius:9999px;background:#0F766E;border:3px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:700;">●</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });

    const marker = L.marker([defaultLat, defaultLng], {
      draggable: true,
      icon: pinIcon,
    }).addTo(map);

    const updatePoint = (lat: number, lng: number) => {
      gpsAbortRef.current?.abort();
      setLocating(false);
      userLockedDefaultLocRef.current = true;
      const rLat = Number(lat.toFixed(6));
      const rLng = Number(lng.toFixed(6));
      setDefaultLat(rLat);
      setDefaultLng(rLng);
      setDefaultLocationSource('manual');
      setDefaultAccuracyMeters(null);
      setLocationNote(null);
      applyDefaultLocationToPendingItems(rLat, rLng, null);
    };

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      updatePoint(pos.lat, pos.lng);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      marker.setLatLng([e.latlng.lat, e.latlng.lng]);
      updatePoint(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;
    markerRef.current = marker;

    const ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    ro.observe(container);
    const rafId = window.requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      accuracyCircleRef.current = null;
      map.stop();
      map.off();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLocationMap]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    marker.setLatLng([defaultLat, defaultLng]);
    if (defaultLocationSource !== 'manual') {
      map.setView([defaultLat, defaultLng], map.getZoom(), {
        animate: false,
      });
    }
    if (accuracyCircleRef.current) {
      accuracyCircleRef.current.remove();
      accuracyCircleRef.current = null;
    }
    if (
      defaultLocationSource !== 'manual' &&
      typeof defaultAccuracyMeters === 'number' &&
      Number.isFinite(defaultAccuracyMeters) &&
      defaultAccuracyMeters > 0
    ) {
      accuracyCircleRef.current = L.circle([defaultLat, defaultLng], {
        radius: Math.min(defaultAccuracyMeters, 500),
        color:
          defaultAccuracyMeters <= 15
            ? '#0F766E'
            : defaultAccuracyMeters <= 40
              ? '#0284C7'
              : '#D97706',
        fillColor:
          defaultAccuracyMeters <= 15
            ? '#14B8A6'
            : defaultAccuracyMeters <= 40
              ? '#38BDF8'
              : '#F59E0B',
        fillOpacity: 0.14,
        weight: 1.5,
        dashArray: '4 4',
        interactive: false,
      }).addTo(map);
    }
  }, [defaultLat, defaultLng, defaultAccuracyMeters, defaultLocationSource, showLocationMap]);

  const handleRefreshGps = () => {
    userLockedDefaultLocRef.current = false;
    runPreciseDefaultGps({ background: false });
  };

  /**
   * Serializes image decode + canvas compression one-at-a-time so the browser
   * main thread never stalls even when 50 high-resolution photos are queued.
   */
  const compressSerialized = async (file: File, signal: AbortSignal) => {
    let result: Awaited<ReturnType<typeof compressSurveyPhoto>> | null = null;
    const prev = compressChainRef.current;
    let release!: () => void;
    compressChainRef.current = new Promise<void>((r) => {
      release = r;
    });
    await prev;
    try {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      result = await compressSurveyPhoto(file);
    } finally {
      release();
    }
    return result!;
  };

  const classifyWithRateLimitRetry = async (blob: Blob, signal: AbortSignal) => {
    try {
      return await classifyLitterPhotoBlob(blob, signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      const msg = err instanceof Error ? err.message : '';
      // Gentle 1-time backoff retry when large batches briefly hit 429 rate limits
      if (msg.includes('利用上限') || msg.includes('429')) {
        await sleepAbortable(2500, signal);
        return classifyLitterPhotoBlob(blob, signal);
      }
      throw err;
    }
  };

  const processSingleTask = async (
    itemId: string,
    file: File,
    captureOrigin: 'camera' | 'gallery',
    signal: AbortSignal,
  ) => {
    // Skip only if explicitly aborted or removed by user (immune to React commit timing)
    if (signal.aborted || removedIdsRef.current.has(itemId)) return;

    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId ? { ...it, status: 'compressing', errorMessage: null } : it,
      ),
    );

    let compressedBlob: Blob;
    let needsCameraGpsStamp = false;
    try {
      const compressed = await compressSerialized(file, signal);
      if (signal.aborted || removedIdsRef.current.has(itemId)) {
        URL.revokeObjectURL(compressed.previewUrl);
        if (compressed.thumbnailUrl !== compressed.previewUrl) {
          URL.revokeObjectURL(compressed.thumbnailUrl);
        }
        return;
      }
      compressedBlob = compressed.blob;
      rawFilesRef.current.delete(itemId);
      needsCameraGpsStamp = captureOrigin === 'camera' && !compressed.exifLocation;

      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== itemId) return it;
          const exifLoc = compressed.exifLocation;
          const nextLat = exifLoc ? Number(exifLoc.lat.toFixed(6)) : it.draft.latitude;
          const nextLng = exifLoc ? Number(exifLoc.lng.toFixed(6)) : it.draft.longitude;
          const exifArea = exifLoc
            ? findNearestSurveyArea(nextLat, nextLng, areasRef.current)
            : null;
          return {
            ...it,
            status: 'classifying',
            photoBlob: compressed.blob,
            photoPreviewUrl: compressed.previewUrl,
            thumbnailUrl: compressed.thumbnailUrl,
            photoSizeKb: compressed.sizeKb,
            draft: {
              ...it.draft,
              latitude: nextLat,
              longitude: nextLng,
              locationSource: exifLoc ? 'exif' : it.draft.locationSource,
              locationAccuracyMeters: exifLoc
                ? (exifLoc.accuracyMeters ?? null)
                : it.draft.locationAccuracyMeters,
              areaId: exifArea?.id ?? it.draft.areaId,
              observedAt: compressed.exifCapturedAt ?? it.draft.observedAt,
            },
          };
        }),
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : '画像の読み込みに失敗しました。';
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId ? { ...it, status: 'error', errorMessage: msg } : it,
        ),
      );
      return;
    }

    // Mobile browsers strip EXIF GPS on direct camera capture; acquire fresh GPS per shot in parallel with AI!
    const cameraGpsPromise =
      needsCameraGpsStamp && typeof navigator !== 'undefined' && navigator.geolocation
        ? acquirePreciseGpsPosition({
            targetAccuracyMeters: 12,
            maxWaitMs: 4500,
            goodEnoughAfterMs: 2200,
            signal,
          })
            .then((gps) => {
              if (signal.aborted || removedIdsRef.current.has(itemId)) return;
              const gpsArea = findNearestSurveyArea(gps.lat, gps.lng, areasRef.current);
              setItems((prev) =>
                prev.map((it) =>
                  it.id === itemId && it.draft.locationSource !== 'manual'
                    ? {
                        ...it,
                        draft: {
                          ...it.draft,
                          latitude: gps.lat,
                          longitude: gps.lng,
                          locationSource: 'gps',
                          locationAccuracyMeters: gps.accuracyMeters,
                          areaId: gpsArea?.id ?? it.draft.areaId,
                        },
                      }
                    : it,
                ),
              );
              if (!userLockedDefaultLocRef.current) {
                setDefaultLat(gps.lat);
                setDefaultLng(gps.lng);
                setDefaultLocationSource('gps');
                setDefaultAccuracyMeters(gps.accuracyMeters);
              }
            })
            .catch(() => {
              // Keep existing default coordinate gracefully if GPS is unavailable
            })
        : Promise.resolve();

    try {
      const [classification] = await Promise.all([
        classifyWithRateLimitRetry(compressedBlob, signal),
        cameraGpsPromise,
      ]);
      if (signal.aborted || removedIdsRef.current.has(itemId)) return;
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId ? applyClassificationToItem(it, classification) : it,
        ),
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg =
        err instanceof Error
          ? err.message
          : 'AI分析に失敗しました。「再分析」または「編集」から手動設定できます。';
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId ? { ...it, status: 'error', errorMessage: msg } : it,
        ),
      );
    }
  };

  const pumpWorkers = () => {
    if (!abortControllerRef.current || abortControllerRef.current.signal.aborted) {
      abortControllerRef.current = new AbortController();
    }
    const signal = abortControllerRef.current.signal;

    while (activeWorkersRef.current < AI_CONCURRENCY && pendingQueueRef.current.length > 0) {
      const next = pendingQueueRef.current.shift();
      if (!next) break;
      activeWorkersRef.current += 1;
      void processSingleTask(next.id, next.file, next.captureOrigin, signal).finally(() => {
        activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
        if (!signal.aborted && pendingQueueRef.current.length > 0) {
          pumpWorkers();
        }
      });
    }
  };

  const enqueueFiles = async (
    fileList: FileList | File[],
    captureOrigin: 'camera' | 'gallery' = 'gallery',
  ) => {
    const rawFiles = Array.from(fileList);
    const validFiles = rawFiles.filter((f) => isLikelyImageFile(f));
    if (validFiles.length === 0) {
      if (rawFiles.length > 0) {
        setBatchNotice('画像ファイル（JPEG / PNG / WebP など）を選択してください。');
      }
      return;
    }

    // 1. Compute SHA-256 hashes to exclude exact duplicates within batch, active queue, and saved reports
    const hashedFiles: Array<{ file: File; hash: string }> = [];
    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      let hash = '';
      try {
        hash = await computeBlobSha256Hex(file);
      } catch {
        hash = '';
      }
      hashedFiles.push({ file, hash });
      if ((i + 1) % 10 === 0) {
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    }

    const knownHashes = new Set<string>();
    if (existingPhotoHashes) {
      for (const h of existingPhotoHashes) {
        knownHashes.add(h.toLowerCase());
      }
    }
    for (const queued of itemsRef.current) {
      if (queued.photoHash) {
        knownHashes.add(queued.photoHash.toLowerCase());
      }
    }

    const dedupe = filterDuplicateHashedFiles(hashedFiles, knownHashes);
    const dedupeNotice = formatDuplicateNotice(dedupe);

    const { accepted, overflowCount } = clampIncomingFiles(
      itemsRef.current.length,
      dedupe.unique,
      MAX_BATCH_PHOTOS,
    );

    const notices: string[] = [];
    if (dedupeNotice) notices.push(dedupeNotice);
    if (overflowCount > 0) {
      notices.push(
        accepted.length > 0
          ? `1回の上限は${MAX_BATCH_PHOTOS}枚のため、先頭${accepted.length}枚を追加しました。残りの${overflowCount}枚は登録後に続けて追加できます。`
          : `1回の上限（${MAX_BATCH_PHOTOS}枚）に達しています。現在の分を登録してから次の写真を追加してください。`,
      );
    }
    setBatchNotice(notices.length > 0 ? notices.join(' ') : null);

    if (accepted.length === 0) return;

    setSaveError(null);
    const { lat, lng, accuracyMeters } = defaultLocRef.current;
    const area = findNearestSurveyArea(lat, lng, areasRef.current) ?? areasRef.current[0];
    const nowIso = new Date().toISOString();

    const pairs = accepted.map(({ file, hash }, idx) => {
      const id = `batch-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
      return {
        file,
        item: createQueuedBatchItem({
          id,
          fileName: file.name || `photo-${idx + 1}.jpg`,
          photoHash: hash || undefined,
          defaultLat: lat,
          defaultLng: lng,
          defaultAreaId: area?.id ?? 'area-1',
          defaultAccuracyMeters: accuracyMeters,
          nowIso,
        }),
      };
    });

    const newItems = pairs.map((p) => p.item);
    for (const p of pairs) {
      rawFilesRef.current.set(p.item.id, { file: p.file, captureOrigin });
    }
    itemsRef.current = [...itemsRef.current, ...newItems];
    setItems((prev) => [...prev, ...newItems]);
    pendingQueueRef.current.push(
      ...pairs.map((p) => ({ id: p.item.id, file: p.file, captureOrigin })),
    );
    pumpWorkers();
  };

  const handleStopProcessing = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    pendingQueueRef.current = [];
    setItems((prev) =>
      prev.map((it) =>
        it.status === 'queued' || it.status === 'compressing' || it.status === 'classifying'
          ? {
              ...it,
              status: 'error',
              errorMessage: '分析を中止しました。「再分析」または「編集」から続けられます。',
            }
          : it,
      ),
    );
  };

  const handleRetryClassify = async (item: BatchPhotoItem) => {
    if (!item.photoBlob) {
      const rawEntry = rawFilesRef.current.get(item.id);
      if (!rawEntry) return;
      removedIdsRef.current.delete(item.id);
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, status: 'queued', errorMessage: null } : it,
        ),
      );
      pendingQueueRef.current.push({
        id: item.id,
        file: rawEntry.file,
        captureOrigin: rawEntry.captureOrigin,
      });
      pumpWorkers();
      return;
    }

    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id ? { ...it, status: 'classifying', errorMessage: null } : it,
      ),
    );
    try {
      const result = await classifyLitterPhotoBlob(item.photoBlob);
      if (removedIdsRef.current.has(item.id)) return;
      setItems((prev) =>
        prev.map((it) => (it.id === item.id ? applyClassificationToItem(it, result) : it)),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI再分析に失敗しました。';
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, status: 'error', errorMessage: msg } : it,
        ),
      );
    }
  };

  const handleRemoveItem = (itemId: string) => {
    removedIdsRef.current.add(itemId);
    rawFilesRef.current.delete(itemId);
    pendingQueueRef.current = pendingQueueRef.current.filter((t) => t.id !== itemId);
    itemsRef.current = itemsRef.current.filter((it) => it.id !== itemId);
    setItems((prev) => {
      const target = prev.find((it) => it.id === itemId);
      if (target) revokeItemUrls(target);
      return prev.filter((it) => it.id !== itemId);
    });
  };

  const handleClearQueue = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    pendingQueueRef.current = [];
    for (const item of itemsRef.current) {
      removedIdsRef.current.add(item.id);
      revokeItemUrls(item);
    }
    rawFilesRef.current.clear();
    itemsRef.current = [];
    setItems([]);
    setVisibleLimit(INITIAL_VISIBLE_ROWS);
    setBatchNotice(null);
    setSaveError(null);
  };

  const summary = useMemo(() => summarizeBatchQueue(items), [items]);
  const savableItems = useMemo(() => getSavableItems(items), [items]);
  const completedCount = summary.total - summary.processing;
  const progressPct =
    summary.total > 0 ? Math.round((completedCount / summary.total) * 100) : 0;

  const visibleItems = useMemo(
    () => items.slice(0, visibleLimit),
    [items, visibleLimit],
  );
  const hiddenCount = Math.max(0, items.length - visibleItems.length);

  const handleSaveAll = async () => {
    if (savableItems.length === 0 || savingBatch) return;
    setSavingBatch(true);
    setSaveProgress({ done: 0, total: savableItems.length });
    setSaveError(null);
    try {
      const payloads: BatchRegisterSubmitItem[] = savableItems.map((it) => ({
        latitude: it.draft.latitude,
        longitude: it.draft.longitude,
        category: it.draft.category as LitterCategory,
        subCategory: it.draft.subCategory.trim() || undefined,
        count: it.draft.count,
        quantityLevel: it.draft.quantityLevel as QuantityLevel,
        shotScale: it.draft.shotScale,
        countType: it.draft.countType,
        condition: it.draft.condition,
        environment: it.draft.environment as EnvironmentType,
        spotType: it.draft.spotType as MicroSpotType,
        areaId: it.draft.areaId,
        comment: it.draft.comment.trim(),
        observedAt: it.draft.observedAt,
        nearDrain: it.draft.nearDrain,
        hasTrashBin: it.draft.hasTrashBin,
        hasShrubs: it.draft.hasShrubs,
        hasFence: it.draft.hasFence,
        photoHash: it.photoHash,
        photoBlob: it.includePhoto ? it.photoBlob : null,
        photoPreviewUrl: it.includePhoto ? it.photoPreviewUrl : null,
      }));

      const created = await onSubmitBatch(payloads, (done, total) => {
        setSaveProgress({ done, total });
      });
      const savedIds = new Set(savableItems.map((it) => it.id));
      for (const id of savedIds) {
        removedIdsRef.current.add(id);
        rawFilesRef.current.delete(id);
      }
      itemsRef.current = itemsRef.current.filter((it) => !savedIds.has(it.id));

      setItems((prev) => {
        for (const it of prev) {
          if (savedIds.has(it.id)) revokeItemUrls(it);
        }
        return prev.filter((it) => !savedIds.has(it.id));
      });
      setRecentlySaved((prev) => [...created, ...prev].slice(0, 15));
      setBatchNotice(null);
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : '登録処理中にエラーが発生しました。時間をおいて再度お試しください。',
      );
    } finally {
      setSavingBatch(false);
      setSaveProgress(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Hidden native inputs for multi-select gallery and direct mobile camera */}
      <input
        ref={galleryInputRef}
        id="bulk-photo-gallery-input"
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void enqueueFiles(e.target.files, 'gallery');
          }
          e.target.value = '';
        }}
        className="sr-only"
      />
      <input
        ref={cameraInputRef}
        id="bulk-photo-camera-input"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void enqueueFiles(e.target.files, 'camera');
          }
          e.target.value = '';
        }}
        className="sr-only"
      />

      {/* Compact Default Location Bar */}
      <section className="bg-white border border-slate-200 rounded-2xl px-3.5 sm:px-4 py-2.5 sm:py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 text-xs">
            <div className="font-semibold text-slate-900 truncate">
              {nearestArea?.name ?? '調査エリア'}
            </div>
            <div
              className={`text-[11px] tabular-nums mt-0.5 truncate flex items-center gap-1 ${
                !locating &&
                (defaultLocationSource === 'default' ||
                  (defaultLocationSource === 'gps' &&
                    classifyLocationPrecision(defaultAccuracyMeters) === 'low'))
                  ? 'text-amber-800 font-medium'
                  : 'text-slate-500'
              }`}
            >
              {locating && <Loader2 className="w-3 h-3 animate-spin text-teal-700 shrink-0" />}
              <span className="truncate">
                {locationNote ??
                  formatLocationAccuracyLabel(defaultAccuracyMeters, defaultLocationSource)}
              </span>
              <span className="hidden sm:inline text-slate-400">
                · 写真にGPSがある場合は自動で優先
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRefreshGps}
              disabled={locating}
              className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 active:scale-95 disabled:opacity-60 rounded-xl transition-all whitespace-nowrap"
            >
              {locating ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <LocateFixed className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{locating ? '測位中…' : '現在地'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLocationMap((v) => !v)}
              className="inline-flex items-center justify-center gap-1 px-3 min-h-[44px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-xl transition-all whitespace-nowrap"
            >
              <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{showLocationMap ? '閉じる' : '地図'}</span>
            </button>
          </div>
        </div>

        {showLocationMap && (
          <div className="space-y-1">
            <div
              ref={mapContainerRef}
              className="w-full h-56 rounded-xl overflow-hidden border border-slate-200 z-0"
            />
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>地図をタップまたはピンを動かして、位置情報がない写真の基準地点を指定できます。</span>
              <span className="tabular-nums font-mono shrink-0">
                {defaultLat.toFixed(5)}, {defaultLng.toFixed(5)}
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Primary Bulk Photo Upload Zone */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            void enqueueFiles(e.dataTransfer.files, 'gallery');
          }
        }}
        className={`bg-white border rounded-2xl transition-colors ${
          isDragging ? 'border-teal-600 bg-teal-50/40' : 'border-slate-200'
        }`}
      >
        {items.length === 0 ? (
          <div className="px-4 py-6 sm:px-6 sm:py-10 text-center space-y-4 sm:space-y-5">
            <div className="max-w-md mx-auto space-y-1.5">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                撮る・選ぶだけでAIが自動記録
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                <span className="sm:hidden">
                  カメラで撮影するかアルバムからまとめて選ぶと、種類・場所・量を自動で入力します（最大{MAX_BATCH_PHOTOS}枚）。
                </span>
                <span className="hidden sm:inline">
                  1回あたり最大{MAX_BATCH_PHOTOS}枚まで一括読み込みできます（快適目安：10〜{RECOMMENDED_BATCH_PHOTOS}枚・同じ画像は自動除外）。AIが種類・場所・回収規模（ゴミ袋換算）と撮影距離を自動で分析し、修正が必要なときだけ「編集」から変更できます。
                </span>
              </p>
            </div>
            <div className="grid grid-cols-1 sm:flex sm:flex-row sm:items-center sm:justify-center gap-2.5">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="sm:order-2 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 min-h-[54px] sm:min-h-[48px] text-sm font-bold text-white sm:text-slate-800 bg-teal-700 hover:bg-teal-800 sm:bg-slate-100 sm:hover:bg-slate-200 active:scale-[0.98] rounded-xl transition-all whitespace-nowrap"
              >
                <Camera className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
                カメラで撮影する
              </button>
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="sm:order-1 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 min-h-[52px] sm:min-h-[48px] text-sm font-bold text-teal-900 sm:text-white bg-teal-50 border border-teal-200 sm:border-transparent hover:bg-teal-100 sm:bg-teal-700 sm:hover:bg-teal-800 active:scale-[0.98] rounded-xl transition-all whitespace-nowrap"
              >
                <Images className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
                写真をまとめて選ぶ
              </button>
            </div>
            <p className="text-[11px] text-slate-400 hidden sm:block">
              パソコンからは写真ファイルをここへドラッグ＆ドロップでも追加できます
            </p>
          </div>
        ) : (
          <div className="px-3.5 sm:px-4 py-3 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
                <button
                  type="button"
                  disabled={items.length >= MAX_BATCH_PHOTOS}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 active:scale-[0.98] disabled:opacity-50 rounded-xl transition-all whitespace-nowrap"
                >
                  <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />
                  カメラで追加
                </button>
                <button
                  type="button"
                  disabled={items.length >= MAX_BATCH_PHOTOS}
                  onClick={() => galleryInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] text-xs font-bold text-teal-900 bg-teal-50 border border-teal-200 hover:bg-teal-100 active:scale-[0.98] disabled:opacity-50 rounded-xl transition-all whitespace-nowrap"
                >
                  <Images className="w-4 h-4 shrink-0" aria-hidden="true" />
                  写真を追加
                </button>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-3 text-xs text-slate-600 tabular-nums">
                <span>
                  {summary.processing > 0
                    ? `AI分析中 ${completedCount}/${summary.total}枚`
                    : `分析完了 ${summary.readyToSave}/${summary.total}枚（上限${MAX_BATCH_PHOTOS}）`}
                </span>
                <button
                  type="button"
                  onClick={handleClearQueue}
                  className="min-h-[36px] px-2 text-xs font-medium text-slate-500 hover:text-rose-600 transition-colors whitespace-nowrap"
                >
                  すべてクリア
                </button>
              </div>
            </div>

            {/* Live Progress Bar & Cancel Control while processing */}
            {summary.processing > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-teal-800 font-semibold tabular-nums min-w-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      AI分析中（{completedCount}/{summary.total}枚 · {progressPct}%）
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleStopProcessing}
                    className="inline-flex items-center gap-1 px-3 min-h-[36px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3 h-3" aria-hidden="true" />
                    中止
                  </button>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="一括AI分析の進捗"
                  className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden"
                >
                  <div
                    className="h-full bg-teal-600 rounded-full transition-all duration-300"
                    style={{ width: `${Math.max(4, progressPct)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Overflow / Batch Limit Notice */}
      {batchNotice && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-900 flex items-center justify-between gap-2"
        >
          <span>{batchNotice}</span>
          <button
            type="button"
            onClick={() => setBatchNotice(null)}
            aria-label="案内を閉じる"
            className="text-amber-700 hover:text-amber-950 p-1 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Non-blocking Precision Reminder for Photos without EXIF/GPS */}
      {(() => {
        const defaultLocCount = items.filter(
          (it) =>
            it.draft.locationSource === 'default' &&
            it.status !== 'queued' &&
            it.status !== 'compressing' &&
            it.status !== 'saved',
        ).length;
        if (defaultLocCount === 0) return null;
        return (
          <div
            role="status"
            className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              位置情報なしの写真が<strong className="tabular-nums mx-0.5">{defaultLocCount}枚</strong>あります。上の基準地図または各カードの「編集」からピンを合わせると正確に保存されます。
            </span>
            <button
              type="button"
              onClick={() => setShowLocationMap(true)}
              className="font-bold text-amber-950 underline whitespace-nowrap"
            >
              基準地図を開く
            </button>
          </div>
        );
      })()}

      {/* Analysis-Only Results List (Details hidden until user taps 編集) */}
      {items.length > 0 && (
        <section
          aria-label="AI分析結果一覧"
          className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100"
        >
          {visibleItems.map((item, idx) => {
            const catMeta = item.draft.category ? CATEGORY_META[item.draft.category] : null;
            const spotMeta = item.draft.spotType ? MICRO_SPOT_META[item.draft.spotType] : null;
            const qtyMeta = item.draft.quantityLevel
              ? QUANTITY_META[item.draft.quantityLevel]
              : null;
            const envMeta = item.draft.environment
              ? ENVIRONMENT_META[item.draft.environment]
              : null;
            const isQueued = item.status === 'queued';
            const isActivelyWorking =
              item.status === 'compressing' || item.status === 'classifying';
            const isProcessing = isQueued || isActivelyWorking;
            const savable = isItemSavable(item);
            const displayThumb = item.thumbnailUrl ?? item.photoPreviewUrl;

            const quickSwap = (() => {
              const cls = item.classification;
              if (!cls || cls.noLitterWarning) return null;
              const candidates: Array<{
                field: BatchEditableField;
                runnerUp: { value: string; probability: number } | null;
                low: boolean;
              }> = [
                {
                  field: 'category',
                  runnerUp: cls.category.runnerUp,
                  low: cls.category.needsReview,
                },
                {
                  field: 'spotType',
                  runnerUp: cls.spotType.runnerUp,
                  low: cls.spotType.needsReview,
                },
                {
                  field: 'quantityLevel',
                  runnerUp: cls.quantityLevel.runnerUp,
                  low: cls.quantityLevel.needsReview,
                },
              ];
              const hit = candidates.find(
                (c) =>
                  c.low &&
                  c.runnerUp !== null &&
                  !item.overriddenFields.includes(c.field),
              );
              return hit && hit.runnerUp
                ? { field: hit.field, value: hit.runnerUp.value }
                : null;
            })();

            const confidencePct =
              item.classification && !item.classification.noLitterWarning
                ? Math.round(item.classification.category.confidence * 100)
                : null;

            return (
              <div key={item.id} className="p-4">
                <div className="flex items-start gap-3 sm:gap-4">
                  {/* Lightweight 160px Photo Thumbnail */}
                  <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden bg-slate-100 shrink-0 border border-slate-200/80">
                    {displayThumb ? (
                      <button
                        type="button"
                        onClick={() =>
                          setZoomedImage({
                            url: item.photoPreviewUrl ?? displayThumb,
                            title: catMeta?.label ?? item.fileName,
                          })
                        }
                        aria-label={`${idx + 1}枚目の写真を拡大`}
                        className="w-full h-full block"
                      >
                        <img
                          src={displayThumb}
                          alt={`写真 ${idx + 1}: ${catMeta?.label ?? item.fileName}`}
                          loading="lazy"
                          decoding="async"
                          className={`w-full h-full object-cover transition-opacity ${
                            item.includePhoto ? 'opacity-100' : 'opacity-30'
                          }`}
                        />
                      </button>
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        {isActivelyWorking ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Clock className="w-4 h-4" aria-hidden="true" />
                        )}
                      </div>
                    )}
                    {isActivelyWorking && displayThumb && (
                      <div className="absolute inset-0 bg-slate-900/45 flex items-center justify-center">
                        <Loader2 className="w-5 h-5 text-white animate-spin" aria-hidden="true" />
                      </div>
                    )}
                    {!item.includePhoto && displayThumb && (
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <span className="text-[10px] font-bold text-slate-800 bg-white/90 px-1.5 py-0.5 rounded">
                          写真なし
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Analysis Result Summary (Strict Analysis-Only View) */}
                  <div className="min-w-0 flex-1 space-y-1">
                    {isProcessing ? (
                      <div className="py-1.5 space-y-1">
                        <div className="text-sm font-semibold text-slate-800">
                          {item.status === 'compressing'
                            ? '写真を最適化しています…'
                            : item.status === 'classifying'
                              ? 'AIがゴミの種類・場所・量を分析中…'
                              : '分析の順番を待っています'}
                        </div>
                        <div className="text-xs text-slate-500 truncate">{item.fileName}</div>
                      </div>
                    ) : item.status === 'error' && !savable ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-rose-700">
                          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>分析できませんでした</span>
                        </div>
                        <p className="text-xs text-slate-600">{item.errorMessage}</p>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {(item.photoBlob || rawFilesRef.current.has(item.id)) && (
                            <button
                              type="button"
                              onClick={() => void handleRetryClassify(item)}
                              className="inline-flex items-center gap-1 px-3 min-h-[40px] text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg"
                            >
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                              再分析
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setItems((prev) =>
                                prev.map((it) =>
                                  it.id === item.id
                                    ? { ...it, isEditing: true }
                                    : isMobileViewport
                                      ? { ...it, isEditing: false }
                                      : it,
                                ),
                              )
                            }
                            className="inline-flex items-center px-3 min-h-[40px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                          >
                            手動で設定
                          </button>
                        </div>
                      </div>
                    ) : item.classification?.noLitterWarning && !savable ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-800">
                          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>ゴミが検出されませんでした</span>
                        </div>
                        <p className="text-xs text-slate-600">
                          一括登録の対象外です。記録する場合は「編集」から手動設定してください。
                        </p>
                      </div>
                    ) : (
                      <>
                        {/* Primary Line: Category + Cleanup Bag Scale + Confidence */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {catMeta && (
                            <span
                              className="w-5 h-5 rounded-md inline-flex items-center justify-center shrink-0"
                              style={{
                                backgroundColor: catMeta.bgSoft,
                                color: catMeta.textColor,
                              }}
                            >
                              <CategoryIcon category={catMeta.id} className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <span className="text-sm sm:text-base font-bold text-slate-900">
                            {catMeta?.label ?? '未分類'}
                          </span>
                          <span className="text-xs sm:text-sm font-semibold text-slate-700 tabular-nums">
                            {item.draft.count !== null
                              ? `${item.draft.count}個（${qtyMeta?.shortLabel ?? ''}）`
                              : qtyMeta
                                ? qtyMeta.label
                                : '回収規模未設定'}
                          </span>
                          {confidencePct !== null && item.overriddenFields.length === 0 && (
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              AI {confidencePct}%
                            </span>
                          )}
                          {item.overriddenFields.length > 0 && (
                            <span className="text-[11px] text-teal-700 font-medium">
                              編集済
                            </span>
                          )}
                        </div>

                        {/* Secondary Line: Spot (with Group) · Environment · Condition · Shot Distance */}
                        <div className="text-xs text-slate-600 leading-relaxed">
                          <span>
                            {spotMeta
                              ? `${spotMeta.label}（${SPOT_GROUP_META[spotMeta.group].shortLabel}）`
                              : '場所未設定'}
                          </span>
                          <span className="mx-1.5 text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span>{envMeta?.label ?? '環境未設定'}</span>
                          <span className="mx-1.5 text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span>
                            {SHORT_CONDITION_LABELS[item.draft.condition] ??
                              CONDITION_LABELS[item.draft.condition]}
                          </span>
                          {item.draft.shotScale && (
                            <>
                              <span className="mx-1.5 text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-slate-500">
                                {SHOT_SCALE_META[item.draft.shotScale].label}
                              </span>
                            </>
                          )}
                        </div>

                        {/* Quiet Context Line (Location accuracy + site flags) */}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 pt-0.5">
                          {item.draft.locationSource === 'exif' && (
                            <span className="text-teal-700 font-medium">
                              撮影位置を反映
                              {item.draft.locationAccuracyMeters
                                ? `（±${Math.max(1, Math.round(item.draft.locationAccuracyMeters))}m）`
                                : ''}
                            </span>
                          )}
                          {item.draft.locationSource === 'gps' && (
                            <span className="text-teal-700 font-medium">
                              撮影時の現在地
                              {item.draft.locationAccuracyMeters
                                ? `（±${Math.max(1, Math.round(item.draft.locationAccuracyMeters))}m）`
                                : ''}
                            </span>
                          )}
                          {item.draft.locationSource === 'manual' && (
                            <span className="text-teal-700 font-medium">地図で位置を指定済</span>
                          )}
                          {item.draft.locationSource === 'default' && (
                            <span className="text-amber-800 font-medium">
                              基準位置を使用（編集で微調整可）
                            </span>
                          )}
                          {item.draft.nearDrain && <span>水辺・排水溝付近</span>}
                          {item.draft.hasTrashBin === false && <span>ゴミ箱なし</span>}
                          {item.draft.comment && (
                            <span className="truncate max-w-[220px]">
                              メモ: {item.draft.comment}
                            </span>
                          )}
                          {quickSwap && (
                            <button
                              type="button"
                              onClick={() =>
                                setItems((prev) =>
                                  prev.map((it) =>
                                    it.id === item.id
                                      ? applyRunnerUpToItem(it, quickSwap.field, quickSwap.value)
                                      : it,
                                  ),
                                )
                              }
                              className="text-teal-700 hover:text-teal-900 font-semibold underline underline-offset-2 whitespace-nowrap"
                            >
                              「{getFieldLabel(quickSwap.field, quickSwap.value)}」に変更
                            </button>
                          )}
                        </div>

                        {/* Privacy Warning */}
                        {item.classification?.privacyWarning && item.includePhoto && (
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              顔・ナンバーの写り込みを検知しました
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setItems((prev) =>
                                  prev.map((it) =>
                                    it.id === item.id ? { ...it, includePhoto: false } : it,
                                  ),
                                )
                              }
                              className="text-xs font-bold text-amber-900 underline underline-offset-2 whitespace-nowrap"
                            >
                              写真を外して登録
                            </button>
                          </div>
                        )}
                      </>
                    )}

                    {/* Mobile Compact Action Row (>=44px touch targets) */}
                    {!isProcessing && (
                      <div className="flex sm:hidden items-center justify-between gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() =>
                            setItems((prev) =>
                              prev.map((it) =>
                                it.id === item.id
                                  ? { ...it, isEditing: !it.isEditing }
                                  : { ...it, isEditing: false },
                              ),
                            )
                          }
                          aria-expanded={item.isEditing}
                          aria-label={`${idx + 1}件目を${item.isEditing ? '閉じる' : '編集'}`}
                          className={`inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl text-xs font-semibold active:scale-95 transition-all whitespace-nowrap ${
                            item.isEditing
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{item.isEditing ? '編集中' : '内容を編集'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          aria-label={`${idx + 1}件目をリストから削除`}
                          className="w-11 h-11 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 flex items-center justify-center transition-all"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Desktop Right Actions: Edit & Remove */}
                  <div className="hidden sm:flex items-center gap-1 shrink-0">
                    {!isProcessing && (
                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) =>
                            prev.map((it) =>
                              it.id === item.id ? { ...it, isEditing: !it.isEditing } : it,
                            ),
                          )
                        }
                        aria-expanded={item.isEditing}
                        aria-label={`${idx + 1}件目を${item.isEditing ? '閉じる' : '編集'}`}
                        className={`inline-flex items-center gap-1 px-3 min-h-[40px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                          item.isEditing
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{item.isEditing ? '閉じる' : '編集'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(item.id)}
                      aria-label={`${idx + 1}件目をリストから削除`}
                      className="w-10 h-10 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Expandable Detailed Editor — Bottom Sheet on Mobile, Inline on Desktop */}
                {item.isEditing && (
                  <BatchItemEditor
                    item={item}
                    areas={areas}
                    presentation={isMobileViewport ? 'sheet' : 'inline'}
                    onPatchDraft={(patch, field) =>
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === item.id ? updateItemDraft(it, patch, field) : it,
                        ),
                      )
                    }
                    onToggleIncludePhoto={() =>
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === item.id ? { ...it, includePhoto: !it.includePhoto } : it,
                        ),
                      )
                    }
                    onClose={() =>
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === item.id ? { ...it, isEditing: false } : it,
                        ),
                      )
                    }
                  />
                )}
              </div>
            );
          })}

          {/* Progressive pagination row for large batches (>20 items) */}
          {hiddenCount > 0 && (
            <div className="p-3.5 flex flex-wrap items-center justify-center gap-2 bg-slate-50/70 rounded-b-2xl">
              <button
                type="button"
                onClick={() => setVisibleLimit((v) => v + 20)}
                className="px-4 min-h-[40px] text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl transition-colors whitespace-nowrap tabular-nums"
              >
                さらに{Math.min(20, hiddenCount)}件を表示（残り{hiddenCount}件）
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(items.length)}
                className="px-3.5 min-h-[40px] text-xs font-medium text-teal-800 hover:text-teal-950 transition-colors whitespace-nowrap tabular-nums"
              >
                全{items.length}件を表示
              </button>
            </div>
          )}
        </section>
      )}

      {saveError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800"
        >
          {saveError}
        </div>
      )}

      {/* Batch Save Primary Action Bar (safe-area aware, allows partial save & quick camera add) */}
      {items.length > 0 && (
        <div
          className={`${
            !isMobileViewport && items.some((it) => it.isEditing)
              ? 'relative'
              : 'sticky sticky-above-mobile-nav z-20'
          } bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl px-3 py-2.5 sm:p-3.5 shadow-md flex items-center justify-between gap-2.5`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              disabled={items.length >= MAX_BATCH_PHOTOS}
              onClick={() => cameraInputRef.current?.click()}
              aria-label="カメラで写真をさらに追加"
              className="sm:hidden w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 disabled:opacity-40 text-slate-700 flex items-center justify-center shrink-0"
            >
              <Camera className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="text-xs text-slate-600 tabular-nums min-w-0 truncate">
              {summary.processing > 0 ? (
                <span>
                  分析済 <strong className="text-slate-900">{summary.readyToSave}件</strong> · 残
                  {summary.processing}
                </span>
              ) : (
                <span>
                  <strong className="text-slate-900">{summary.readyToSave}件</strong>
                  {summary.withPhotoToSave > 0 ? `（写真${summary.withPhotoToSave}）` : ''}
                  {summary.total > summary.readyToSave
                    ? ` · 対象外${summary.total - summary.readyToSave}`
                    : ''}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={savableItems.length === 0 || savingBatch}
            onClick={() => void handleSaveAll()}
            className="inline-flex items-center justify-center gap-2 px-4 sm:px-6 min-h-[46px] sm:min-h-[48px] text-xs sm:text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 active:scale-[0.98] disabled:bg-slate-300 disabled:text-slate-500 rounded-xl transition-all whitespace-nowrap shrink-0"
          >
            {savingBatch ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span className="tabular-nums">
                  {saveProgress
                    ? `登録中 ${saveProgress.done}/${saveProgress.total}`
                    : '登録中…'}
                </span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>
                  {summary.processing > 0
                    ? `完了${savableItems.length}件を登録`
                    : savableItems.length === 1
                      ? '1件を登録する'
                      : `${savableItems.length}件を登録`}
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Post-Save Confirmation & Session History */}
      {recentlySaved.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  このセッションで登録した記録（<span className="tabular-nums">{recentlySaved.length}</span>件）
                </h2>
                <p className="text-xs text-slate-500">
                  写真と分析結果は保存され、マップと分析画面へ即座に反映されています。
                </p>
              </div>
            </div>
            {onNavigateTab && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigateTab('map')}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-xl transition-colors whitespace-nowrap"
                >
                  <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  調査マップで見る
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('analytics')}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap"
                >
                  <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                  分析を見る
                </button>
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {recentlySaved.map((rep) => {
              const cat = CATEGORY_META[rep.category];
              const spot = rep.spotType ? MICRO_SPOT_META[rep.spotType] : null;
              const qty = QUANTITY_META[rep.quantityLevel];
              return (
                <div
                  key={rep.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <ReportImage
                      src={rep.imageUrl}
                      alt={`${cat.label}の登録写真`}
                      compactFallback
                      className="w-12 h-12 rounded-lg object-cover shrink-0 border border-slate-200/80"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {cat.label}
                        <span className="font-normal text-slate-500">
                          {' '}
                          · {rep.count !== null ? `${rep.count}個` : qty.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {spot ? `${spot.label} · ` : ''}
                        {ENVIRONMENT_META[rep.environment].label}
                        {rep.imageUrl ? ' · 写真保存済' : ''}
                      </div>
                    </div>
                  </div>
                  {onUndoReport && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onUndoReport(rep.id);
                        setRecentlySaved((prev) => prev.filter((r) => r.id !== rep.id));
                      }}
                      className="inline-flex items-center gap-1 px-3 min-h-[44px] text-xs font-semibold text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
                    >
                      <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                      取消
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Lightbox Preview Modal */}
      {zoomedImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="写真の拡大表示"
          onClick={() => setZoomedImage(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
              <span className="text-sm font-bold text-slate-900 truncate">
                {zoomedImage.title}
              </span>
              <button
                type="button"
                onClick={() => setZoomedImage(null)}
                aria-label="拡大表示を閉じる"
                className="w-9 h-9 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={zoomedImage.url}
              alt={zoomedImage.title}
              className="w-full max-h-[75vh] object-contain bg-slate-950"
            />
          </div>
        </div>
      )}
    </div>
  );
}
