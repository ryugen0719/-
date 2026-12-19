import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Images,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  CATEGORY_LIST,
  CATEGORY_META,
  MICRO_SPOT_LIST,
  MICRO_SPOT_META,
  QUANTITY_LIST,
  QUANTITY_META,
  SURVEY_CONTEXT_TAG_LIST,
  type EnvironmentType,
  type LitterCategory,
  type LitterCondition,
  type MicroSpotType,
  type QuantityLevel,
  type ShotScale,
  type SurveyContextTagId,
} from '../types/litter';
import { compressSurveyPhoto } from '../utils/imageCompressor';
import { classifyLitterPhotoBlob } from '../utils/aiClassifyClient';
import type { LitterAiClassification } from '../utils/aiLitterDecision';
import type { LatLngPoint, RoadSegment } from '../utils/surveyCoveragePlanner';
import {
  acquirePreciseGpsPosition,
  classifyLocationPrecision,
  formatLocationAccuracyLabel,
  type ReportLocationSource,
} from '../utils/preciseLocation';
import { CategoryIcon, MicroSpotIcon } from './CategoryIcon';

export type QuickLogLocationOrigin = 'gps' | 'map_tap' | 'map_center';

export interface QuickSurveyLogPayload {
  latitude: number;
  longitude: number;
  category: LitterCategory;
  spotType: MicroSpotType;
  quantityLevel: QuantityLevel;
  environment: EnvironmentType;
  condition: LitterCondition;
  shotScale?: ShotScale;
  comment: string;
  contextTags: SurveyContextTagId[];
  nearDrain?: boolean;
  hasTrashBin?: boolean;
  hasShrubs?: boolean;
  hasFence?: boolean;
  photoBlob?: Blob | null;
  photoPreviewUrl?: string | null;
  segmentId?: string;
}

interface SurveyQuickLogSheetProps {
  open: boolean;
  location: LatLngPoint;
  locationOrigin?: QuickLogLocationOrigin;
  initialAccuracyMeters?: number | null;
  linkedSegment: RoadSegment | null;
  onClose: () => void;
  onSubmit: (payload: QuickSurveyLogPayload) => Promise<void>;
  onOpenFullRegister?: () => void;
}

const TOP_CATEGORIES: LitterCategory[] = [
  'pet_bottle',
  'tobacco',
  'plastic',
  'metal',
  'paper',
  'food',
];

const TOP_SPOTS: MicroSpotType[] = [
  'roadside',
  'drain',
  'grass',
  'vending_bin',
  'fence',
  'bench',
];

export function SurveyQuickLogSheet({
  open,
  location,
  locationOrigin = 'map_tap',
  initialAccuracyMeters = null,
  linkedSegment,
  onClose,
  onSubmit,
  onOpenFullRegister,
}: SurveyQuickLogSheetProps) {
  const [activeLoc, setActiveLoc] = useState<LatLngPoint>(location);
  const [locationSource, setLocationSource] = useState<ReportLocationSource>(
    locationOrigin === 'map_tap' ? 'manual' : locationOrigin === 'gps' ? 'gps' : 'default',
  );
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(
    locationOrigin === 'gps' ? initialAccuracyMeters : null,
  );
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsStatusNote, setGpsStatusNote] = useState<string | null>(null);
  const [showMiniMap, setShowMiniMap] = useState(false);

  const [category, setCategory] = useState<LitterCategory | ''>('pet_bottle');
  const [spotType, setSpotType] = useState<MicroSpotType>('roadside');
  const [quantityLevel, setQuantityLevel] = useState<QuantityLevel>('low');
  const [environment, setEnvironment] = useState<EnvironmentType>('road');
  const [condition, setCondition] = useState<LitterCondition>('scattered');
  const [shotScale, setShotScale] = useState<ShotScale | undefined>(undefined);
  const [contextTags, setContextTags] = useState<SurveyContextTagId[]>([]);
  const [comment, setComment] = useState('');
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [showAllSpots, setShowAllSpots] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [keepOpenAfterSave, setKeepOpenAfterSave] = useState(false);
  const [savedBurstCount, setSavedBurstCount] = useState(0);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Photo + AI auto-classification state
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [uncertainSuggestion, setUncertainSuggestion] = useState<LitterAiClassification | null>(null);
  const [aiFlags, setAiFlags] = useState<{
    nearDrain?: boolean;
    hasTrashBin?: boolean;
    hasShrubs?: boolean;
    hasFence?: boolean;
  }>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const gpsAbortRef = useRef<AbortController | null>(null);
  const userLockedLocationRef = useRef(false);

  // Inline zoom-18 fine-tuning mini-map refs
  const miniMapContainerRef = useRef<HTMLDivElement | null>(null);
  const miniMapRef = useRef<L.Map | null>(null);
  const miniPinRef = useRef<L.Marker | null>(null);
  const miniAccuracyCircleRef = useRef<L.Circle | null>(null);

  const runPreciseGps = useCallback((options?: { background?: boolean }) => {
    const background = options?.background ?? false;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!background) {
        setGpsStatusNote('この端末ではGPS取得に対応していません。地図でピンを合わせてください。');
        setShowMiniMap(true);
      }
      return;
    }

    gpsAbortRef.current?.abort();
    const ctrl = new AbortController();
    gpsAbortRef.current = ctrl;
    setLocatingGps(true);
    if (!background) {
      setGpsStatusNote('現在地を高精度測位中…');
    }

    void acquirePreciseGpsPosition({
      targetAccuracyMeters: 12,
      maxWaitMs: 6500,
      signal: ctrl.signal,
      onProgress: (progress) => {
        if (ctrl.signal.aborted || (background && userLockedLocationRef.current)) return;
        setActiveLoc({ lat: progress.lat, lng: progress.lng });
        setLocationSource('gps');
        setAccuracyMeters(progress.accuracyMeters);
        setGpsStatusNote(`現在地を測位中（±${progress.accuracyMeters}m）…`);
      },
    })
      .then((res) => {
        if (ctrl.signal.aborted || (background && userLockedLocationRef.current)) return;
        setActiveLoc({ lat: res.lat, lng: res.lng });
        setLocationSource('gps');
        setAccuracyMeters(res.accuracyMeters);
        setGpsStatusNote(null);
        setLocatingGps(false);
        if (res.quality === 'low') {
          setShowMiniMap(true);
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setLocatingGps(false);
        if (!background) {
          setGpsStatusNote(
            err instanceof Error
              ? `${err.message}。地図でピンを合わせてください。`
              : '現在地を取得できませんでした。地図でピンを合わせてください。',
          );
          setShowMiniMap(true);
        } else {
          setGpsStatusNote(null);
        }
      });
  }, []);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      gpsAbortRef.current?.abort();
      setLocatingGps(false);
      setSavedBurstCount(0);
      setShowMiniMap(false);
      userLockedLocationRef.current = false;
      return;
    }

    setValidationError(null);
    setActiveLoc(location);
    setGpsStatusNote(null);
    userLockedLocationRef.current = locationOrigin === 'map_tap';

    if (locationOrigin === 'map_tap') {
      setLocationSource('manual');
      setAccuracyMeters(null);
    } else if (locationOrigin === 'gps') {
      setLocationSource('gps');
      setAccuracyMeters(initialAccuracyMeters);
      if (initialAccuracyMeters == null || initialAccuracyMeters > 25) {
        runPreciseGps({ background: true });
      }
    } else {
      setLocationSource('default');
      setAccuracyMeters(null);
      runPreciseGps({ background: true });
    }
  }, [open, location.lat, location.lng, locationOrigin, initialAccuracyMeters, runPreciseGps]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      gpsAbortRef.current?.abort();
    };
  }, []);

  // Mount & sync high-zoom (z=18) fine-tuning mini-map when toggled open
  useEffect(() => {
    if (!open || !showMiniMap || !miniMapContainerRef.current) return;
    const container = miniMapContainerRef.current;

    const map = L.map(container, {
      center: [activeLoc.lat, activeLoc.lng],
      zoom: 18,
      maxZoom: 19,
      zoomControl: true,
      attributionControl: false,
    });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      crossOrigin: 'anonymous',
    }).addTo(map);

    const pinIcon = L.divIcon({
      className: 'quick-log-precision-pin',
      html: `<div style="width:28px;height:28px;border-radius:9999px;background:#0F766E;border:3px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.38);display:flex;align-items:center;justify-content:center;"><div style="width:7px;height:7px;border-radius:9999px;background:#FFFFFF;"></div></div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });

    const marker = L.marker([activeLoc.lat, activeLoc.lng], {
      icon: pinIcon,
      draggable: true,
    }).addTo(map);

    const commitManualPoint = (lat: number, lng: number) => {
      gpsAbortRef.current?.abort();
      setLocatingGps(false);
      userLockedLocationRef.current = true;
      setActiveLoc({
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
      });
      setLocationSource('manual');
      setAccuracyMeters(null);
      setGpsStatusNote(null);
    };

    marker.on('dragend', () => {
      const p = marker.getLatLng();
      commitManualPoint(p.lat, p.lng);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      marker.setLatLng(e.latlng);
      commitManualPoint(e.latlng.lat, e.latlng.lng);
    });

    miniMapRef.current = map;
    miniPinRef.current = marker;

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
      miniAccuracyCircleRef.current = null;
      miniPinRef.current = null;
      miniMapRef.current = null;
      map.remove();
    };
  }, [open, showMiniMap]);

  // Keep mini-map pin and GPS accuracy circle synchronized with activeLoc / accuracyMeters
  useEffect(() => {
    const map = miniMapRef.current;
    const marker = miniPinRef.current;
    if (!map || !marker) return;

    marker.setLatLng([activeLoc.lat, activeLoc.lng]);
    if (locationSource !== 'manual') {
      map.panTo([activeLoc.lat, activeLoc.lng], { animate: false });
    }

    if (miniAccuracyCircleRef.current) {
      miniAccuracyCircleRef.current.remove();
      miniAccuracyCircleRef.current = null;
    }

    if (
      locationSource !== 'manual' &&
      typeof accuracyMeters === 'number' &&
      Number.isFinite(accuracyMeters) &&
      accuracyMeters > 0
    ) {
      miniAccuracyCircleRef.current = L.circle([activeLoc.lat, activeLoc.lng], {
        radius: Math.min(accuracyMeters, 500),
        color: accuracyMeters <= 15 ? '#0F766E' : accuracyMeters <= 40 ? '#0284C7' : '#D97706',
        fillColor: accuracyMeters <= 15 ? '#14B8A6' : accuracyMeters <= 40 ? '#38BDF8' : '#F59E0B',
        fillOpacity: 0.14,
        weight: 1.5,
        dashArray: '4 4',
        interactive: false,
      }).addTo(map);
    }
  }, [activeLoc.lat, activeLoc.lng, accuracyMeters, locationSource, showMiniMap]);

  if (!open) return null;

  const displayedCategories = showAllCategories
    ? CATEGORY_LIST.filter((c) => c.id !== 'unknown')
    : TOP_CATEGORIES.map((id) => CATEGORY_META[id]);

  const displayedSpots = showAllSpots
    ? MICRO_SPOT_LIST
    : TOP_SPOTS.map((id) => MICRO_SPOT_META[id]);

  const handleRefreshGps = () => {
    userLockedLocationRef.current = false;
    runPreciseGps({ background: false });
  };

  const toggleContextTag = (tag: SurveyContextTagId) => {
    setContextTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const applyClassificationFields = (result: LitterAiClassification) => {
    setCategory(result.category.value);
    setSpotType(result.spotType.value);
    setQuantityLevel(result.quantityLevel.value);
    setEnvironment(result.environment.value);
    setCondition(result.condition.value);
    setShotScale(result.shotScale?.value);
    setAiFlags({
      nearDrain: result.nearDrain,
      hasTrashBin: result.hasTrashBin,
      hasShrubs: result.hasShrubs,
      hasFence: result.hasFence,
    });
    setAiMessage(
      `AI反映済：${CATEGORY_META[result.category.value].label} · ${MICRO_SPOT_META[result.spotType.value].shortLabel}`,
    );
    setAiError(null);
    setUncertainSuggestion(null);
    if (!TOP_CATEGORIES.includes(result.category.value)) setShowAllCategories(true);
    if (!TOP_SPOTS.includes(result.spotType.value)) setShowAllSpots(true);
  };

  const runClassification = async (blob: Blob, ctrl: AbortController) => {
    setAiBusy(true);
    setAiError(null);
    setUncertainSuggestion(null);
    setAiMessage('AIが種類・場所を判定中…');
    try {
      const result = await classifyLitterPhotoBlob(blob, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (result.noLitterWarning) {
        setUncertainSuggestion(result);
        setAiMessage('ゴミがはっきり検出できませんでした。下のボタンで手動選択できます。');
      } else {
        applyClassificationFields(result);
      }
    } catch (aiErr) {
      if (aiErr instanceof DOMException && aiErr.name === 'AbortError') return;
      setAiMessage(null);
      setAiError(
        aiErr instanceof Error
          ? aiErr.message
          : 'AI自動判定を実行できませんでした。下のボタンから手動で選択できます。',
      );
    } finally {
      if (!ctrl.signal.aborted) {
        setAiBusy(false);
      }
    }
  };

  const handlePhotoSelected = async (
    e: React.ChangeEvent<HTMLInputElement>,
    origin: 'camera' | 'gallery',
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setAiBusy(true);
    setAiError(null);
    setUncertainSuggestion(null);
    setAiMessage('写真を最適化してAI判定中…');

    try {
      const compressed = await compressSurveyPhoto(file);
      if (ctrl.signal.aborted) return;
      setPhotoBlob(compressed.blob);
      setPhotoPreviewUrl(compressed.previewUrl);
      if (compressed.exifLocation) {
        gpsAbortRef.current?.abort();
        setLocatingGps(false);
        userLockedLocationRef.current = true;
        setActiveLoc({
          lat: Number(compressed.exifLocation.lat.toFixed(6)),
          lng: Number(compressed.exifLocation.lng.toFixed(6)),
        });
        setLocationSource('exif');
        setAccuracyMeters(compressed.exifLocation.accuracyMeters ?? null);
        setGpsStatusNote(null);
      } else if (origin === 'camera' && locationSource !== 'manual') {
        // Mobile browsers often strip EXIF from in-app camera photos; lock onto live GPS instead
        userLockedLocationRef.current = false;
        runPreciseGps({ background: true });
      }
      await runClassification(compressed.blob, ctrl);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setAiBusy(false);
      setAiMessage(null);
      setAiError(
        err instanceof Error
          ? err.message
          : '写真の読み込みに失敗しました。別の写真をお試しください。',
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleRetryAi = () => {
    if (!photoBlob) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    void runClassification(photoBlob, ctrl);
  };

  const clearPhoto = () => {
    abortRef.current?.abort();
    setPhotoBlob(null);
    setPhotoPreviewUrl(null);
    setAiBusy(false);
    setAiMessage(null);
    setAiError(null);
    setUncertainSuggestion(null);
    setAiFlags({});
  };

  const handleSave = async () => {
    if (saving) return;
    if (!category) {
      setValidationError('ゴミの種類を1つ選んでください。');
      return;
    }
    setSaving(true);
    setValidationError(null);
    try {
      const spotMeta = MICRO_SPOT_META[spotType];
      await onSubmit({
        latitude: Number(activeLoc.lat.toFixed(6)),
        longitude: Number(activeLoc.lng.toFixed(6)),
        category,
        spotType,
        quantityLevel,
        environment:
          environment === 'road' ? spotMeta.suggestedEnvironment : environment,
        condition,
        shotScale,
        comment: comment.trim(),
        contextTags,
        nearDrain:
          aiFlags.nearDrain ??
          (contextTags.includes('drain_risk') || spotMeta.impliesNearDrain || undefined),
        hasTrashBin:
          aiFlags.hasTrashBin ??
          (contextTags.includes('no_bin') ? false : undefined),
        hasShrubs:
          aiFlags.hasShrubs ?? (spotMeta.impliesShrubs || undefined),
        hasFence:
          aiFlags.hasFence ?? (spotMeta.impliesFence || undefined),
        photoBlob,
        photoPreviewUrl,
        segmentId: linkedSegment?.id,
      });
      // Reset ephemeral fields for next fast tap
      setComment('');
      setContextTags([]);
      clearPhoto();
      if (keepOpenAfterSave) {
        setSavedBurstCount((c) => c + 1);
        if (locationSource !== 'manual') {
          userLockedLocationRef.current = false;
          runPreciseGps({ background: true });
        }
      } else {
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const detailCount = contextTags.length + (comment.trim() ? 1 : 0);
  const precisionQuality = classifyLocationPrecision(accuracyMeters);
  const needsPrecisionAttention =
    !locatingGps &&
    (locationSource === 'default' || (locationSource === 'gps' && precisionQuality === 'low'));
  const locationLabel = gpsStatusNote
    ? gpsStatusNote
    : formatLocationAccuracyLabel(accuracyMeters, locationSource);

  return (
    <div
      data-testid="survey-quick-log-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="地図上クイックゴミ記録"
      className="fixed inset-0 z-[1120] bg-slate-900/50 backdrop-blur-xs flex items-end lg:items-center lg:justify-end"
      onClick={onClose}
    >
      <div
        className="w-full lg:w-[440px] max-h-[92dvh] lg:max-h-[94dvh] lg:mr-4 bg-white rounded-t-3xl lg:rounded-3xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle (Mobile) */}
        <div className="lg:hidden pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto" aria-hidden="true" />
        </div>

        {/* Sheet Header */}
        <div className="px-4 sm:px-5 py-2.5 sm:py-3 border-b border-slate-200 space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900 truncate">その場でゴミを記録</h2>
                {savedBurstCount > 0 && (
                  <span className="text-[11px] font-bold text-teal-700 tabular-nums whitespace-nowrap">
                    {savedBurstCount}件記録済
                  </span>
                )}
              </div>
              <div className="text-[11px] truncate tabular-nums mt-0.5 flex items-center gap-1">
                {locatingGps ? (
                  <Loader2 className="w-3 h-3 text-teal-700 animate-spin shrink-0" />
                ) : (
                  <MapPin
                    className={`w-3 h-3 shrink-0 ${
                      needsPrecisionAttention ? 'text-amber-600' : 'text-teal-700'
                    }`}
                  />
                )}
                <span
                  className={`truncate font-medium ${
                    needsPrecisionAttention ? 'text-amber-800' : 'text-slate-600'
                  }`}
                >
                  {locationLabel}
                  {linkedSegment ? ` · ${linkedSegment.name}` : ''}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleRefreshGps}
                disabled={locatingGps}
                aria-label="現在地を高精度再取得"
                title="現在地を高精度で再取得"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-teal-800 bg-teal-50 hover:bg-teal-100 active:scale-95 transition-transform disabled:opacity-50"
              >
                {locatingGps ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LocateFixed className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                data-testid="quick-log-toggle-minimap"
                onClick={() => setShowMiniMap((v) => !v)}
                aria-expanded={showMiniMap}
                className={`inline-flex items-center gap-1 px-2.5 min-h-[44px] text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap ${
                  showMiniMap
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : needsPrecisionAttention
                      ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5 shrink-0" />
                <span>{showMiniMap ? '閉じる' : '微調整'}</span>
              </button>
              {onOpenFullRegister && (
                <button
                  type="button"
                  onClick={onOpenFullRegister}
                  className="px-2 min-h-[44px] text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl whitespace-nowrap"
                >
                  一括へ
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="クイック記録を閉じる"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {needsPrecisionAttention && !showMiniMap && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
              <span className="leading-snug">
                {locationSource === 'default'
                  ? '地図の中心が仮設定されています。ピンを現場に合わせると正確です。'
                  : 'GPS誤差が大きめです。地図をタップして正確な位置へ微調整できます。'}
              </span>
              <button
                type="button"
                onClick={() => setShowMiniMap(true)}
                className="font-bold text-amber-950 underline shrink-0 whitespace-nowrap py-1"
              >
                ピンを合わせる
              </button>
            </div>
          )}

          {showMiniMap && (
            <div className="space-y-1.5 pt-0.5">
              <div
                ref={miniMapContainerRef}
                data-testid="quick-log-minimap"
                className="w-full h-[180px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100"
              />
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>地図をタップまたはピンをドラッグして現場に合わせられます</span>
                <span className="tabular-nums font-mono text-slate-600 shrink-0">
                  {activeLoc.lat.toFixed(5)}, {activeLoc.lng.toFixed(5)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Body (Optimized so Photo + Category + Spot + Quantity fit cleanly in 1 phone screen) */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5 py-3.5 space-y-3.5">
          {/* 1. One-Tap Camera / Gallery Capture + AI Auto-Fill */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-2.5 sm:p-3 space-y-2">
            <input
              ref={fileInputRef}
              id="quick-log-photo-input"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handlePhotoSelected(e, 'camera')}
              className="sr-only"
            />
            <input
              ref={galleryInputRef}
              id="quick-log-gallery-input"
              type="file"
              accept="image/*"
              onChange={(e) => void handlePhotoSelected(e, 'gallery')}
              className="sr-only"
            />
            {photoPreviewUrl ? (
              <div className="space-y-2">
                <div className="flex items-start gap-3">
                  <img
                    src={photoPreviewUrl}
                    alt="撮影した現場写真"
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    {aiError ? (
                      <div className="text-xs font-semibold text-rose-700 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span className="leading-snug">{aiError}</span>
                      </div>
                    ) : (
                      <div className="text-xs font-semibold text-slate-900 flex items-start gap-1.5">
                        {aiBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0 mt-0.5" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                        )}
                        <span className="leading-snug">{aiMessage ?? '写真添付済み'}</span>
                      </div>
                    )}
                    {uncertainSuggestion &&
                      uncertainSuggestion.category.value !== 'unknown' &&
                      !aiBusy && (
                        <button
                          type="button"
                          onClick={() => applyClassificationFields(uncertainSuggestion)}
                          className="inline-flex items-center px-2.5 min-h-[36px] text-xs font-bold text-amber-900 bg-amber-100 rounded-lg"
                        >
                          推測「{CATEGORY_META[uncertainSuggestion.category.value].shortLabel}」を反映
                        </button>
                      )}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {aiError && photoBlob && !aiBusy ? (
                    <button
                      type="button"
                      onClick={handleRetryAi}
                      className="inline-flex items-center justify-center gap-1 min-h-[44px] text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      再判定
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center justify-center gap-1 min-h-[44px] text-xs font-semibold text-teal-800 bg-white border border-slate-200 rounded-xl whitespace-nowrap"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      撮り直す
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1 min-h-[44px] text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl whitespace-nowrap"
                  >
                    <Images className="w-3.5 h-3.5" />
                    選び直す
                  </button>
                  <button
                    type="button"
                    onClick={clearPhoto}
                    className="inline-flex items-center justify-center gap-1 min-h-[44px] text-xs font-semibold text-rose-700 bg-white border border-slate-200 rounded-xl whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    削除
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2 px-3 min-h-[48px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 active:scale-[0.98] rounded-xl transition-transform whitespace-nowrap"
                >
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>撮影してAI判定</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[48px] text-xs font-bold text-teal-900 bg-white border border-teal-200 hover:bg-teal-50 active:scale-[0.98] rounded-xl transition-transform whitespace-nowrap"
                >
                  <Images className="w-4 h-4 shrink-0" />
                  <span>写真を選ぶ</span>
                </button>
              </div>
            )}
            {aiError && !photoPreviewUrl && (
              <div className="text-xs font-semibold text-rose-700 flex items-center gap-1.5 pt-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{aiError}</span>
              </div>
            )}
          </div>

          {validationError && (
            <p
              role="alert"
              className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2"
            >
              {validationError}
            </p>
          )}

          {/* 2. Category (One-Hand Thumb Grid) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">1. ゴミの種類</span>
              <button
                type="button"
                onClick={() => setShowAllCategories((v) => !v)}
                className="inline-flex items-center gap-0.5 px-2 min-h-[36px] -mr-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 rounded-lg whitespace-nowrap"
              >
                {showAllCategories ? '主要6種' : 'すべて'}
                {showAllCategories ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {displayedCategories.map((item) => {
                const active = category === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`quick-cat-${item.id}`}
                    onClick={() => {
                      setCategory(item.id);
                      setValidationError(null);
                    }}
                    aria-pressed={active}
                    className={`flex items-center gap-1.5 px-2 min-h-[46px] rounded-xl border text-left active:scale-[0.97] transition-all ${
                      active
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-md flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: active ? item.color : item.bgSoft,
                        color: active ? '#FFFFFF' : item.textColor,
                      }}
                    >
                      {active ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <CategoryIcon category={item.id} className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <span className="text-xs font-semibold truncate">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Micro-Spot Location */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">2. あった場所</span>
              <button
                type="button"
                onClick={() => setShowAllSpots((v) => !v)}
                className="inline-flex items-center gap-0.5 px-2 min-h-[36px] -mr-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 rounded-lg whitespace-nowrap"
              >
                {showAllSpots ? '主要6か所' : 'すべて'}
                {showAllSpots ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {displayedSpots.map((spot) => {
                const active = spotType === spot.id;
                return (
                  <button
                    key={spot.id}
                    type="button"
                    data-testid={`quick-spot-${spot.id}`}
                    onClick={() => {
                      setSpotType(spot.id);
                      setEnvironment(spot.suggestedEnvironment);
                    }}
                    aria-pressed={active}
                    className={`flex items-center justify-center gap-1 px-2 min-h-[46px] rounded-xl border text-xs font-semibold active:scale-[0.97] transition-all whitespace-nowrap ${
                      active
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <MicroSpotIcon
                      spotType={spot.id}
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? 'text-white' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{spot.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Quantity Level */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">3. ゴミの量</span>
              <span className="text-xs font-medium text-slate-500">
                {QUANTITY_META[quantityLevel].label}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {QUANTITY_LIST.map((q) => {
                const active = quantityLevel === q.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    data-testid={`quick-qty-${q.id}`}
                    onClick={() => setQuantityLevel(q.id)}
                    aria-pressed={active}
                    className={`py-2 px-1 min-h-[46px] rounded-xl border text-xs font-bold active:scale-[0.97] transition-all whitespace-nowrap ${
                      active
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {q.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Collapsible Context Tags & Memo (Keeps primary recording 1-screen on phones) */}
          <div className="border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              aria-expanded={showDetails}
              className="w-full min-h-[44px] flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <span>
                気づきタグ・メモを追加（任意）
                {detailCount > 0 ? ` · ${detailCount}件` : ''}
              </span>
              {showDetails ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {showDetails && (
              <div className="pt-2 space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5">
                  {SURVEY_CONTEXT_TAG_LIST.map((tag) => {
                    const active = contextTags.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        data-testid={`quick-tag-${tag.id}`}
                        onClick={() => toggleContextTag(tag.id)}
                        aria-pressed={active}
                        className={`px-2.5 py-2 min-h-[44px] rounded-xl border text-left text-xs font-semibold transition-colors flex items-center justify-between gap-1.5 ${
                          active
                            ? 'bg-amber-50 border-amber-500 text-amber-950'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate">{tag.shortLabel}</span>
                        {active && <Check className="w-3.5 h-3.5 text-amber-700 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
                <div>
                  <label htmlFor="quick-log-memo" className="sr-only">
                    現場メモ
                  </label>
                  <input
                    id="quick-log-memo"
                    type="text"
                    maxLength={160}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="一言メモ（例：植え込み奥に空き缶あり）"
                    className="w-full px-3 py-2.5 min-h-[44px] text-base sm:text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Thumb-Zone Save Footer with Safe-Area Padding */}
        <div className="px-4 sm:px-5 pt-3 pb-sheet-safe border-t border-slate-200 bg-white space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 min-h-[44px] text-xs font-medium text-slate-700 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={keepOpenAfterSave}
                onChange={(e) => setKeepOpenAfterSave(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>続けて記録</span>
            </label>

            <button
              type="button"
              data-testid="quick-log-submit-btn"
              onClick={() => void handleSave()}
              disabled={saving}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-5 min-h-[48px] text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 active:scale-[0.98] disabled:opacity-50 rounded-xl transition-all whitespace-nowrap"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>
                {saving
                  ? '記録中…'
                  : keepOpenAfterSave
                    ? '記録して次へ'
                    : '地図に記録する'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
