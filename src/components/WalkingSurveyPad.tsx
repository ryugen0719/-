import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Save,
  Undo2,
} from 'lucide-react';
import {
  CATEGORY_GROUP_LIST,
  CATEGORY_LIST,
  CATEGORY_META,
  CONDITION_LABELS,
  ENVIRONMENT_LIST,
  ENVIRONMENT_META,
  MICRO_SPOT_LIST,
  MICRO_SPOT_META,
  QUANTITY_LIST,
  QUANTITY_META,
  SPOT_GROUP_LIST,
  SPOT_GROUP_META,
  type EnvironmentType,
  type LitterCategory,
  type LitterCondition,
  type LitterReport,
  type MicroSpotType,
  type QuantityLevel,
  type SurveyArea,
  type SurveyMethod,
} from '../types/litter';
import { findNearestSurveyArea, quantityLevelFromCount } from '../utils/litterAnalytics';
import { compressSurveyPhoto } from '../utils/imageCompressor';
import { classifyLitterPhotoBlob } from '../utils/aiClassifyClient';
import type { LitterAiClassification } from '../utils/aiLitterDecision';
import {
  AiClassificationPanel,
  type AiPhotoPhase,
  type AiReviewableField,
} from './AiClassificationPanel';
import { CategoryIcon, MicroSpotIcon } from './CategoryIcon';

export interface MobileLogInput {
  latitude: number;
  longitude: number;
  spotType: MicroSpotType;
  category: LitterCategory;
  quantityLevel: QuantityLevel;
  count: number | null;
  environment: EnvironmentType;
  condition?: LitterCondition;
  areaId: string;
  comment: string;
  subCategory?: string;
  nearDrain?: boolean;
  hasTrashBin?: boolean;
  hasShrubs?: boolean;
  hasFence?: boolean;
  photoBlob?: Blob | null;
  photoPreviewUrl?: string | null;
}

interface WalkingSurveyPadProps {
  existingReports: LitterReport[];
  areas: SurveyArea[];
  initialLocation: { lat: number; lng: number } | null;
  onSaveLog: (input: MobileLogInput) => Promise<LitterReport | undefined>;
  onUndoReport: (reportId: string) => Promise<void>;
  onAttachPhoto: (reportId: string, photoBlob: Blob, photoPreviewUrl: string) => Promise<void>;
  onEditReport: (report: LitterReport) => void;
  onSaveWalkingSession?: (input: {
    areaId: string;
    durationMinutes: number;
    surveyMethod: SurveyMethod;
    notes: string;
  }) => Promise<void>;
}

const SPOT_GROUPS_WITH_ITEMS = SPOT_GROUP_LIST.map((group) => ({
  group,
  items: MICRO_SPOT_LIST.filter((s) => s.group === group.id),
}));

const CATEGORY_GROUPS_WITH_ITEMS = CATEGORY_GROUP_LIST.map((group) => ({
  group,
  items: CATEGORY_LIST.filter((c) => c.group === group.id),
}));

const SHORT_ENV_LABELS: Record<EnvironmentType, string> = {
  road: '道路',
  park: '公園',
  river: '河川',
  waterway: '水路',
  school: '学校周辺',
  commercial: '商業',
  residential: '住宅街',
  other: 'その他',
};

const PREFS_STORAGE_KEY = 'littermap_walking_prefs_v1';

interface WalkingPrefs {
  environment: EnvironmentType;
  spotType: MicroSpotType;
}

function loadWalkingPrefs(): WalkingPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WalkingPrefs>;
      if (
        parsed.environment &&
        parsed.environment in ENVIRONMENT_META &&
        parsed.spotType &&
        parsed.spotType in MICRO_SPOT_META
      ) {
        return {
          environment: parsed.environment,
          spotType: parsed.spotType,
        };
      }
    }
  } catch {
    // Ignore storage errors
  }
  return { environment: 'road', spotType: 'drain' };
}

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function WalkingSurveyPad({
  areas,
  initialLocation,
  onSaveLog,
  onUndoReport,
  onAttachPhoto,
  onEditReport,
  onSaveWalkingSession,
}: WalkingSurveyPadProps) {
  const initialPrefs = useMemo(() => loadWalkingPrefs(), []);

  const defaultLat = initialLocation?.lat ?? areas[0]?.centerLat ?? 35.6138;
  const defaultLng = initialLocation?.lng ?? areas[0]?.centerLng ?? 139.6285;

  const [latitude, setLatitude] = useState<number>(defaultLat);
  const [longitude, setLongitude] = useState<number>(defaultLng);
  const [gpsTracking, setGpsTracking] = useState<boolean>(!initialLocation);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsStatusText, setGpsStatusText] = useState<string>(
    initialLocation ? '地図で指定した地点' : 'GPS自動測位中',
  );
  const [showMiniMap, setShowMiniMap] = useState<boolean>(false);
  const [showEnvPicker, setShowEnvPicker] = useState<boolean>(false);
  const [showOptionalRow, setShowOptionalRow] = useState<boolean>(false);

  // Core selection state
  const [environment, setEnvironment] = useState<EnvironmentType>(initialPrefs.environment);
  const [spotType, setSpotType] = useState<MicroSpotType>(initialPrefs.spotType);
  const [category, setCategory] = useState<LitterCategory | ''>('');
  const [quantityLevel, setQuantityLevel] = useState<QuantityLevel>('low');
  const [condition, setCondition] = useState<LitterCondition>('scattered');
  const [aiNearDrain, setAiNearDrain] = useState<boolean | undefined>(undefined);
  const [aiHasTrashBin, setAiHasTrashBin] = useState<boolean | undefined>(undefined);
  const [aiHasShrubs, setAiHasShrubs] = useState<boolean | undefined>(undefined);
  const [aiHasFence, setAiHasFence] = useState<boolean | undefined>(undefined);
  const [exactCount, setExactCount] = useState<number | null>(null);
  const [quickComment, setQuickComment] = useState<string>('');
  const [validationHint, setValidationHint] = useState<string | null>(null);

  // Photo & AI classification state
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoMetaText, setPhotoMetaText] = useState<string | null>(null);
  const [aiPhase, setAiPhase] = useState<AiPhotoPhase>('idle');
  const [aiClassification, setAiClassification] = useState<LitterAiClassification | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [overriddenFields, setOverriddenFields] = useState<Set<AiReviewableField>>(new Set());

  // Session & feedback state
  const [sessionReports, setSessionReports] = useState<LitterReport[]>([]);
  const [walkStartMs, setWalkStartMs] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [saving, setSaving] = useState<boolean>(false);
  const [justSaved, setJustSaved] = useState<boolean>(false);
  const [attachingPostPhoto, setAttachingPostPhoto] = useState<boolean>(false);
  const [savingSession, setSavingSession] = useState<boolean>(false);
  const [sessionSaved, setSessionSaved] = useState<boolean>(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const classifyAbortRef = useRef<AbortController | null>(null);
  const postPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const categorySectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      classifyAbortRef.current?.abort();
    };
  }, []);

  const nearestArea = useMemo(
    () => findNearestSurveyArea(latitude, longitude, areas) ?? areas[0],
    [latitude, longitude, areas],
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({ environment, spotType }),
      );
    } catch {
      // Ignore storage errors
    }
  }, [environment, spotType]);

  useEffect(() => {
    if (!gpsTracking) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatusText('GPS非対応（地図で調整できます）');
      setGpsTracking(false);
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setLatitude(Number(pos.coords.latitude.toFixed(6)));
        setLongitude(Number(pos.coords.longitude.toFixed(6)));
        const acc = Math.round(pos.coords.accuracy);
        setGpsAccuracy(acc);
        setGpsStatusText(`GPS追従中（約${acc}m）`);
      },
      () => {
        setGpsStatusText('位置情報を自動取得できませんでした');
        setGpsTracking(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [gpsTracking]);

  useEffect(() => {
    if (!walkStartMs) return;
    const id = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - walkStartMs) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [walkStartMs]);

  useEffect(() => {
    if (!showMiniMap || !mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [latitude, longitude],
      zoom: 16,
      zoomAnimation: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const pinIcon = L.divIcon({
      className: '',
      html: `<div style="width:26px;height:26px;border-radius:9999px;background:#0F766E;border:3px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:700;">●</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });

    const marker = L.marker([latitude, longitude], {
      draggable: true,
      icon: pinIcon,
    }).addTo(map);

    const applyManualPos = (lat: number, lng: number) => {
      setGpsTracking(false);
      setLatitude(Number(lat.toFixed(6)));
      setLongitude(Number(lng.toFixed(6)));
      setGpsStatusText('地図で指定した地点');
    };

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      applyManualPos(pos.lat, pos.lng);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      marker.setLatLng(e.latlng);
      applyManualPos(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      map.stop();
      map.off();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showMiniMap]);

  useEffect(() => {
    if (mapRef.current && markerRef.current) {
      markerRef.current.setLatLng([latitude, longitude]);
      mapRef.current.setView([latitude, longitude], mapRef.current.getZoom(), { animate: false });
    }
  }, [latitude, longitude]);

  const markOverridden = (field: AiReviewableField) => {
    setOverriddenFields((prev) => {
      if (prev.has(field)) return prev;
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };

  const handleStepCount = (delta: number) => {
    const nextVal = Math.max(0, (exactCount ?? 0) + delta);
    if (nextVal === 0) {
      setExactCount(null);
      return;
    }
    setExactCount(nextVal);
    setQuantityLevel(quantityLevelFromCount(nextVal));
    markOverridden('quantityLevel');
  };

  const applyAiClassification = (result: LitterAiClassification) => {
    setAiClassification(result);
    if (result.noLitterWarning) return;
    setSpotType(result.spotType.value);
    setCategory(result.category.value);
    setQuantityLevel(result.quantityLevel.value);
    setExactCount(null);
    setEnvironment(result.environment.value);
    setCondition(result.condition.value);
    setAiNearDrain(result.nearDrain);
    setAiHasTrashBin(result.hasTrashBin);
    setAiHasShrubs(result.hasShrubs);
    setAiHasFence(result.hasFence);
    setValidationHint(null);
    setOverriddenFields(new Set());
  };

  const runAiClassify = async (blob: Blob) => {
    classifyAbortRef.current?.abort();
    const controller = new AbortController();
    classifyAbortRef.current = controller;
    setAiPhase('classifying');
    setAiError(null);
    try {
      const result = await classifyLitterPhotoBlob(blob, controller.signal);
      if (controller.signal.aborted) return;
      applyAiClassification(result);
      setAiPhase('done');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setAiError(
        err instanceof Error
          ? err.message
          : 'AI自動分類に失敗しました。下の項目から手動で選んで保存できます。',
      );
      setAiPhase('error');
    }
  };

  const handleAiPhotoFileSelected = async (file: File) => {
    classifyAbortRef.current?.abort();
    setAiPhase('compressing');
    setAiError(null);
    setAiClassification(null);
    try {
      const compressed = await compressSurveyPhoto(file);
      setPhotoBlob(compressed.blob);
      setPhotoPreviewUrl(compressed.previewUrl);
      setPhotoMetaText(`圧縮済 ${compressed.sizeKb}KB（EXIF除去済）`);
      await runAiClassify(compressed.blob);
    } catch (err) {
      setPhotoMetaText(null);
      setAiError(
        err instanceof Error
          ? err.message
          : '画像の読み込みに失敗しました。別の写真をお試しください。',
      );
      setAiPhase('error');
    }
  };

  const handleRemovePhotoOnly = () => {
    classifyAbortRef.current?.abort();
    setPhotoBlob(null);
    setPhotoPreviewUrl(null);
    setPhotoMetaText(null);
    setAiPhase('idle');
    setAiClassification(null);
    setAiError(null);
    setOverriddenFields(new Set());
  };

  const handleApplyAiRunnerUp = (field: AiReviewableField, value: string) => {
    if (field === 'category') {
      setCategory(value as LitterCategory);
      setValidationHint(null);
    } else if (field === 'spotType') {
      setSpotType(value as MicroSpotType);
    } else if (field === 'quantityLevel') {
      setQuantityLevel(value as QuantityLevel);
      setExactCount(null);
    } else if (field === 'environment') {
      setEnvironment(value as EnvironmentType);
    } else if (field === 'condition') {
      setCondition(value as LitterCondition);
    }
    markOverridden(field);
  };

  const handleSave = async () => {
    if (saving) return;
    if (!category) {
      setValidationHint('ゴミの種類を1つ選んでください。');
      categorySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setValidationHint(null);
    setSaving(true);
    if (!walkStartMs) {
      setWalkStartMs(Date.now());
    }
    setSessionSaved(false);

    const spotMeta = MICRO_SPOT_META[spotType];
    try {
      const created = await onSaveLog({
        latitude,
        longitude,
        spotType,
        category,
        quantityLevel,
        count: exactCount,
        environment,
        condition,
        areaId: nearestArea?.id ?? 'area-1',
        comment: quickComment.trim(),
        nearDrain: aiNearDrain ?? (spotMeta.impliesNearDrain || undefined),
        hasTrashBin: aiHasTrashBin,
        hasShrubs: aiHasShrubs ?? (spotMeta.impliesShrubs || undefined),
        hasFence: aiHasFence ?? (spotMeta.impliesFence || undefined),
        photoBlob,
        photoPreviewUrl,
      });

      if (created) {
        setSessionReports((prev) => [created, ...prev]);
        setExactCount(null);
        setQuickComment('');
        setCondition('scattered');
        setAiNearDrain(undefined);
        setAiHasTrashBin(undefined);
        setAiHasShrubs(undefined);
        setAiHasFence(undefined);
        handleRemovePhotoOnly();
        setJustSaved(true);

        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(25);
          } catch {
            // Ignore vibrate failure
          }
        }
        window.setTimeout(() => {
          setJustSaved(false);
        }, 1200);
      }
    } finally {
      setSaving(false);
    }
  };

  const lastReport = sessionReports[0] ?? null;

  const handleUndoLast = async (reportId: string) => {
    await onUndoReport(reportId);
    setSessionReports((prev) => prev.filter((r) => r.id !== reportId));
  };

  const handlePostPhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !lastReport) return;
    setAttachingPostPhoto(true);
    try {
      const compressed = await compressSurveyPhoto(file);
      await onAttachPhoto(lastReport.id, compressed.blob, compressed.previewUrl);
      setSessionReports((prev) =>
        prev.map((r) =>
          r.id === lastReport.id ? { ...r, imageUrl: compressed.previewUrl } : r,
        ),
      );
    } finally {
      setAttachingPostPhoto(false);
      if (postPhotoInputRef.current) postPhotoInputRef.current.value = '';
    }
  };

  const handleFinishWalk = async () => {
    if (!onSaveWalkingSession || sessionReports.length === 0) return;
    setSavingSession(true);
    try {
      const mins = Math.max(1, Math.round(elapsedSeconds / 60) || 5);
      await onSaveWalkingSession({
        areaId: nearestArea?.id ?? 'area-1',
        durationMinutes: mins,
        surveyMethod: 'walking',
        notes: `スマホ現地調査で${sessionReports.length}件記録`,
      });
      setSessionSaved(true);
    } finally {
      setSavingSession(false);
    }
  };

  const selectionSummaryText = category
    ? `${MICRO_SPOT_META[spotType].shortLabel} · ${CATEGORY_META[category].label} · ${
        exactCount !== null ? `${exactCount}個` : QUANTITY_META[quantityLevel].label
      }`
    : `${MICRO_SPOT_META[spotType].shortLabel} · 種類を選択`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Main Single-Sheet Registration Flow */}
      <div className="lg:col-span-8 space-y-3">
        {/* Compact Last-Saved Bar (Only Appears After Saving) */}
        {lastReport && (
          <div
            aria-live="polite"
            className="bg-teal-950 text-white rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1 text-xs font-semibold">
              <Check className="w-4 h-4 text-teal-300 shrink-0" aria-hidden="true" />
              <span className="truncate">
                保存済み：{lastReport.spotType ? MICRO_SPOT_META[lastReport.spotType].shortLabel : ''} ·{' '}
                {CATEGORY_META[lastReport.category].label} ·{' '}
                {lastReport.count !== null
                  ? `${lastReport.count}個`
                  : QUANTITY_META[lastReport.quantityLevel].label}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={postPhotoInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePostPhotoSelected}
                className="hidden"
                id="walking-post-photo"
              />
              <label
                htmlFor="walking-post-photo"
                className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[11px] font-semibold bg-white/15 hover:bg-white/25 text-white rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{attachingPostPhoto ? '処理中' : '写真'}</span>
              </label>
              <button
                type="button"
                onClick={() => onEditReport(lastReport)}
                className="px-2.5 min-h-[34px] text-[11px] font-semibold bg-white/15 hover:bg-white/25 text-white rounded-lg whitespace-nowrap"
              >
                編集
              </button>
              <button
                type="button"
                onClick={() => handleUndoLast(lastReport.id)}
                className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[11px] font-semibold bg-rose-500/25 hover:bg-rose-500/40 text-rose-100 rounded-lg whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>取消</span>
              </button>
            </div>
          </div>
        )}

        {/* Unified Calm White Sheet (Zero Stacked Card Clutter) */}
        <section className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
          {/* 1. Photo AI Auto-Fill */}
          <AiClassificationPanel
            inputId="walking-ai-photo"
            embedded
            photoPreviewUrl={photoPreviewUrl}
            photoMetaText={photoMetaText}
            phase={aiPhase}
            classification={aiClassification}
            errorMessage={aiError}
            overriddenFields={overriddenFields}
            onFileSelected={handleAiPhotoFileSelected}
            onRetryClassify={photoBlob ? () => runAiClassify(photoBlob) : undefined}
            onRemovePhotoOnly={handleRemovePhotoOnly}
            onApplyRunnerUp={handleApplyAiRunnerUp}
          />

          {/* 2. Quiet Location & Environment Strip */}
          <div className="px-4 sm:px-5 py-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1 flex items-center gap-2 text-xs sm:text-sm">
                <Navigation
                  className={`w-4 h-4 shrink-0 ${
                    gpsTracking ? 'text-teal-700' : 'text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="font-semibold text-slate-900 truncate">
                  {nearestArea?.name ?? '調査エリア'}
                </span>
                {gpsAccuracy !== null && (
                  <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                    ±{gpsAccuracy}m
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowEnvPicker((v) => !v)}
                  aria-expanded={showEnvPicker}
                  className="inline-flex items-center gap-1 px-2.5 min-h-[40px] text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 whitespace-nowrap"
                >
                  <span>{SHORT_ENV_LABELS[environment]}</span>
                  {showEnvPicker ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGpsTracking(true);
                    setGpsStatusText('GPS測位中…');
                  }}
                  aria-label="現在地を取得"
                  className={`inline-flex items-center justify-center min-w-[40px] min-h-[40px] px-2 rounded-lg border transition-colors ${
                    gpsTracking
                      ? 'bg-teal-50 border-teal-200 text-teal-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <LocateFixed className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowMiniMap((v) => !v)}
                  aria-label="地図で位置調整"
                  aria-expanded={showMiniMap}
                  className={`inline-flex items-center justify-center min-w-[40px] min-h-[40px] px-2 rounded-lg transition-colors ${
                    showMiniMap
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <MapPin className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {showEnvPicker && (
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 pt-1">
                {ENVIRONMENT_LIST.map((env) => {
                  const active = environment === env.id;
                  return (
                    <button
                      key={env.id}
                      type="button"
                      onClick={() => {
                        setEnvironment(env.id);
                        markOverridden('environment');
                        setShowEnvPicker(false);
                      }}
                      aria-pressed={active}
                      className={`py-2 px-1 min-h-[40px] text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {SHORT_ENV_LABELS[env.id]}
                    </button>
                  );
                })}
              </div>
            )}

            {showMiniMap && (
              <div className="pt-1">
                <div
                  ref={mapContainerRef}
                  className="w-full h-44 rounded-xl overflow-hidden border border-slate-200 z-0"
                />
                <p className="text-[11px] text-slate-500 mt-1">{gpsStatusText}</p>
              </div>
            )}
          </div>

          {/* 3. Spot Selection (Grouped by Accumulation/Outflow Mechanism) */}
          <div className="p-4 sm:p-5 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-xs font-bold text-slate-500">場所</h2>
              <span className="text-xs font-semibold text-slate-900">
                {MICRO_SPOT_META[spotType].label}
                <span className="text-slate-400 font-normal ml-1">
                  ({SPOT_GROUP_META[MICRO_SPOT_META[spotType].group].shortLabel})
                </span>
              </span>
            </div>
            <div data-testid="mobile-spot-grid" className="space-y-3">
              {SPOT_GROUPS_WITH_ITEMS.map(({ group, items }) => (
                <div key={group.id} className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: group.color }}
                      aria-hidden="true"
                    />
                    <span>{group.label}</span>
                  </div>
                  <div
                    className={`grid gap-2 ${
                      items.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
                    }`}
                  >
                    {items.map((item) => {
                      const active = spotType === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-spot-id={item.id}
                          onClick={() => {
                            setSpotType(item.id);
                            markOverridden('spotType');
                          }}
                          aria-pressed={active}
                          className={`flex items-center justify-center gap-1.5 px-2 min-h-[44px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-teal-700 border-teal-700 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <MicroSpotIcon
                            spotType={item.id}
                            className={`w-3.5 h-3.5 shrink-0 ${
                              active ? 'text-white' : 'text-slate-400'
                            }`}
                          />
                          <span className="truncate">{item.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 4. Category Selection (Grouped into 4 Analytical Litter Groups) */}
          <div ref={categorySectionRef} className="p-4 sm:p-5 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-xs font-bold text-slate-500">ゴミの種類</h2>
              <span className="text-xs font-semibold text-slate-900">
                {category ? CATEGORY_META[category].label : '未選択'}
              </span>
            </div>

            {validationHint && (
              <p role="alert" className="text-xs font-semibold text-rose-600">
                {validationHint}
              </p>
            )}

            <div data-testid="mobile-category-grid" className="space-y-3">
              {CATEGORY_GROUPS_WITH_ITEMS.map(({ group, items }) => (
                <div key={group.id} className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: group.color }}
                      aria-hidden="true"
                    />
                    <span>{group.label}</span>
                  </div>
                  <div
                    className={`grid gap-2 ${
                      items.length === 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'
                    }`}
                  >
                    {items.map((item) => {
                      const active = category === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-category-id={item.id}
                          onClick={() => {
                            setCategory(item.id);
                            markOverridden('category');
                            setValidationHint(null);
                          }}
                          aria-pressed={active}
                          className={`flex items-center gap-2 px-2.5 min-h-[46px] rounded-xl border text-left transition-colors ${
                            active
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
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
                          <span className="text-xs font-semibold truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 5. Quantity Selection */}
          <div className="p-4 sm:p-5 space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-xs font-bold text-slate-500">量</h2>
              <span className="text-xs font-semibold text-slate-900 tabular-nums">
                {exactCount !== null
                  ? `${exactCount}個`
                  : `${QUANTITY_META[quantityLevel].label}（${QUANTITY_META[quantityLevel].rangeLabel}）`}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {QUANTITY_LIST.map((qty) => {
                const active = quantityLevel === qty.id;
                return (
                  <button
                    key={qty.id}
                    type="button"
                    onClick={() => {
                      setQuantityLevel(qty.id);
                      setExactCount(null);
                      markOverridden('quantityLevel');
                    }}
                    aria-pressed={active}
                    className={`py-2 px-1 min-h-[48px] rounded-xl border text-center transition-colors ${
                      active
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span className="block text-xs font-bold">{qty.label}</span>
                    <span
                      className={`block text-[10px] tabular-nums mt-0.5 ${
                        active ? 'text-teal-100' : 'text-slate-500'
                      }`}
                    >
                      {qty.rangeLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 6. Quiet Optional Disclosure (Count & Memo) */}
          <div className="px-4 sm:px-5 py-3">
            <button
              type="button"
              onClick={() => setShowOptionalRow((v) => !v)}
              aria-expanded={showOptionalRow}
              className="w-full flex items-center justify-between gap-2 min-h-[40px] text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <span>個数・メモを追加（任意）</span>
              {showOptionalRow ? (
                <ChevronUp className="w-4 h-4 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
              )}
            </button>

            {showOptionalRow && (
              <div className="pt-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-600">正確な個数</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleStepCount(-1)}
                      disabled={!exactCount || exactCount <= 0}
                      aria-label="個数を1減らす"
                      className="w-10 h-10 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 flex items-center justify-center text-slate-800"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="min-w-[48px] text-center text-sm font-bold tabular-nums text-slate-900">
                      {exactCount !== null ? `${exactCount}個` : '未指定'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleStepCount(1)}
                      aria-label="個数を1増やす"
                      className="w-10 h-10 rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 flex items-center justify-center text-teal-800"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="walking-quick-memo" className="sr-only">
                    メモ
                  </label>
                  <input
                    id="walking-quick-memo"
                    type="text"
                    value={quickComment}
                    onChange={(e) => setQuickComment(e.target.value)}
                    maxLength={200}
                    placeholder="メモ（例：風で吹き溜まり）"
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Desktop Right Summary & Session Rail */}
      <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
        <section className="hidden lg:block bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <dl className="space-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">場所</dt>
              <dd className="font-semibold text-slate-900">{MICRO_SPOT_META[spotType].label}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">種類</dt>
              <dd className={`font-semibold ${category ? 'text-slate-900' : 'text-slate-400'}`}>
                {category ? CATEGORY_META[category].label : '未選択'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">量</dt>
              <dd className="font-semibold text-slate-900 tabular-nums">
                {exactCount !== null
                  ? `${exactCount}個`
                  : `${QUANTITY_META[quantityLevel].label}（${QUANTITY_META[quantityLevel].rangeLabel}）`}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">環境</dt>
              <dd className="font-semibold text-slate-900">{ENVIRONMENT_META[environment].label}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">状態</dt>
              <dd className="font-semibold text-slate-900">{CONDITION_LABELS[condition]}</dd>
            </div>
          </dl>

          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className={`w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-4 text-sm font-bold rounded-xl transition-colors whitespace-nowrap ${
              justSaved
                ? 'bg-emerald-700 text-white'
                : category
                  ? 'bg-teal-700 hover:bg-teal-800 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 text-white'
            }`}
          >
            {justSaved ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>保存しました</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>{saving ? '保存中…' : '保存する'}</span>
              </>
            )}
          </button>
        </section>

        {/* Minimal Session History */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-900 tabular-nums">
                今回の記録 {sessionReports.length}件
              </span>
              {walkStartMs && (
                <span className="inline-flex items-center gap-1 text-slate-500 tabular-nums">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  {formatElapsed(elapsedSeconds)}
                </span>
              )}
            </div>
            {onSaveWalkingSession && sessionReports.length > 0 && (
              <button
                type="button"
                onClick={handleFinishWalk}
                disabled={savingSession || sessionSaved}
                className="px-2.5 min-h-[34px] text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-60 whitespace-nowrap"
              >
                {sessionSaved ? '時間保存済' : savingSession ? '保存中…' : '調査終了'}
              </button>
            )}
          </div>

          {sessionReports.length === 0 ? (
            <p className="text-xs text-slate-500">保存した記録がここに表示されます。</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {sessionReports.slice(0, 6).map((r) => (
                <div
                  key={r.id}
                  className="py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1 truncate">
                    <span className="font-semibold text-slate-900">
                      {CATEGORY_META[r.category].label}
                    </span>
                    <span className="text-slate-500 ml-1.5 tabular-nums">
                      {r.spotType ? MICRO_SPOT_META[r.spotType].shortLabel : ''} ·{' '}
                      {r.count !== null ? `${r.count}個` : QUANTITY_META[r.quantityLevel].label}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onEditReport(r)}
                      className="px-2 min-h-[32px] text-[11px] font-medium text-slate-600 hover:text-slate-900"
                    >
                      編集
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUndoLast(r.id)}
                      className="px-2 min-h-[32px] text-[11px] font-medium text-rose-700 hover:text-rose-900"
                    >
                      取消
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </aside>

      {/* Mobile Compact Bottom Save Bar */}
      <div className="lg:hidden fixed bottom-16 md:bottom-3 left-0 right-0 z-30 px-3 pb-1.5 pt-2 bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent pointer-events-none">
        <div className="max-w-3xl mx-auto pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl px-3.5 py-2 shadow-sm flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 text-xs font-semibold text-slate-800 truncate">
            {selectionSummaryText}
          </div>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className={`inline-flex items-center justify-center gap-1.5 px-5 min-h-[44px] text-sm font-bold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
              justSaved
                ? 'bg-emerald-700 text-white'
                : category
                  ? 'bg-teal-700 hover:bg-teal-800 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 text-white'
            }`}
          >
            {justSaved ? (
              <>
                <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>保存済</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{saving ? '保存中…' : '保存する'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
