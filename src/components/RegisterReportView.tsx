import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  Loader2,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  Save,
  X,
} from 'lucide-react';
import {
  CATEGORY_GROUP_LIST,
  CATEGORY_LIST,
  CATEGORY_META,
  CLEANUP_STATE_LABELS,
  CONDITION_LABELS,
  COUNT_TYPE_LABELS,
  ENVIRONMENT_LIST,
  ENVIRONMENT_META,
  FOOT_TRAFFIC_LABELS,
  MICRO_SPOT_LIST,
  MICRO_SPOT_META,
  QUANTITY_LIST,
  QUANTITY_META,
  SPOT_GROUP_LIST,
  SPOT_GROUP_META,
  type CleanupState,
  type CountType,
  type EnvironmentType,
  type FootTraffic,
  type LitterCategory,
  type LitterCondition,
  type LitterReport,
  type MicroSpotType,
  type NavTab,
  type QuantityLevel,
  type ShotScale,
  type SurveyArea,
} from '../types/litter';
import {
  checkDuplicateOrRepeatSurvey,
  findNearestSurveyArea,
  quantityLevelFromCount,
  validateReportInput,
} from '../utils/litterAnalytics';
import { compressSurveyPhoto } from '../utils/imageCompressor';
import { classifyLitterPhotoBlob } from '../utils/aiClassifyClient';
import type { LitterAiClassification } from '../utils/aiLitterDecision';
import {
  acquirePreciseGpsPosition,
  classifyLocationPrecision,
  formatLocationAccuracyLabel,
  type ReportLocationSource,
} from '../utils/preciseLocation';
import {
  AiClassificationPanel,
  type AiPhotoPhase,
  type AiReviewableField,
} from './AiClassificationPanel';
import { CategoryIcon, MicroSpotIcon } from './CategoryIcon';
import { BulkPhotoRegister, type BatchRegisterSubmitItem } from './BulkPhotoRegister';

interface RegisterReportPayload {
  latitude: number;
  longitude: number;
  category: LitterCategory;
  subCategory?: string;
  count: number | null;
  quantityLevel: QuantityLevel;
  shotScale?: ShotScale;
  countType: CountType;
  condition: LitterCondition;
  environment: EnvironmentType;
  spotType: MicroSpotType;
  areaId: string;
  comment: string;
  observedAt: string;
  hasTrashBin?: boolean;
  nearDrain?: boolean;
  hasShrubs?: boolean;
  hasFence?: boolean;
  footTraffic?: FootTraffic;
  cleanupState?: CleanupState;
  existingImageUrl?: string;
  photoHash?: string;
  photoBlob?: Blob | null;
  photoPreviewUrl?: string | null;
}

interface RegisterReportViewProps {
  existingReports: LitterReport[];
  areas: SurveyArea[];
  initialLocation: { lat: number; lng: number } | null;
  editingReport: LitterReport | null;
  isSignedIn: boolean;
  onCancelEdit: () => void;
  onSubmitReport: (
    data: RegisterReportPayload,
    editingId?: string,
    options?: { continueAfterSubmit?: boolean; silentToast?: boolean },
  ) => Promise<LitterReport | undefined>;
  onSubmitBatch?: (
    items: BatchRegisterSubmitItem[],
    onProgress?: (saved: number, total: number) => void,
  ) => Promise<LitterReport[]>;
  onUndoReport?: (reportId: string) => Promise<void>;
  onAttachPhoto?: (reportId: string, photoBlob: Blob, photoPreviewUrl: string) => Promise<void>;
  onEditReport?: (report: LitterReport) => void;
  onSaveWalkingSession?: (input: {
    areaId: string;
    durationMinutes: number;
    surveyMethod: 'walking' | 'fixed_point' | 'cleanup_audit';
    notes: string;
  }) => Promise<void>;
  onNavigateTab?: (tab: NavTab) => void;
}

const SPOT_GROUPS_WITH_ITEMS = SPOT_GROUP_LIST.map((group) => ({
  group,
  items: MICRO_SPOT_LIST.filter((s) => s.group === group.id),
}));

const CATEGORY_GROUPS_WITH_ITEMS = CATEGORY_GROUP_LIST.map((group) => ({
  group,
  items: CATEGORY_LIST.filter((c) => c.group === group.id),
}));

const MOBILE_TOP_SPOTS: MicroSpotType[] = [
  'roadside',
  'drain',
  'grass',
  'vending_bin',
  'fence',
  'bench',
];

const MOBILE_TOP_CATEGORIES: LitterCategory[] = [
  'pet_bottle',
  'tobacco',
  'plastic',
  'metal',
  'paper',
  'food',
];

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function RegisterReportView({
  existingReports,
  areas,
  initialLocation,
  editingReport,
  onCancelEdit,
  onSubmitReport,
  onSubmitBatch,
  onUndoReport,
  onNavigateTab,
}: RegisterReportViewProps) {
  const [registerMode, setRegisterMode] = useState<'bulk_photo' | 'manual'>(
    editingReport ? 'manual' : 'bulk_photo',
  );
  const defaultLat =
    editingReport?.latitude ?? initialLocation?.lat ?? areas[0]?.centerLat ?? 35.6895;
  const defaultLng =
    editingReport?.longitude ?? initialLocation?.lng ?? areas[0]?.centerLng ?? 139.6917;

  const [latitude, setLatitude] = useState<number>(defaultLat);
  const [longitude, setLongitude] = useState<number>(defaultLng);
  const [locationSource, setLocationSource] = useState<ReportLocationSource>(
    editingReport || initialLocation ? 'manual' : 'default',
  );
  const [locationAccuracyMeters, setLocationAccuracyMeters] = useState<number | null>(null);
  const [showMapPicker, setShowMapPicker] = useState<boolean>(
    Boolean(editingReport || initialLocation),
  );
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);

  // Core 4 fields
  const [spotType, setSpotType] = useState<MicroSpotType | ''>(editingReport?.spotType ?? '');
  const [category, setCategory] = useState<LitterCategory | ''>(editingReport?.category ?? '');
  const [quantityLevel, setQuantityLevel] = useState<QuantityLevel | ''>(
    editingReport?.quantityLevel ?? '',
  );
  const [environment, setEnvironment] = useState<EnvironmentType | ''>(
    editingReport?.environment ?? '',
  );
  const [envTouchedManually, setEnvTouchedManually] = useState<boolean>(Boolean(editingReport));

  // Optional & advanced fields
  const [count, setCount] = useState<number | null>(editingReport?.count ?? null);
  const [countType, setCountType] = useState<CountType>(editingReport?.countType ?? 'visual');
  const [condition, setCondition] = useState<LitterCondition>(
    editingReport?.condition ?? 'scattered',
  );
  const [subCategory, setSubCategory] = useState<string>(editingReport?.subCategory ?? '');
  const [areaId, setAreaId] = useState<string>(() => {
    if (editingReport?.areaId) return editingReport.areaId;
    const nearest = findNearestSurveyArea(defaultLat, defaultLng, areas);
    return nearest?.id ?? areas[0]?.id ?? 'area-1';
  });
  const [areaTouchedManually, setAreaTouchedManually] = useState<boolean>(Boolean(editingReport));
  const [observedAtLocal, setObservedAtLocal] = useState<string>(() =>
    toDatetimeLocalValue(editingReport?.observedAt ?? new Date().toISOString()),
  );
  const [comment, setComment] = useState<string>(editingReport?.comment ?? '');
  const [hasTrashBin, setHasTrashBin] = useState<boolean | undefined>(editingReport?.hasTrashBin);
  const [nearDrain, setNearDrain] = useState<boolean | undefined>(editingReport?.nearDrain);
  const [hasShrubs, setHasShrubs] = useState<boolean | undefined>(editingReport?.hasShrubs);
  const [hasFence, setHasFence] = useState<boolean | undefined>(editingReport?.hasFence);
  const [footTraffic, setFootTraffic] = useState<FootTraffic | undefined>(
    editingReport?.footTraffic,
  );
  const [cleanupState, setCleanupState] = useState<CleanupState>(
    editingReport?.cleanupState ?? 'routine',
  );

  // Photo & AI state
  const [existingImageUrl, setExistingImageUrl] = useState<string | undefined>(
    editingReport?.imageUrl,
  );
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(
    editingReport?.imageUrl ?? null,
  );
  const [photoMetaText, setPhotoMetaText] = useState<string | null>(null);
  const [aiPhase, setAiPhase] = useState<AiPhotoPhase>('idle');
  const [aiClassification, setAiClassification] = useState<LitterAiClassification | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [overriddenFields, setOverriddenFields] = useState<Set<AiReviewableField>>(new Set());

  // UI toggles
  const [showAdvanced, setShowAdvanced] = useState<boolean>(Boolean(editingReport));
  const [showAllMobileSpots, setShowAllMobileSpots] = useState<boolean>(
    Boolean(editingReport?.spotType && !MOBILE_TOP_SPOTS.includes(editingReport.spotType)),
  );
  const [showAllMobileCategories, setShowAllMobileCategories] = useState<boolean>(
    Boolean(editingReport?.category && !MOBILE_TOP_CATEGORIES.includes(editingReport.category)),
  );
  const [continueAfterSubmit, setContinueAfterSubmit] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitErrors, setSubmitErrors] = useState<Record<string, string>>({});

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const classifyAbortRef = useRef<AbortController | null>(null);
  const gpsAbortRef = useRef<AbortController | null>(null);
  const userLockedLocationRef = useRef<boolean>(Boolean(editingReport || initialLocation));
  const spotSectionRef = useRef<HTMLDivElement | null>(null);
  const categorySectionRef = useRef<HTMLDivElement | null>(null);
  const quantitySectionRef = useRef<HTMLDivElement | null>(null);
  const envSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      classifyAbortRef.current?.abort();
      gpsAbortRef.current?.abort();
    };
  }, []);

  const acquireManualGps = useCallback((options?: { background?: boolean }) => {
    const background = options?.background ?? false;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!background) {
        setLocationMessage('GPS非対応のため地図から指定してください');
        setShowMapPicker(true);
      }
      return;
    }
    gpsAbortRef.current?.abort();
    const ctrl = new AbortController();
    gpsAbortRef.current = ctrl;
    setLocating(true);
    if (!background) {
      setLocationMessage('現在地を高精度測位中…');
    }
    void acquirePreciseGpsPosition({
      targetAccuracyMeters: 12,
      maxWaitMs: 6500,
      signal: ctrl.signal,
      onProgress: (progress) => {
        if (ctrl.signal.aborted || (background && userLockedLocationRef.current)) return;
        setLatitude(progress.lat);
        setLongitude(progress.lng);
        setLocationSource('gps');
        setLocationAccuracyMeters(progress.accuracyMeters);
        setLocationMessage(`現在地を測位中（±${progress.accuracyMeters}m）…`);
      },
    })
      .then((res) => {
        if (ctrl.signal.aborted || (background && userLockedLocationRef.current)) return;
        setLatitude(res.lat);
        setLongitude(res.lng);
        setLocationSource('gps');
        setLocationAccuracyMeters(res.accuracyMeters);
        setLocationMessage(null);
        setLocating(false);
        if (res.quality === 'low') {
          setShowMapPicker(true);
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setLocating(false);
        if (!background) {
          setLocationMessage(
            err instanceof Error ? err.message : '現在地を取得できませんでした',
          );
          setShowMapPicker(true);
        } else {
          setLocationMessage(null);
        }
      });
  }, []);

  // Auto-acquire high-precision GPS once when opening manual mode without a preset coordinate
  useEffect(() => {
    if (registerMode !== 'manual' || editingReport || initialLocation) {
      return;
    }
    acquireManualGps({ background: true });
  }, [registerMode, editingReport, initialLocation, acquireManualGps]);

  useEffect(() => {
    if (areaTouchedManually) return;
    const nearest = findNearestSurveyArea(latitude, longitude, areas);
    if (nearest && nearest.id !== areaId) {
      setAreaId(nearest.id);
    }
  }, [latitude, longitude, areas, areaTouchedManually, areaId]);

  useEffect(() => {
    if (!showMapPicker || !mapContainerRef.current) return;
    if (mapRef.current) return;
    const container = mapContainerRef.current;

    const map = L.map(container, {
      center: [latitude, longitude],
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

    const marker = L.marker([latitude, longitude], {
      draggable: true,
      icon: pinIcon,
    }).addTo(map);

    const commitManual = (lat: number, lng: number) => {
      gpsAbortRef.current?.abort();
      setLocating(false);
      userLockedLocationRef.current = true;
      setLatitude(Number(lat.toFixed(6)));
      setLongitude(Number(lng.toFixed(6)));
      setLocationSource('manual');
      setLocationAccuracyMeters(null);
      setLocationMessage(null);
    };

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      commitManual(pos.lat, pos.lng);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const nextLat = Number(e.latlng.lat.toFixed(6));
      const nextLng = Number(e.latlng.lng.toFixed(6));
      marker.setLatLng([nextLat, nextLng]);
      commitManual(nextLat, nextLng);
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
  }, [showMapPicker]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    marker.setLatLng([latitude, longitude]);
    if (locationSource !== 'manual') {
      map.setView([latitude, longitude], map.getZoom(), { animate: false });
    }
    if (accuracyCircleRef.current) {
      accuracyCircleRef.current.remove();
      accuracyCircleRef.current = null;
    }
    if (
      locationSource !== 'manual' &&
      typeof locationAccuracyMeters === 'number' &&
      Number.isFinite(locationAccuracyMeters) &&
      locationAccuracyMeters > 0
    ) {
      accuracyCircleRef.current = L.circle([latitude, longitude], {
        radius: Math.min(locationAccuracyMeters, 500),
        color:
          locationAccuracyMeters <= 15
            ? '#0F766E'
            : locationAccuracyMeters <= 40
              ? '#0284C7'
              : '#D97706',
        fillColor:
          locationAccuracyMeters <= 15
            ? '#14B8A6'
            : locationAccuracyMeters <= 40
              ? '#38BDF8'
              : '#F59E0B',
        fillOpacity: 0.14,
        weight: 1.5,
        dashArray: '4 4',
        interactive: false,
      }).addTo(map);
    }
  }, [latitude, longitude, locationAccuracyMeters, locationSource, showMapPicker]);

  const observedAtIso = useMemo(() => {
    if (!observedAtLocal) return new Date().toISOString();
    const parsed = new Date(observedAtLocal);
    return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
  }, [observedAtLocal]);

  const proximityCheck = useMemo(() => {
    if (!category) return { kind: 'none' as const, nearbyReports: [], message: null };
    return checkDuplicateOrRepeatSurvey(
      latitude,
      longitude,
      category,
      observedAtIso,
      existingReports,
      editingReport?.id,
    );
  }, [latitude, longitude, category, observedAtIso, existingReports, editingReport?.id]);

  const handleGetGps = () => {
    userLockedLocationRef.current = false;
    acquireManualGps({ background: false });
  };

  const markOverridden = (field: AiReviewableField) => {
    setOverriddenFields((prev) => {
      if (prev.has(field)) return prev;
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };

  const handleSelectSpot = (spot: MicroSpotType) => {
    setSpotType(spot);
    markOverridden('spotType');
    const meta = MICRO_SPOT_META[spot];
    if (!envTouchedManually) {
      setEnvironment(meta.suggestedEnvironment);
    }
    if (meta.impliesNearDrain) setNearDrain(true);
    if (meta.impliesShrubs) setHasShrubs(true);
    if (meta.impliesFence) setHasFence(true);
    setSubmitErrors((prev) => {
      const next = { ...prev };
      delete next.spotType;
      if (!envTouchedManually) delete next.environment;
      return next;
    });
  };

  const handleStepCount = (delta: number) => {
    const nextVal = Math.max(0, (count ?? 0) + delta);
    if (nextVal === 0) {
      setCount(null);
      setCountType('visual');
      return;
    }
    setCount(nextVal);
    setCountType('measured');
    setQuantityLevel(quantityLevelFromCount(nextVal));
    markOverridden('quantityLevel');
    setSubmitErrors((prev) => {
      const next = { ...prev };
      delete next.quantityLevel;
      delete next.count;
      return next;
    });
  };

  const applyAiClassification = (result: LitterAiClassification) => {
    setAiClassification(result);
    if (result.noLitterWarning) return;
    setSpotType(result.spotType.value);
    setCategory(result.category.value);
    if (!MOBILE_TOP_SPOTS.includes(result.spotType.value)) setShowAllMobileSpots(true);
    if (!MOBILE_TOP_CATEGORIES.includes(result.category.value)) setShowAllMobileCategories(true);
    setQuantityLevel(result.quantityLevel.value);
    setCount(null);
    setCountType('visual');
    setEnvironment(result.environment.value);
    setEnvTouchedManually(true);
    setCondition(result.condition.value);
    setNearDrain(result.nearDrain);
    setHasTrashBin(result.hasTrashBin);
    setHasShrubs(result.hasShrubs);
    setHasFence(result.hasFence);
    setOverriddenFields(new Set());
    setSubmitErrors({});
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
          : 'AI自動分類に失敗しました。手動で項目を選択してください。',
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
      setExistingImageUrl(undefined);
      if (compressed.exifLocation) {
        gpsAbortRef.current?.abort();
        setLocating(false);
        userLockedLocationRef.current = true;
        setLatitude(Number(compressed.exifLocation.lat.toFixed(6)));
        setLongitude(Number(compressed.exifLocation.lng.toFixed(6)));
        setLocationSource('exif');
        setLocationAccuracyMeters(compressed.exifLocation.accuracyMeters ?? null);
        setLocationMessage(null);
      }
      if (compressed.exifCapturedAt) {
        setObservedAtLocal(toDatetimeLocalValue(compressed.exifCapturedAt));
      }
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

  const handleClearPhoto = () => {
    classifyAbortRef.current?.abort();
    setPhotoBlob(null);
    setPhotoPreviewUrl(null);
    setExistingImageUrl(undefined);
    setPhotoMetaText(null);
    setAiPhase('idle');
    setAiClassification(null);
    setAiError(null);
    setOverriddenFields(new Set());
  };

  const handleApplyAiRunnerUp = (field: AiReviewableField, value: string) => {
    if (field === 'category') {
      setCategory(value as LitterCategory);
    } else if (field === 'spotType') {
      setSpotType(value as MicroSpotType);
    } else if (field === 'quantityLevel') {
      setQuantityLevel(value as QuantityLevel);
      setCount(null);
      setCountType('visual');
    } else if (field === 'environment') {
      setEnvironment(value as EnvironmentType);
      setEnvTouchedManually(true);
    } else if (field === 'condition') {
      setCondition(value as LitterCondition);
    }
    markOverridden(field);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateReportInput({
      latitude,
      longitude,
      category,
      subCategory,
      count,
      quantityLevel,
      countType,
      condition,
      environment,
      spotType,
      areaId,
      comment,
      observedAt: observedAtIso,
    });

    if (!validation.valid) {
      setSubmitErrors(validation.errors);
      const firstRef = validation.errors.spotType
        ? spotSectionRef
        : validation.errors.category
          ? categorySectionRef
          : validation.errors.quantityLevel || validation.errors.count
            ? quantitySectionRef
            : validation.errors.environment
              ? envSectionRef
              : null;
      firstRef?.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setSubmitErrors({});
    setSubmitting(true);
    try {
      await onSubmitReport(
        {
          latitude,
          longitude,
          category: category as LitterCategory,
          subCategory: subCategory.trim() || undefined,
          count,
          quantityLevel: quantityLevel as QuantityLevel,
          countType,
          condition,
          environment: environment as EnvironmentType,
          spotType: spotType as MicroSpotType,
          areaId,
          comment: comment.trim(),
          observedAt: observedAtIso,
          hasTrashBin,
          nearDrain,
          hasShrubs,
          hasFence,
          footTraffic,
          cleanupState,
          existingImageUrl,
          photoBlob,
          photoPreviewUrl,
        },
        editingReport?.id,
        { continueAfterSubmit: !editingReport && continueAfterSubmit },
      );

      if (!editingReport && continueAfterSubmit) {
        setSpotType('');
        setCategory('');
        setQuantityLevel('');
        setCount(null);
        setCountType('visual');
        setSubCategory('');
        setComment('');
        setEnvTouchedManually(false);
        setEnvironment('');
        setNearDrain(undefined);
        setHasTrashBin(undefined);
        setHasShrubs(undefined);
        setHasFence(undefined);
        setObservedAtLocal(toDatetimeLocalValue(new Date().toISOString()));
        handleClearPhoto();
        if (locationSource !== 'manual') {
          userLockedLocationRef.current = false;
          acquireManualGps({ background: true });
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isReadyToSubmit = Boolean(spotType && category && quantityLevel && environment);
  const missingCount =
    (spotType ? 0 : 1) +
    (category ? 0 : 1) +
    (quantityLevel ? 0 : 1) +
    (environment ? 0 : 1);

  const scrollToFirstMissing = () => {
    const targetRef = !spotType
      ? spotSectionRef
      : !category
        ? categorySectionRef
        : !quantityLevel
          ? quantitySectionRef
          : !environment
            ? envSectionRef
            : null;
    targetRef?.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleBatchSubmit = async (
    batchItems: BatchRegisterSubmitItem[],
    onProgress?: (saved: number, total: number) => void,
  ): Promise<LitterReport[]> => {
    if (onSubmitBatch) {
      return onSubmitBatch(batchItems, onProgress);
    }
    const created: LitterReport[] = [];
    for (let i = 0; i < batchItems.length; i++) {
      const item = batchItems[i];
      const saved = await onSubmitReport(
        {
          ...item,
          cleanupState: 'routine',
        },
        undefined,
        { continueAfterSubmit: true, silentToast: true },
      );
      if (saved) created.push(saved);
      onProgress?.(i + 1, batchItems.length);
    }
    return created;
  };

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-6 pt-3 sm:pt-4 pb-36 lg:pb-12">
      {/* Smartphone-Friendly Header & 2-Way Segmented Mode Switch */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3.5 sm:mb-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            {editingReport ? '記録を編集' : 'ゴミを登録'}
          </h1>
          {editingReport && (
            <button
              type="button"
              onClick={onCancelEdit}
              className="px-3.5 min-h-[44px] text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 whitespace-nowrap"
            >
              キャンセル
            </button>
          )}
        </div>

        {!editingReport && (
          <div
            role="tablist"
            aria-label="登録方法の切替"
            className="grid grid-cols-2 gap-1 p-1 bg-slate-200/80 rounded-xl sm:w-auto sm:min-w-[280px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={registerMode === 'bulk_photo'}
              onClick={() => setRegisterMode('bulk_photo')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
                registerMode === 'bulk_photo'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              写真で記録
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={registerMode === 'manual'}
              onClick={() => setRegisterMode('manual')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
                registerMode === 'manual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              手動で記録
            </button>
          </div>
        )}
      </div>

      {!editingReport && registerMode === 'bulk_photo' ? (
        <BulkPhotoRegister
          areas={areas}
          initialLocation={initialLocation}
          existingPhotoHashes={
            new Set(
              existingReports
                .map((r) => r.photoHash)
                .filter((h): h is string => Boolean(h)),
            )
          }
          onSubmitBatch={handleBatchSubmit}
          onUndoReport={onUndoReport}
          onNavigateTab={onNavigateTab}
        />
      ) : (
        <form onSubmit={handleFormSubmit} className="space-y-3.5 sm:space-y-4">
          {/* Quick 4-Field Progress Strip (Tap to jump to any missing field on mobile) */}
          <div className="grid grid-cols-4 gap-1.5">
            {[
              { label: '場所', done: Boolean(spotType), ref: spotSectionRef },
              { label: '種類', done: Boolean(category), ref: categorySectionRef },
              { label: '量', done: Boolean(quantityLevel), ref: quantitySectionRef },
              { label: '環境', done: Boolean(environment), ref: envSectionRef },
            ].map((step) => (
              <button
                key={step.label}
                type="button"
                onClick={() =>
                  step.ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                }
                className={`inline-flex items-center justify-center gap-1 min-h-[40px] px-2 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                  step.done
                    ? 'bg-teal-50 border-teal-200 text-teal-900'
                    : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                }`}
              >
                {step.done && <Check className="w-3.5 h-3.5 text-teal-700 shrink-0" />}
                <span>{step.label}</span>
              </button>
            ))}
          </div>

          {/* Unified Calm Form Sheet */}
          <section className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
            {/* Photo AI Auto-Classification */}
            <AiClassificationPanel
              inputId="detailed-ai-photo"
              embedded
              photoPreviewUrl={photoPreviewUrl}
              photoMetaText={photoMetaText}
              phase={aiPhase}
              classification={aiClassification}
              errorMessage={aiError}
              overriddenFields={overriddenFields}
              onFileSelected={handleAiPhotoFileSelected}
              onRetryClassify={photoBlob ? () => runAiClassify(photoBlob) : undefined}
              onRemovePhotoOnly={handleClearPhoto}
              onApplyRunnerUp={handleApplyAiRunnerUp}
            />

            {/* Location Strip */}
            <div className="p-3.5 sm:p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 text-xs">
                  <div className="font-semibold text-slate-900 truncate">
                    {areas.find((a) => a.id === areaId)?.name ?? '調査エリア'}
                  </div>
                  <div
                    className={`text-[11px] tabular-nums mt-0.5 truncate flex items-center gap-1 ${
                      !locating &&
                      (locationSource === 'default' ||
                        (locationSource === 'gps' &&
                          classifyLocationPrecision(locationAccuracyMeters) === 'low'))
                        ? 'text-amber-800 font-medium'
                        : 'text-slate-500'
                    }`}
                  >
                    {locating && <Loader2 className="w-3 h-3 animate-spin text-teal-700 shrink-0" />}
                    <span className="truncate">
                      {locationMessage ??
                        formatLocationAccuracyLabel(locationAccuracyMeters, locationSource)}
                    </span>
                    <span className="hidden sm:inline text-slate-400">
                      · {latitude.toFixed(5)}, {longitude.toFixed(5)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleGetGps}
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
                    onClick={() => setShowMapPicker((v) => !v)}
                    className="inline-flex items-center justify-center gap-1 px-3 min-h-[44px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-xl transition-all whitespace-nowrap"
                  >
                    <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{showMapPicker ? '閉じる' : '地図'}</span>
                  </button>
                </div>
              </div>

              {!locating &&
                !showMapPicker &&
                (locationSource === 'default' ||
                  (locationSource === 'gps' &&
                    classifyLocationPrecision(locationAccuracyMeters) === 'low')) && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    <span>
                      {locationSource === 'default'
                        ? '仮の基準位置が設定されています。「現在地」または地図タップで現場に合わせると正確です。'
                        : 'GPS誤差が大きめです。地図でピンを現場に合わせると正確です。'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowMapPicker(true)}
                      className="font-bold text-amber-950 underline shrink-0 whitespace-nowrap"
                    >
                      ピンを合わせる
                    </button>
                  </div>
                )}

              {showMapPicker && (
                <div>
                  <div
                    ref={mapContainerRef}
                    className="w-full h-56 rounded-xl overflow-hidden border border-slate-200 z-0"
                  />
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mt-1">
                    <span>地図をタップまたはピンをドラッグしてゴミの正確な位置に合わせられます。</span>
                    <span className="tabular-nums font-mono shrink-0">
                      {latitude.toFixed(5)}, {longitude.toFixed(5)}
                    </span>
                  </div>
                </div>
              )}
              {submitErrors.location && (
                <p className="text-xs text-rose-600 font-medium">{submitErrors.location}</p>
              )}
            </div>

            {/* 1. Spot (Top 6 fast grid on mobile with 1-tap expand; full groups on desktop) */}
            <div ref={spotSectionRef} className="p-3.5 sm:p-5 space-y-2.5 sm:space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-600">
                  1. 落ちていた場所 <span className="text-rose-600">*</span>
                </h2>
                <div className="flex items-center gap-2">
                  {spotType && (
                    <span className="text-xs font-semibold text-slate-900">
                      {MICRO_SPOT_META[spotType].shortLabel}
                      <span className="hidden sm:inline text-slate-400 font-normal ml-1">
                        ({SPOT_GROUP_META[MICRO_SPOT_META[spotType].group].shortLabel})
                      </span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAllMobileSpots((v) => !v)}
                    className="sm:hidden inline-flex items-center gap-0.5 px-2 min-h-[36px] -mr-2 text-xs font-semibold text-teal-800 rounded-lg whitespace-nowrap"
                  >
                    {showAllMobileSpots ? '主要6か所' : `すべて(${MICRO_SPOT_LIST.length})`}
                    {showAllMobileSpots ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Mobile Compact Top-6 Grid (when not expanded) */}
              {!showAllMobileSpots && (
                <div className="grid grid-cols-3 gap-2 sm:hidden">
                  {MOBILE_TOP_SPOTS.map((spotId) => {
                    const item = MICRO_SPOT_META[spotId];
                    const selected = spotType === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectSpot(item.id)}
                        aria-pressed={selected}
                        className={`flex items-center justify-center gap-1.5 px-2 min-h-[48px] rounded-xl border text-xs font-semibold active:scale-[0.97] transition-all whitespace-nowrap ${
                          selected
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <MicroSpotIcon
                          spotType={item.id}
                          className={`w-3.5 h-3.5 shrink-0 ${
                            selected ? 'text-white' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">{item.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Full Grouped Grid (always on sm:, or on mobile when expanded) */}
              <div className={`${showAllMobileSpots ? 'block' : 'hidden sm:block'} space-y-3`}>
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
                        const selected = spotType === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectSpot(item.id)}
                            aria-pressed={selected}
                            className={`flex items-center justify-center gap-1.5 px-2 min-h-[46px] rounded-xl border text-xs font-semibold active:scale-[0.97] transition-all whitespace-nowrap ${
                              selected
                                ? 'bg-teal-700 border-teal-700 text-white'
                                : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <MicroSpotIcon
                              spotType={item.id}
                              className={`w-3.5 h-3.5 shrink-0 ${
                                selected ? 'text-white' : 'text-slate-400'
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
              {submitErrors.spotType && (
                <p className="text-xs text-rose-600 font-medium">{submitErrors.spotType}</p>
              )}
            </div>

            {/* 2. Category (Top 6 fast grid on mobile with 1-tap expand; full groups on desktop) */}
            <div ref={categorySectionRef} className="p-3.5 sm:p-5 space-y-2.5 sm:space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-600">
                  2. ゴミの種類 <span className="text-rose-600">*</span>
                </h2>
                <div className="flex items-center gap-2">
                  {category && (
                    <span className="text-xs font-semibold text-slate-900">
                      {CATEGORY_META[category].label}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAllMobileCategories((v) => !v)}
                    className="sm:hidden inline-flex items-center gap-0.5 px-2 min-h-[36px] -mr-2 text-xs font-semibold text-teal-800 rounded-lg whitespace-nowrap"
                  >
                    {showAllMobileCategories ? '主要6種' : `すべて(${CATEGORY_LIST.length})`}
                    {showAllMobileCategories ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Mobile Compact Top-6 Grid (when not expanded) */}
              {!showAllMobileCategories && (
                <div className="grid grid-cols-2 gap-2 sm:hidden">
                  {MOBILE_TOP_CATEGORIES.map((catId) => {
                    const cat = CATEGORY_META[catId];
                    const selected = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setCategory(cat.id);
                          markOverridden('category');
                          setSubmitErrors((prev) => {
                            const next = { ...prev };
                            delete next.category;
                            return next;
                          });
                        }}
                        aria-pressed={selected}
                        className={`flex items-center gap-2 px-2.5 min-h-[48px] rounded-xl border text-left active:scale-[0.98] transition-all ${
                          selected
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: selected ? cat.color : cat.bgSoft,
                            color: selected ? '#FFFFFF' : cat.textColor,
                          }}
                        >
                          {selected ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <CategoryIcon category={cat.id} className="w-3.5 h-3.5" />
                          )}
                        </span>
                        <span className="text-xs font-semibold truncate">{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Full Grouped Grid (always on sm:, or on mobile when expanded) */}
              <div className={`${showAllMobileCategories ? 'block' : 'hidden sm:block'} space-y-3`}>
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
                      {items.map((cat) => {
                        const selected = category === cat.id;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => {
                              setCategory(cat.id);
                              markOverridden('category');
                              setSubmitErrors((prev) => {
                                const next = { ...prev };
                                delete next.category;
                                return next;
                              });
                            }}
                            aria-pressed={selected}
                            className={`flex items-center gap-2 px-2.5 min-h-[48px] rounded-xl border text-left active:scale-[0.98] transition-all ${
                              selected
                                ? 'bg-slate-900 border-slate-900 text-white'
                                : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                              style={{
                                backgroundColor: selected ? cat.color : cat.bgSoft,
                                color: selected ? '#FFFFFF' : cat.textColor,
                              }}
                            >
                              {selected ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <CategoryIcon category={cat.id} className="w-3.5 h-3.5" />
                              )}
                            </span>
                            <span className="text-xs font-semibold truncate">{cat.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              {submitErrors.category && (
                <p className="text-xs text-rose-600 font-medium">{submitErrors.category}</p>
              )}
            </div>

            {/* 3. Quantity */}
            <div ref={quantitySectionRef} className="p-3.5 sm:p-5 space-y-2.5 sm:space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-600">
                  3. ゴミの量 <span className="text-rose-600">*</span>
                </h2>
                {quantityLevel && (
                  <span className="text-xs font-semibold text-slate-900 tabular-nums">
                    {count !== null
                      ? `${count}個`
                      : `${QUANTITY_META[quantityLevel].label}（${QUANTITY_META[quantityLevel].rangeLabel}）`}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {QUANTITY_LIST.map((qty) => {
                  const selected = quantityLevel === qty.id;
                  return (
                    <button
                      key={qty.id}
                      type="button"
                      onClick={() => {
                        setQuantityLevel(qty.id);
                        markOverridden('quantityLevel');
                        if (countType === 'measured') {
                          setCount(null);
                          setCountType('visual');
                        }
                        setSubmitErrors((prev) => {
                          const next = { ...prev };
                          delete next.quantityLevel;
                          return next;
                        });
                      }}
                      aria-pressed={selected}
                      className={`py-2.5 px-2 min-h-[50px] rounded-xl border text-center active:scale-[0.98] transition-all ${
                        selected
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-bold">{qty.label}</div>
                      <div
                        className={`text-[10px] mt-0.5 tabular-nums ${
                          selected ? 'text-teal-100' : 'text-slate-500'
                        }`}
                      >
                        {qty.rangeLabel}
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-600">正確な個数（任意）</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStepCount(-1)}
                    disabled={!count || count <= 0}
                    aria-label="個数を1減らす"
                    className="w-11 h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-95 disabled:opacity-40 flex items-center justify-center text-slate-800"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="min-w-[52px] text-center text-sm font-bold tabular-nums text-slate-900">
                    {count !== null ? `${count}個` : '未指定'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleStepCount(1)}
                    aria-label="個数を1増やす"
                    className="w-11 h-11 rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100 active:scale-95 flex items-center justify-center text-teal-800"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {(submitErrors.quantityLevel || submitErrors.count) && (
                <p className="text-xs text-rose-600 font-medium">
                  {submitErrors.quantityLevel || submitErrors.count}
                </p>
              )}
            </div>

            {/* 4. Surrounding Environment */}
            <div ref={envSectionRef} className="p-3.5 sm:p-5 space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-600">
                  4. まわりの環境 <span className="text-rose-600">*</span>
                </h2>
                {environment && (
                  <span className="text-xs font-semibold text-slate-900">
                    {ENVIRONMENT_META[environment].label}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {ENVIRONMENT_LIST.map((env) => {
                  const selected = environment === env.id;
                  return (
                    <button
                      key={env.id}
                      type="button"
                      onClick={() => {
                        setEnvironment(env.id);
                        setEnvTouchedManually(true);
                        markOverridden('environment');
                        setSubmitErrors((prev) => {
                          const next = { ...prev };
                          delete next.environment;
                          return next;
                        });
                      }}
                      aria-pressed={selected}
                      className={`px-3 min-h-[46px] rounded-xl border text-xs font-semibold text-center active:scale-[0.98] transition-all ${
                        selected
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {env.label}
                    </button>
                  );
                })}
              </div>
              {submitErrors.environment && (
                <p className="text-xs text-rose-600 font-medium">{submitErrors.environment}</p>
              )}
            </div>

            {/* 5. Collapsible Additional Conditions & Memo */}
            <div className="px-3.5 sm:px-5 py-2.5 sm:py-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="w-full min-h-[44px] flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <span>詳細条件・メモ（任意）</span>
                {showAdvanced ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
                )}
              </button>

              {showAdvanced && (
                <div className="pt-3 pb-2 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        詳細分類
                      </label>
                      <input
                        type="text"
                        value={subCategory}
                        onChange={(e) => setSubCategory(e.target.value)}
                        maxLength={80}
                        placeholder="例：ペットボトル、吸い殻"
                        className="w-full px-3 min-h-[44px] text-base sm:text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        調査エリア
                      </label>
                      <select
                        value={areaId}
                        onChange={(e) => {
                          setAreaId(e.target.value);
                          setAreaTouchedManually(true);
                        }}
                        className="w-full px-3 min-h-[44px] text-base sm:text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
                      >
                        {areas.map((area) => (
                          <option key={area.id} value={area.id}>
                            {area.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        ゴミの状態
                      </label>
                      <select
                        value={condition}
                        onChange={(e) => {
                          setCondition(e.target.value as LitterCondition);
                          markOverridden('condition');
                        }}
                        className="w-full px-3 min-h-[44px] text-base sm:text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
                      >
                        {Object.entries(CONDITION_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        計測区分
                      </label>
                      <select
                        value={countType}
                        onChange={(e) => setCountType(e.target.value as CountType)}
                        className="w-full px-3 min-h-[44px] text-base sm:text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
                      >
                        {Object.entries(COUNT_TYPE_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        調査日時
                      </label>
                      <input
                        type="datetime-local"
                        value={observedAtLocal}
                        onChange={(e) => setObservedAtLocal(e.target.value)}
                        className="w-full px-3 min-h-[44px] text-base sm:text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        人通り
                      </label>
                      <select
                        value={footTraffic ?? ''}
                        onChange={(e) =>
                          setFootTraffic((e.target.value as FootTraffic) || undefined)
                        }
                        className="w-full px-3 min-h-[44px] text-base sm:text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
                      >
                        <option value="">未指定</option>
                        {Object.entries(FOOT_TRAFFIC_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        清掃区分
                      </label>
                      <select
                        value={cleanupState}
                        onChange={(e) => setCleanupState(e.target.value as CleanupState)}
                        className="w-full px-3 min-h-[44px] text-base sm:text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
                      >
                        {Object.entries(CLEANUP_STATE_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-4 text-xs text-slate-700">
                    <label className="inline-flex items-center gap-2 px-3 min-h-[44px] sm:px-0 rounded-xl border border-slate-200 sm:border-0 bg-slate-50/70 sm:bg-transparent cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(nearDrain)}
                        onChange={(e) => setNearDrain(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-teal-700"
                      />
                      <span>排水溝・水辺付近</span>
                    </label>
                    <label className="inline-flex items-center gap-2 px-3 min-h-[44px] sm:px-0 rounded-xl border border-slate-200 sm:border-0 bg-slate-50/70 sm:bg-transparent cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(hasShrubs)}
                        onChange={(e) => setHasShrubs(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-teal-700"
                      />
                      <span>草むら・植え込み</span>
                    </label>
                    <label className="inline-flex items-center gap-2 px-3 min-h-[44px] sm:px-0 rounded-xl border border-slate-200 sm:border-0 bg-slate-50/70 sm:bg-transparent cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(hasFence)}
                        onChange={(e) => setHasFence(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-teal-700"
                      />
                      <span>フェンス・壁際</span>
                    </label>
                    <label className="inline-flex items-center gap-2 px-3 min-h-[44px] sm:px-0 rounded-xl border border-slate-200 sm:border-0 bg-slate-50/70 sm:bg-transparent cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hasTrashBin === false}
                        onChange={(e) => setHasTrashBin(e.target.checked ? false : undefined)}
                        className="w-4 h-4 rounded border-slate-300 text-teal-700"
                      />
                      <span>近くにゴミ箱なし</span>
                    </label>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">メモ</label>
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="気づいたこと（任意）"
                      className="w-full px-3 py-2.5 text-base sm:text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
                    />
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Duplicate Advisory (Only When Triggered) */}
          {proximityCheck.message && (
            <div
              role="alert"
              className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                proximityCheck.kind === 'duplicate_warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{proximityCheck.message}</span>
            </div>
          )}

          {/* Clean Safe-Area Bottom Submit Bar */}
          <div className="sticky sticky-above-mobile-nav z-30 bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl px-3.5 sm:px-4 py-2.5 shadow-md">
            <div className="flex items-center justify-between gap-3">
              {!editingReport ? (
                <label className="inline-flex items-center gap-2 min-h-[44px] text-xs font-medium text-slate-700 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={continueAfterSubmit}
                    onChange={(e) => setContinueAfterSubmit(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 w-4 h-4"
                  />
                  <span>続けて登録</span>
                </label>
              ) : (
                <span className="text-xs text-slate-500">内容を編集しています</span>
              )}

              {isReadyToSubmit ? (
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-1.5 px-6 min-h-[48px] text-sm font-bold rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.98] text-white transition-all whitespace-nowrap shrink-0"
                >
                  <Save className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {submitting
                      ? '保存中…'
                      : editingReport
                        ? '変更を保存'
                        : continueAfterSubmit
                          ? '保存して次へ'
                          : '保存する'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={scrollToFirstMissing}
                  className="inline-flex items-center justify-center gap-1.5 px-5 min-h-[48px] text-xs sm:text-sm font-bold rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.98] text-white transition-all whitespace-nowrap shrink-0 tabular-nums"
                >
                  <span>あと{missingCount}項目を選択</span>
                </button>
              )}
            </div>
            {Object.keys(submitErrors).length > 0 && (
              <div className="mt-2 pt-2 border-t border-rose-100 flex items-center justify-between gap-2 text-xs text-rose-600 font-medium">
                <span>未入力の必須項目があります。</span>
                <button
                  type="button"
                  onClick={() => setSubmitErrors({})}
                  aria-label="閉じる"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-rose-400 hover:text-rose-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
