import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FileJson,
  FileSpreadsheet,
  Flame,
  Footprints,
  History,
  ImageDown,
  Info,
  Layers,
  List,
  ListFilter,
  Minus,
  Pencil,
  Play,
  Plus,
  PlusCircle,
  Radio,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import {
  CATEGORY_GROUP_LIST,
  CATEGORY_LIST,
  CATEGORY_META,
  ENVIRONMENT_LIST,
  ENVIRONMENT_META,
  MICRO_SPOT_LIST,
  MICRO_SPOT_META,
  QUANTITY_LIST,
  QUANTITY_META,
  SPOT_GROUP_LIST,
  type EnvironmentType,
  type LitterCategory,
  type LitterReport,
  type MicroSpotType,
  type QuantityLevel,
  type ReportFilters,
  type SurveyArea,
} from '../types/litter';
import {
  buildAnonymizedCsv,
  clusterReportsByZoom,
  DEFAULT_FILTERS,
  filterReports,
} from '../utils/litterAnalytics';
import {
  computeHeatmapScaleStats,
  computeHeatPoints,
  DEFAULT_HEATMAP_BANDWIDTH,
  evaluateKdeDensityPerHa,
  formatDensityValue,
  HEATMAP_BANDWIDTH_OPTIONS,
  HEATMAP_LEGEND_CSS_GRADIENT,
  LeafletCanvasHeatmapLayer,
  type HeatmapBandwidthMeters,
  type HeatmapMetric,
} from '../utils/heatmapLayer';
import {
  buildExportFilename,
  buildMapGeoJson,
  DEFAULT_MAP_EXPORT_TITLE,
  renderMapToPng,
  triggerFileDownload,
  type MapExportQuality,
} from '../utils/mapExportCanvas';
import {
  appendGpsPointToDraft,
  buildDefaultTrackTitle,
  computeTrackBounds,
  computeTrackDistanceMeters,
  createEmptyDraftTrack,
  findNearestStrokeIndex,
  formatWalkDistance,
  haversineWalkMeters,
  inferTrackRecordMode,
  loadActiveDraftTrack,
  roundCoord,
  saveActiveDraftTrack,
  simplifyStrokePoints,
  type ActiveDraftTrackState,
  type WalkedLatLng,
  type WalkedTrack,
  type WalkedTrackVisibility,
} from '../utils/walkedTracks';
import {
  classifyTrackFreshness,
  computeTrackAgeDays,
  detectSurveyOverlap,
  extractRecentTrailPoints,
  filterFreshActiveSurveys,
  formatLiveElapsedLabel,
  formatRelativeFreshnessLabel,
  getFreshnessLineStyle,
  LIVE_PRESENCE_HEARTBEAT_MS,
  loadFreshnessFilterPref,
  loadShareLivePresencePref,
  matchesFreshnessFilter,
  saveFreshnessFilterPref,
  saveShareLivePresencePref,
  shouldPublishPresenceUpdate,
  type ActiveSurveyPresence,
  type TrackFreshnessFilter,
} from '../utils/surveyOverlap';
import { acquirePreciseGpsPosition } from '../utils/preciseLocation';
import { buildLeafletMarkerHtml, CategoryIcon, MicroSpotIcon } from './CategoryIcon';
import {
  SurveyQuickLogSheet,
  type QuickLogLocationOrigin,
  type QuickSurveyLogPayload,
} from './SurveyQuickLogSheet';
import { WalkedTracksPanel, type ManualTrackTool } from './WalkedTracksPanel';

type MapLayerMode = 'markers' | 'heatmap' | 'both';
type SidebarTab = 'tracks' | 'filter' | 'list';

interface LitterMapViewProps {
  reports: LitterReport[];
  areas: SurveyArea[];
  focusTarget: { lat: number; lng: number; zoom?: number } | null;
  initialSpotFilter?: MicroSpotType | null;
  onClearInitialSpotFilter?: () => void;
  onClearFocusTarget: () => void;
  onSelectReport: (report: LitterReport) => void;
  onNavigateRegisterAt: (lat: number, lng: number) => void;
  onQuickSaveReport: (payload: QuickSurveyLogPayload) => Promise<LitterReport | undefined>;
  onUndoQuickReport: (reportId: string) => Promise<void> | void;
  // Walked-path tracks (local + cloud shared) & live active surveyors
  walkedTracks: WalkedTrack[];
  activeSurveys: ActiveSurveyPresence[];
  onPublishActiveSurvey: (payload: {
    latitude: number;
    longitude: number;
    recentTrail: WalkedLatLng[];
    startedAt: string;
  }) => Promise<void> | void;
  onClearActiveSurvey: () => Promise<void> | void;
  onSaveWalkedTrack: (track: WalkedTrack) => Promise<void> | void;
  onUpdateWalkedTrack: (
    trackId: string,
    updates: { title?: string; visibility?: WalkedTrackVisibility },
  ) => Promise<void> | void;
  onDeleteWalkedTrack: (trackId: string) => Promise<void> | void;
  currentUserId: string;
  currentUserDisplayName: string;
  isAdmin: boolean;
  isSignedIn: boolean;
  onSignIn: () => Promise<void>;
  openTracksSignal?: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTooltipDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function LitterMapView({
  reports,
  areas,
  focusTarget,
  initialSpotFilter,
  onClearInitialSpotFilter,
  onClearFocusTarget,
  onSelectReport,
  onNavigateRegisterAt,
  onQuickSaveReport,
  onUndoQuickReport,
  walkedTracks,
  activeSurveys,
  onPublishActiveSurvey,
  onClearActiveSurvey,
  onSaveWalkedTrack,
  onUpdateWalkedTrack,
  onDeleteWalkedTrack,
  currentUserId,
  currentUserDisplayName,
  isAdmin,
  isSignedIn,
  onSignIn,
  openTracksSignal,
}: LitterMapViewProps) {
  const [filters, setFilters] = useState<ReportFilters>(DEFAULT_FILTERS);
  const [mapLayerMode, setMapLayerMode] = useState<MapLayerMode>('markers');
  const [heatmapMetric, setHeatmapMetric] = useState<HeatmapMetric>('items');
  const [heatmapBandwidth, setHeatmapBandwidth] =
    useState<HeatmapBandwidthMeters>(DEFAULT_HEATMAP_BANDWIDTH);
  const [latestOnlyPerSpot, setLatestOnlyPerSpot] = useState(false);
  const [hoverDensityPerHa, setHoverDensityPerHa] = useState<number | null>(null);
  const [showAreas, setShowAreas] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('tracks');
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [mobileTracksSheetOpen, setMobileTracksSheetOpen] = useState(false);

  // Walked-path recording, freshness & live presence state
  const [showTracksOnMap, setShowTracksOnMap] = useState(true);
  const [trackAuthorFilter, setTrackAuthorFilter] = useState<'all' | 'mine'>('all');
  const [trackFreshnessFilter, setTrackFreshnessFilter] = useState<TrackFreshnessFilter>(() =>
    loadFreshnessFilterPref(),
  );
  const [shareLivePresence, setShareLivePresence] = useState<boolean>(() =>
    loadShareLivePresencePref(),
  );
  const [hiddenTrackIds, setHiddenTrackIds] = useState<Set<string>>(() => new Set());
  const [draftTrack, setDraftTrack] = useState<ActiveDraftTrackState>(() => loadActiveDraftTrack());
  const [gpsRecording, setGpsRecording] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsPosition, setGpsPosition] = useState<WalkedLatLng | null>(null);
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [manualTool, setManualTool] = useState<ManualTrackTool>('none');
  const [manualProbePoint, setManualProbePoint] = useState<WalkedLatLng | null>(null);
  const [dismissedOverlapIds, setDismissedOverlapIds] = useState<Set<string>>(() => new Set());
  const [presenceNowMs, setPresenceNowMs] = useState<number>(() => Date.now());
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftElapsedMinutes, setDraftElapsedMinutes] = useState(0);
  const [mapNotice, setMapNotice] = useState<string | null>(null);

  // Map UI state
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [draftPin, setDraftPin] = useState<WalkedLatLng | null>(null);
  const [zoomLevel, setZoomLevel] = useState(14);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportTitle, setExportTitle] = useState(DEFAULT_MAP_EXPORT_TITLE);
  const [exportingPng, setExportingPng] = useState(false);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  // Quick-log sheet & undo toast
  const [quickLogLocation, setQuickLogLocation] = useState<WalkedLatLng | null>(null);
  const [quickLogOrigin, setQuickLogOrigin] = useState<QuickLogLocationOrigin>('map_center');
  const [lastQuickSaved, setLastQuickSaved] = useState<{
    reportId: string;
    label: string;
  } | null>(null);

  // Leaflet refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const areaLayerRef = useRef<L.LayerGroup | null>(null);
  const savedTracksLayerRef = useRef<L.LayerGroup | null>(null);
  const draftTrackLayerRef = useRef<L.LayerGroup | null>(null);
  const liveSurveysLayerRef = useRef<L.LayerGroup | null>(null);
  const heatLayerRef = useRef<LeafletCanvasHeatmapLayer | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const gpsMarkerRef = useRef<L.CircleMarker | null>(null);
  const draftMarkerRef = useRef<L.Marker | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);
  const locateAbortRef = useRef<AbortController | null>(null);
  const hasCenteredFirstGpsRef = useRef(false);

  // Live presence publishing throttle refs
  const lastPresenceSentRef = useRef<{ point: WalkedLatLng; sentAtMs: number } | null>(null);
  const hasPublishedPresenceRef = useRef(false);
  const gpsPositionRef = useRef<WalkedLatLng | null>(null);
  const manualProbePointRef = useRef<WalkedLatLng | null>(null);

  // Manual trace drawing refs
  const manualToolRef = useRef<ManualTrackTool>(manualTool);
  const draftTrackRef = useRef<ActiveDraftTrackState>(draftTrack);
  const isDrawingPointerRef = useRef(false);
  const activeDrawPointerIdRef = useRef<number | null>(null);
  const activeDrawPointsRef = useRef<WalkedLatLng[]>([]);
  const liveDrawPolylineRef = useRef<L.Polyline | null>(null);

  const isHeatmapVisible = mapLayerMode === 'heatmap' || mapLayerMode === 'both';
  const areMarkersVisible = mapLayerMode === 'markers' || mapLayerMode === 'both';

  useEffect(() => {
    manualToolRef.current = manualTool;
  }, [manualTool]);

  useEffect(() => {
    draftTrackRef.current = draftTrack;
    saveActiveDraftTrack(draftTrack);
  }, [draftTrack]);

  useEffect(() => {
    gpsPositionRef.current = gpsPosition;
  }, [gpsPosition]);

  useEffect(() => {
    manualProbePointRef.current = manualProbePoint;
  }, [manualProbePoint]);

  useEffect(() => {
    saveFreshnessFilterPref(trackFreshnessFilter);
  }, [trackFreshnessFilter]);

  useEffect(() => {
    saveShareLivePresencePref(shareLivePresence);
  }, [shareLivePresence]);

  // Refresh clock once per minute so stale live presence (>15 min) and elapsed labels stay accurate
  useEffect(() => {
    const timer = window.setInterval(() => setPresenceNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Track responsive desktop breakpoint (lg: 1024px)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Respond to HomeView "通った道を記録" trigger
  useEffect(() => {
    if (!openTracksSignal) return;
    setSidebarTab('tracks');
    if (window.innerWidth < 1024) {
      setMobileTracksSheetOpen(true);
    }
  }, [openTracksSignal]);

  // Apply external micro-spot filter when navigating from HomeView
  useEffect(() => {
    if (!initialSpotFilter) return;
    setFilters((prev) => ({
      ...prev,
      spotTypes: [initialSpotFilter],
    }));
    onClearInitialSpotFilter?.();
  }, [initialSpotFilter, onClearInitialSpotFilter]);

  // Auto-dismiss transient map notice & quick-save undo toast
  useEffect(() => {
    if (!mapNotice) return;
    const t = window.setTimeout(() => setMapNotice(null), 3200);
    return () => window.clearTimeout(t);
  }, [mapNotice]);

  useEffect(() => {
    if (!lastQuickSaved) return;
    const t = window.setTimeout(() => setLastQuickSaved(null), 7000);
    return () => window.clearTimeout(t);
  }, [lastQuickSaved]);

  // Keep elapsed duration ticking while recording or holding a draft
  useEffect(() => {
    if (!draftTrack.startedAt) {
      setDraftElapsedMinutes(0);
      return;
    }
    const startMs = Date.parse(draftTrack.startedAt);
    if (Number.isNaN(startMs)) {
      setDraftElapsedMinutes(0);
      return;
    }
    const updateElapsed = () => {
      setDraftElapsedMinutes(Math.max(1, Math.round((Date.now() - startMs) / 60000)));
    };
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 30000);
    return () => window.clearInterval(timer);
  }, [draftTrack.startedAt]);

  // Derived report & heatmap datasets
  const filteredReports = useMemo(() => filterReports(reports, filters), [reports, filters]);
  const clusters = useMemo(
    () => clusterReportsByZoom(filteredReports, zoomLevel),
    [filteredReports, zoomLevel],
  );
  const heatPoints = useMemo(
    () => computeHeatPoints(filteredReports, heatmapMetric, { latestOnlyPerSpot }),
    [filteredReports, heatmapMetric, latestOnlyPerSpot],
  );
  const heatScaleStats = useMemo(
    () => computeHeatmapScaleStats(heatPoints, heatmapMetric, heatmapBandwidth),
    [heatPoints, heatmapMetric, heatmapBandwidth],
  );

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filters.spotTypes.length > 0) n += 1;
    if (filters.categories.length > 0) n += 1;
    if (filters.environments.length > 0) n += 1;
    if (filters.quantityLevels.length > 0) n += 1;
    if (filters.areaId !== 'all') n += 1;
    if (filters.dateRange !== 'all') n += 1;
    if (filters.hasPhotoOnly) n += 1;
    if (filters.reporterQuery.trim()) n += 1;
    if (filters.searchQuery.trim()) n += 1;
    return n;
  }, [filters]);

  const visibleWalkedTracks = useMemo(() => {
    if (!showTracksOnMap) return [];
    return walkedTracks.filter((track) => {
      if (hiddenTrackIds.has(track.id)) return false;
      if (trackAuthorFilter === 'mine') {
        if (!(track.userId === currentUserId || track.source === 'local')) return false;
      }
      return matchesFreshnessFilter(track, trackFreshnessFilter, presenceNowMs);
    });
  }, [
    walkedTracks,
    showTracksOnMap,
    hiddenTrackIds,
    trackAuthorFilter,
    trackFreshnessFilter,
    currentUserId,
    presenceNowMs,
  ]);

  const freshOtherLiveSurveys = useMemo(
    () => filterFreshActiveSurveys(activeSurveys, currentUserId, presenceNowMs),
    [activeSurveys, currentUserId, presenceNowMs],
  );

  const isPublishingLivePresence =
    isSignedIn && shareLivePresence && (gpsRecording || manualTool === 'draw');

  // Determine the active geographic probe for gentle overlap alerts
  const activeOverlapProbePoint = useMemo<WalkedLatLng | null>(() => {
    if (gpsRecording && gpsPosition) return gpsPosition;
    if (manualTool === 'draw' && manualProbePoint) return manualProbePoint;
    if (draftPin) return draftPin;
    if (quickLogLocation) return quickLogLocation;
    return null;
  }, [gpsRecording, gpsPosition, manualTool, manualProbePoint, draftPin, quickLogLocation]);

  const overlapAlert = useMemo(
    () =>
      detectSurveyOverlap({
        point: activeOverlapProbePoint,
        tracks: walkedTracks,
        activeSurveys: freshOtherLiveSurveys,
        currentUserId,
        nowMs: presenceNowMs,
        dismissedIds: dismissedOverlapIds,
      }),
    [
      activeOverlapProbePoint,
      walkedTracks,
      freshOtherLiveSurveys,
      currentUserId,
      presenceNowMs,
      dismissedOverlapIds,
    ],
  );

  const draftDistanceMeters = useMemo(
    () => computeTrackDistanceMeters(draftTrack.strokes),
    [draftTrack.strokes],
  );
  const validDraftStrokeCount = useMemo(
    () => draftTrack.strokes.filter((s) => s.points.length >= 2).length,
    [draftTrack.strokes],
  );
  const hasDraftPoints = draftTrack.strokes.some((s) => s.points.length > 0);

  // Mount Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialCenter: [number, number] =
      reports.length > 0
        ? [reports[0].latitude, reports[0].longitude]
        : areas.length > 0
          ? [areas[0].centerLat, areas[0].centerLng]
          : [35.6138, 139.6285];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: 14,
      zoomControl: false,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      crossOrigin: 'anonymous',
    }).addTo(map);

    areaLayerRef.current = L.layerGroup().addTo(map);
    savedTracksLayerRef.current = L.layerGroup().addTo(map);
    draftTrackLayerRef.current = L.layerGroup().addTo(map);
    liveSurveysLayerRef.current = L.layerGroup().addTo(map);
    heatLayerRef.current = new LeafletCanvasHeatmapLayer([], {
      bandwidthMeters: DEFAULT_HEATMAP_BANDWIDTH,
    }).addTo(map);
    markerLayerRef.current = L.layerGroup().addTo(map);

    map.on('zoomend', () => {
      setZoomLevel(map.getZoom());
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const clickedPt: WalkedLatLng = {
        lat: roundCoord(e.latlng.lat),
        lng: roundCoord(e.latlng.lng),
      };

      // In manual draw mode, pointer handlers handle drawing
      if (manualToolRef.current === 'draw') {
        return;
      }

      // In manual erase mode, tap near a draft stroke to remove it
      if (manualToolRef.current === 'erase') {
        const currentZoom = map.getZoom();
        const hitMeters = Math.max(14, Math.min(80, Math.round(28 * Math.pow(2, 15 - currentZoom))));
        const hitIdx = findNearestStrokeIndex(draftTrackRef.current.strokes, clickedPt, hitMeters);
        if (hitIdx >= 0) {
          setDraftTrack((prev) => ({
            ...prev,
            strokes: prev.strokes.filter((_, idx) => idx !== hitIdx),
          }));
          setMapNotice('タップした線を1本消去しました。');
        } else {
          setMapNotice('記録中のラインの近くをタップすると消去できます。');
        }
        return;
      }

      setDraftPin(clickedPt);
    });

    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 150);

    const containerEl = mapContainerRef.current;
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && containerEl
        ? new ResizeObserver(() => {
            map.invalidateSize({ animate: false });
          })
        : null;
    if (resizeObserver && containerEl) {
      resizeObserver.observe(containerEl);
    }

    return () => {
      window.clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
      map.stop();
      map.off();
      map.remove();
      mapRef.current = null;
      areaLayerRef.current = null;
      savedTracksLayerRef.current = null;
      draftTrackLayerRef.current = null;
      liveSurveysLayerRef.current = null;
      heatLayerRef.current = null;
      markerLayerRef.current = null;
      gpsMarkerRef.current = null;
      draftMarkerRef.current = null;
      liveDrawPolylineRef.current = null;
    };
  }, []);

  // Toggle Leaflet drag lock when manual draw mode is active
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (manualTool === 'draw') {
      setDraftPin(null);
      map.dragging.disable();
      map.doubleClickZoom.disable();
    } else {
      map.dragging.enable();
      map.doubleClickZoom.enable();
      if (liveDrawPolylineRef.current) {
        liveDrawPolylineRef.current.remove();
        liveDrawPolylineRef.current = null;
      }
      isDrawingPointerRef.current = false;
      activeDrawPointerIdRef.current = null;
      activeDrawPointsRef.current = [];
    }
  }, [manualTool]);

  // Freehand manual tracing pointer handlers on the map canvas
  useEffect(() => {
    const container = mapContainerRef.current;
    const map = mapRef.current;
    if (!container || !map || manualTool !== 'draw') return;

    const pointFromEvent = (ev: PointerEvent): WalkedLatLng => {
      const rect = container.getBoundingClientRect();
      const latlng = map.containerPointToLatLng(
        L.point(ev.clientX - rect.left, ev.clientY - rect.top),
      );
      return { lat: roundCoord(latlng.lat), lng: roundCoord(latlng.lng) };
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      if (isDrawingPointerRef.current) return;
      ev.preventDefault();
      isDrawingPointerRef.current = true;
      activeDrawPointerIdRef.current = ev.pointerId;
      try {
        container.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore capture errors
      }
      const startPt = pointFromEvent(ev);
      setManualProbePoint(startPt);
      activeDrawPointsRef.current = [startPt];
      if (liveDrawPolylineRef.current) {
        liveDrawPolylineRef.current.remove();
      }
      liveDrawPolylineRef.current = L.polyline([[startPt.lat, startPt.lng]], {
        color: '#0F766E',
        weight: 6,
        opacity: 0.9,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(map);
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!isDrawingPointerRef.current || activeDrawPointerIdRef.current !== ev.pointerId) return;
      ev.preventDefault();
      const pt = pointFromEvent(ev);
      const pts = activeDrawPointsRef.current;
      const prev = pts[pts.length - 1];
      if (!prev || haversineWalkMeters(prev, pt) >= 4) {
        pts.push(pt);
        liveDrawPolylineRef.current?.addLatLng([pt.lat, pt.lng]);
      }
    };

    const finishStroke = (ev: PointerEvent) => {
      if (!isDrawingPointerRef.current || activeDrawPointerIdRef.current !== ev.pointerId) return;
      isDrawingPointerRef.current = false;
      activeDrawPointerIdRef.current = null;
      try {
        if (container.hasPointerCapture(ev.pointerId)) {
          container.releasePointerCapture(ev.pointerId);
        }
      } catch {
        // Ignore
      }
      if (liveDrawPolylineRef.current) {
        liveDrawPolylineRef.current.remove();
        liveDrawPolylineRef.current = null;
      }

      const rawPts = activeDrawPointsRef.current;
      activeDrawPointsRef.current = [];
      if (rawPts.length < 2) return;

      const simplified = simplifyStrokePoints(rawPts, 4);
      if (simplified.length < 2) return;

      setManualProbePoint(simplified[simplified.length - 1]);
      const nowIso = new Date().toISOString();
      setDraftTrack((prev) => ({
        ...prev,
        startedAt: prev.startedAt ?? nowIso,
        strokes: [
          ...prev.strokes,
          {
            id: `stroke-manual-${Date.now().toString(36)}-${prev.strokes.length}`,
            source: 'manual',
            points: simplified,
          },
        ],
      }));
    };

    container.addEventListener('pointerdown', onPointerDown, { passive: false });
    container.addEventListener('pointermove', onPointerMove, { passive: false });
    container.addEventListener('pointerup', finishStroke);
    container.addEventListener('pointercancel', finishStroke);

    return () => {
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', finishStroke);
      container.removeEventListener('pointercancel', finishStroke);
    };
  }, [manualTool]);

  // Live GPS tracking watchPosition
  useEffect(() => {
    if (!gpsRecording) {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
      hasCenteredFirstGpsRef.current = false;
      return;
    }

    if (!navigator.geolocation) {
      setGpsError('このブラウザはGPS記録に対応していません。「地図をなぞる」をご利用ください。');
      setGpsRecording(false);
      return;
    }

    setGpsError(null);
    setDraftTrack((prev) => ({
      ...prev,
      startedAt: prev.startedAt ?? new Date().toISOString(),
    }));

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const pt: WalkedLatLng = {
          lat: roundCoord(pos.coords.latitude),
          lng: roundCoord(pos.coords.longitude),
        };
        setGpsPosition(pt);
        setGpsAccuracyMeters(
          Number.isFinite(pos.coords.accuracy) && pos.coords.accuracy > 0
            ? Math.round(pos.coords.accuracy)
            : null,
        );
        setGpsError(null);

        if (!hasCenteredFirstGpsRef.current && mapRef.current) {
          hasCenteredFirstGpsRef.current = true;
          mapRef.current.setView([pt.lat, pt.lng], Math.max(16, mapRef.current.getZoom()), {
            animate: false,
          });
        }

        setDraftTrack((prev) => {
          const res = appendGpsPointToDraft(prev, {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            timestamp: pos.timestamp || Date.now(),
            accuracy: pos.coords.accuracy,
          });
          return res.accepted ? res.draft : prev;
        });
      },
      () => {
        setGpsError(
          '位置情報を取得できませんでした。ブラウザの位置情報許可を確認するか、「地図をなぞる」で記録してください。',
        );
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 },
    );

    gpsWatchIdRef.current = watchId;
    return () => {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
    };
  }, [gpsRecording]);

  // Publish throttled live "いま調査中" presence to Firestore while actively recording, and clean up immediately on stop/unmount
  useEffect(() => {
    if (!isPublishingLivePresence) {
      if (hasPublishedPresenceRef.current) {
        hasPublishedPresenceRef.current = false;
        lastPresenceSentRef.current = null;
        void onClearActiveSurvey();
      }
      return;
    }

    const tryPublish = (force = false) => {
      const currentPt =
        gpsPositionRef.current ??
        manualProbePointRef.current ??
        draftTrackRef.current.lastGpsPoint ??
        (() => {
          const strokes = draftTrackRef.current.strokes;
          const lastStroke = strokes[strokes.length - 1];
          return lastStroke?.points[lastStroke.points.length - 1] ?? null;
        })();

      if (!currentPt) return;
      const now = Date.now();
      if (!force && !shouldPublishPresenceUpdate(lastPresenceSentRef.current, currentPt, now)) {
        return;
      }

      lastPresenceSentRef.current = { point: currentPt, sentAtMs: now };
      hasPublishedPresenceRef.current = true;
      const recentTrail = extractRecentTrailPoints(draftTrackRef.current.strokes, currentPt);
      void onPublishActiveSurvey({
        latitude: currentPt.lat,
        longitude: currentPt.lng,
        recentTrail,
        startedAt: draftTrackRef.current.startedAt ?? new Date(now).toISOString(),
      });
    };

    tryPublish(false);
    const heartbeatTimer = window.setInterval(() => tryPublish(true), LIVE_PRESENCE_HEARTBEAT_MS);

    const handlePageHide = () => {
      if (hasPublishedPresenceRef.current) {
        hasPublishedPresenceRef.current = false;
        void onClearActiveSurvey();
      }
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.clearInterval(heartbeatTimer);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [
    isPublishingLivePresence,
    gpsPosition,
    manualProbePoint,
    onPublishActiveSurvey,
    onClearActiveSurvey,
  ]);

  // Ensure live presence and active locate requests are cleaned up on unmount
  useEffect(() => {
    return () => {
      locateAbortRef.current?.abort();
      if (hasPublishedPresenceRef.current) {
        hasPublishedPresenceRef.current = false;
        lastPresenceSentRef.current = null;
        void onClearActiveSurvey();
      }
    };
  }, [onClearActiveSurvey]);

  // Render live GPS position indicator
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (gpsMarkerRef.current) {
      gpsMarkerRef.current.remove();
      gpsMarkerRef.current = null;
    }
    if (gpsPosition && gpsRecording) {
      gpsMarkerRef.current = L.circleMarker([gpsPosition.lat, gpsPosition.lng], {
        radius: 7,
        color: '#ffffff',
        weight: 3,
        fillColor: '#0F766E',
        fillOpacity: 1,
      }).addTo(map);
    }
  }, [gpsPosition, gpsRecording]);

  // Render saved walked tracks colored by freshness tier (0-3d / 4-30d / 31d+) UNDER pins
  useEffect(() => {
    const layer = savedTracksLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!showTracksOnMap) return;

    for (const track of visibleWalkedTracks) {
      const isOwn = track.userId === currentUserId || track.source === 'local';
      const tier = classifyTrackFreshness(track, presenceNowMs);
      const ageDays = computeTrackAgeDays(track, presenceNowMs);
      const freshnessLabel = formatRelativeFreshnessLabel(ageDays);
      const style = getFreshnessLineStyle(tier);
      const safeTitle = escapeHtml(track.title);
      const safeRecorder = escapeHtml(isOwn ? '自分' : track.recorderDisplayName);
      const tooltipHtml = `<div style="font-size:11px;line-height:1.45"><strong>${safeTitle}</strong><br/><span style="color:${style.color};font-weight:700">${escapeHtml(freshnessLabel)} 調査済</span> · ${formatWalkDistance(track.distanceMeters)}<br/><span style="color:#64748B">${formatTooltipDate(track.startedAt)} · ${safeRecorder}</span></div>`;

      for (const stroke of track.strokes) {
        if (stroke.points.length < 2) continue;
        const latLngs = stroke.points.map((p) => [p.lat, p.lng] as [number, number]);

        // Soft outer halo for clear daylight legibility over OSM road lines
        L.polyline(latLngs, {
          color: '#FFFFFF',
          weight: style.weight + 3.5,
          opacity: style.haloOpacity,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(layer);

        L.polyline(latLngs, {
          color: style.color,
          weight: style.weight,
          opacity: style.opacity,
          dashArray: style.dashArray,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: manualTool === 'none',
        })
          .bindTooltip(tooltipHtml, { sticky: true, direction: 'top' })
          .addTo(layer);
      }
    }
  }, [visibleWalkedTracks, showTracksOnMap, currentUserId, manualTool, presenceNowMs]);

  // Render other active live surveyors ("いま調査中") with pulsing presence marker + short recent trail
  useEffect(() => {
    const layer = liveSurveysLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!showTracksOnMap || freshOtherLiveSurveys.length === 0) return;

    for (const survey of freshOtherLiveSurveys) {
      const safeName = escapeHtml(survey.displayName);
      const elapsedLabel = escapeHtml(formatLiveElapsedLabel(survey.startedAt, presenceNowMs));

      if (survey.recentTrail.length >= 2) {
        const trailLatLngs = survey.recentTrail.map((p) => [p.lat, p.lng] as [number, number]);
        L.polyline(trailLatLngs, {
          color: '#FFFFFF',
          weight: 8,
          opacity: 0.85,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(layer);

        L.polyline(trailLatLngs, {
          color: '#D97706',
          weight: 4.5,
          opacity: 0.85,
          dashArray: '6 6',
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(layer);
      }

      const liveIcon = L.divIcon({
        className: 'live-survey-marker-icon',
        html: `<div style="position:relative;display:flex;align-items:center;justify-content:center;width:28px;height:28px;">
          <span class="live-survey-ripple" style="position:absolute;inset:2px;border-radius:9999px;background:rgba(217,119,6,0.38);"></span>
          <span style="position:relative;width:14px;height:14px;border-radius:9999px;background:#D97706;border:2.5px solid #FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.35);"></span>
          <span style="position:absolute;top:24px;left:50%;transform:translateX(-50%);white-space:nowrap;background:rgba(15,23,42,0.88);color:#FFFFFF;font-size:10px;font-weight:700;padding:1px 6px;border-radius:6px;box-shadow:0 2px 6px rgba(15,23,42,0.22);">${safeName} · 調査中</span>
        </div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      L.marker([survey.latitude, survey.longitude], {
        icon: liveIcon,
        zIndexOffset: 250,
      })
        .bindTooltip(
          `<div style="font-size:11px;line-height:1.4"><strong>${safeName}さんがいま調査中</strong><br/><span style="color:#64748B">${elapsedLabel}</span></div>`,
          { direction: 'top', offset: [0, -10] },
        )
        .addTo(layer);
    }
  }, [freshOtherLiveSurveys, showTracksOnMap, presenceNowMs]);

  // Render active draft strokes (currently recording / manually drawn)
  useEffect(() => {
    const layer = draftTrackLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const stroke of draftTrack.strokes) {
      if (stroke.points.length === 1) {
        L.circleMarker([stroke.points[0].lat, stroke.points[0].lng], {
          radius: 5,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#0F766E',
          fillOpacity: 1,
          interactive: false,
        }).addTo(layer);
        continue;
      }
      if (stroke.points.length < 2) continue;

      const latLngs = stroke.points.map((p) => [p.lat, p.lng] as [number, number]);
      L.polyline(latLngs, {
        color: '#FFFFFF',
        weight: 10,
        opacity: 0.85,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(layer);

      L.polyline(latLngs, {
        color: manualTool === 'erase' ? '#E11D48' : '#0F766E',
        weight: 5.5,
        opacity: 0.94,
        lineCap: 'round',
        lineJoin: 'round',
        dashArray: stroke.source === 'manual' ? undefined : undefined,
        interactive: false,
      }).addTo(layer);
    }
  }, [draftTrack.strokes, manualTool]);

  // Render draft click-to-register pin
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (draftMarkerRef.current) {
      draftMarkerRef.current.remove();
      draftMarkerRef.current = null;
    }
    if (draftPin) {
      const icon = L.divIcon({
        className: 'litter-marker-icon',
        html: `<div style="width:24px;height:24px;border-radius:9999px;background:#0F766E;border:3px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,0.35);"></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      draftMarkerRef.current = L.marker([draftPin.lat, draftPin.lng], { icon }).addTo(map);
    }
  }, [draftPin]);

  // Respond to external focus target (e.g. from Home or Analytics)
  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    if (!Number.isFinite(focusTarget.lat) || !Number.isFinite(focusTarget.lng)) {
      onClearFocusTarget();
      return;
    }
    mapRef.current.setView([focusTarget.lat, focusTarget.lng], focusTarget.zoom ?? 17, {
      animate: false,
    });
    mapRef.current.invalidateSize({ animate: false });
    setZoomLevel(focusTarget.zoom ?? 17);
    onClearFocusTarget();
  }, [focusTarget, onClearFocusTarget]);

  // Render survey area circles
  useEffect(() => {
    const layer = areaLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!showAreas) return;

    for (const area of areas) {
      L.circle([area.centerLat, area.centerLng], {
        radius: area.radiusMeters,
        color: '#0F766E',
        weight: 1.5,
        dashArray: '5 5',
        fillColor: '#0F766E',
        fillOpacity: 0.05,
      })
        .bindTooltip(area.name, { direction: 'center', className: 'text-xs font-medium' })
        .addTo(layer);
    }
  }, [areas, showAreas]);

  // Render KDE heatmap layer
  useEffect(() => {
    const heat = heatLayerRef.current;
    if (!heat) return;
    heat.setPoints(isHeatmapVisible ? heatPoints : [], {
      bandwidthMeters: heatmapBandwidth,
      referencePeakPerHa: heatScaleStats.peakDensityPerHa,
    });
  }, [heatPoints, isHeatmapVisible, heatmapBandwidth, heatScaleStats.peakDensityPerHa]);

  // Hover density readout on heatmap
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isHeatmapVisible || heatPoints.length === 0) {
      setHoverDensityPerHa(null);
      return;
    }
    const onMove = (e: L.LeafletMouseEvent) => {
      const val = evaluateKdeDensityPerHa(
        e.latlng.lat,
        e.latlng.lng,
        heatPoints,
        heatmapBandwidth,
      );
      setHoverDensityPerHa(val);
    };
    const onOut = () => setHoverDensityPerHa(null);
    map.on('mousemove', onMove);
    map.on('mouseout', onOut);
    return () => {
      map.off('mousemove', onMove);
      map.off('mouseout', onOut);
    };
  }, [isHeatmapVisible, heatPoints, heatmapBandwidth]);

  // Render clustered litter pins
  useEffect(() => {
    const layer = markerLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    if (!areMarkersVisible) return;

    for (const cluster of clusters) {
      const isSingle = cluster.reports.length === 1;
      const singleReport = cluster.reports[0];
      const isSelected = isSingle && singleReport.id === selectedReportId;

      const size = isSingle ? 30 : cluster.reports.length >= 10 ? 44 : 38;
      const icon = L.divIcon({
        className: 'litter-marker-icon',
        html: buildLeafletMarkerHtml(cluster.dominantCategory, cluster.reports.length, isSelected),
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker([cluster.latitude, cluster.longitude], { icon });

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        if (manualToolRef.current === 'draw') return;
        if (isSingle) {
          setSelectedReportId(singleReport.id);
          onSelectReport(singleReport);
        } else {
          const nextZoom = Math.min(18, map.getZoom() + 2);
          map.setView([cluster.latitude, cluster.longitude], nextZoom, { animate: false });
        }
      });

      marker.addTo(layer);
    }
  }, [clusters, selectedReportId, onSelectReport, areMarkersVisible]);

  // Walked-path handlers
  const handleToggleGpsRecording = () => {
    if (gpsRecording) {
      setGpsRecording(false);
      setMapNotice('GPS記録を停止しました。下の「通った道を保存」から履歴に残せます。');
    } else {
      setManualTool('none');
      setShowTracksOnMap(true);
      setGpsRecording(true);
    }
  };

  const handleUndoDraftStroke = () => {
    setDraftTrack((prev) => {
      if (prev.strokes.length === 0) return prev;
      const nextStrokes = prev.strokes.slice(0, -1);
      return {
        ...prev,
        startedAt: nextStrokes.length === 0 && !gpsRecording ? null : prev.startedAt,
        strokes: nextStrokes,
      };
    });
  };

  const handleClearDraft = () => {
    setGpsRecording(false);
    setManualTool('none');
    setDraftTrack(createEmptyDraftTrack());
    setMapNotice('下書きの軌跡をクリアしました。');
  };

  const handleSaveDraftTrack = async (input: {
    title: string;
    visibility: WalkedTrackVisibility;
  }) => {
    const validStrokes = draftTrack.strokes.filter((s) => s.points.length >= 2);
    if (validStrokes.length === 0 || savingDraft) return;
    setSavingDraft(true);
    try {
      const nowIso = new Date().toISOString();
      const startedAt = draftTrack.startedAt ?? nowIso;
      const durationMinutes = Math.max(
        0,
        Math.round((Date.parse(nowIso) - Date.parse(startedAt)) / 60000),
      );
      const simplifiedStrokes = validStrokes
        .map((s) => ({
          ...s,
          points: simplifyStrokePoints(s.points, 4),
        }))
        .filter((s) => s.points.length >= 2);

      const newTrack: WalkedTrack = {
        id: `track-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        userId: currentUserId,
        recorderDisplayName: currentUserDisplayName,
        title: input.title.trim() || buildDefaultTrackTitle(startedAt),
        startedAt,
        endedAt: nowIso,
        durationMinutes,
        distanceMeters: computeTrackDistanceMeters(simplifiedStrokes),
        recordMode: inferTrackRecordMode(simplifiedStrokes),
        visibility: input.visibility,
        strokes: simplifiedStrokes,
        createdAt: nowIso,
        updatedAt: nowIso,
        source: isSignedIn ? 'cloud' : 'local',
      };

      await onSaveWalkedTrack(newTrack);
      setGpsRecording(false);
      setManualTool('none');
      setDraftTrack(createEmptyDraftTrack());
      setShowTracksOnMap(true);
      setMapNotice(`「${newTrack.title}」（${formatWalkDistance(newTrack.distanceMeters)}）を保存しました。`);
    } finally {
      setSavingDraft(false);
    }
  };

  const handleFocusTrack = useCallback((track: WalkedTrack) => {
    const map = mapRef.current;
    if (!map) return;
    const bounds = computeTrackBounds(track.strokes);
    if (!bounds) return;
    setShowTracksOnMap(true);
    setHiddenTrackIds((prev) => {
      if (!prev.has(track.id)) return prev;
      const next = new Set(prev);
      next.delete(track.id);
      return next;
    });
    if (bounds.minLat === bounds.maxLat && bounds.minLng === bounds.maxLng) {
      map.setView([bounds.center.lat, bounds.center.lng], 16, { animate: false });
    } else {
      map.fitBounds(
        [
          [bounds.minLat, bounds.minLng],
          [bounds.maxLat, bounds.maxLng],
        ],
        { padding: [48, 48], maxZoom: 17, animate: false },
      );
    }
    setMobileTracksSheetOpen(false);
  }, []);

  const handleFocusLiveSurveyor = useCallback((survey: ActiveSurveyPresence) => {
    const map = mapRef.current;
    if (!map) return;
    setShowTracksOnMap(true);
    map.setView([survey.latitude, survey.longitude], Math.max(16, map.getZoom()), {
      animate: false,
    });
    setMobileTracksSheetOpen(false);
  }, []);

  const handleToggleTrackVisibilityOnMap = useCallback((trackId: string) => {
    setHiddenTrackIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  }, []);

  const handleOpenQuickLogHere = () => {
    const center = mapRef.current?.getCenter();
    const hasLiveGps = Boolean(gpsPosition && gpsRecording);
    const loc = hasLiveGps && gpsPosition
      ? gpsPosition
      : {
          lat: roundCoord(center?.lat ?? 35.6138),
          lng: roundCoord(center?.lng ?? 139.6285),
        };
    setMobileTracksSheetOpen(false);
    setDraftPin(null);
    setQuickLogOrigin(hasLiveGps ? 'gps' : 'map_center');
    setQuickLogLocation(loc);
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setGpsStatus('このブラウザはGPS取得に対応していません。地図を操作してご確認ください。');
      return;
    }
    locateAbortRef.current?.abort();
    const ctrl = new AbortController();
    locateAbortRef.current = ctrl;
    setGpsStatus('現在地を高精度測位中…');
    void acquirePreciseGpsPosition({
      targetAccuracyMeters: 12,
      maxWaitMs: 6500,
      signal: ctrl.signal,
      onProgress: (progress) => {
        if (ctrl.signal.aborted) return;
        setGpsPosition({ lat: progress.lat, lng: progress.lng });
        setGpsAccuracyMeters(progress.accuracyMeters);
        setGpsStatus(`現在地を測位中（±${progress.accuracyMeters}m）…`);
      },
    })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setGpsPosition({ lat: res.lat, lng: res.lng });
        setGpsAccuracyMeters(res.accuracyMeters);
        mapRef.current?.setView([res.lat, res.lng], 17, { animate: false });
        setGpsStatus(null);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setGpsStatus(
          err instanceof Error
            ? err.message
            : '位置情報の取得が許可されていないか、取得できませんでした。',
        );
      });
  };

  // Close export popover on outside click or Escape
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [exportMenuOpen]);

  const handleExportPng = async (quality: MapExportQuality) => {
    const map = mapRef.current;
    if (!map || exportingPng) return;
    setExportingPng(true);
    setExportMenuOpen(false);
    setExportFeedback(null);
    setExportProgress(quality === 'high' ? '高画質マップを生成中…' : 'マップ画像を生成中…');
    try {
      const result = await renderMapToPng({
        map,
        clusters,
        areas,
        showAreas,
        walkedTracks: showTracksOnMap ? visibleWalkedTracks : [],
        currentUserId,
        layerMode: mapLayerMode,
        heatmapMetric,
        bandwidthMeters: heatmapBandwidth,
        latestOnlyPerSpot,
        referencePeakPerHa: heatScaleStats.peakDensityPerHa,
        heatPoints: isHeatmapVisible ? heatPoints : [],
        heatCanvas: heatLayerRef.current?.getCanvas() ?? null,
        shownCount: filteredReports.length,
        totalCount: reports.length,
        activeFilterCount,
        title: exportTitle,
        quality,
        onProgress: (msg) => setExportProgress(msg),
      });
      triggerFileDownload(result.blob, result.filename);
      setExportFeedback(
        result.tilesComposited > 0
          ? `${quality === 'high' ? '高画質' : '標準画質'}マップ画像を書き出しました（${result.width}×${result.height}px）`
          : `マップ画像を書き出しました（背景地図タイルの取得に失敗したためグリッド背景で出力されました）`,
      );
    } catch {
      setExportFeedback('マップ画像の書き出しに失敗しました。少し待ってから再度お試しください。');
    } finally {
      setExportingPng(false);
      setExportProgress(null);
    }
  };

  const handleExportGeoJson = () => {
    setExportMenuOpen(false);
    const fc = buildMapGeoJson(filteredReports, areas);
    const json = JSON.stringify(fc, null, 2);
    const blob = new Blob([json], { type: 'application/geo+json;charset=utf-8;' });
    const filename = buildExportFilename('gomilog-map', 'geojson');
    triggerFileDownload(blob, filename);
    setExportFeedback(`GeoJSON（${fc.features.length}件）を書き出しました`);
  };

  const handleExportFilteredCsv = () => {
    setExportMenuOpen(false);
    const csv = buildAnonymizedCsv(filteredReports, areas);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const filename = buildExportFilename('gomilog-map', 'csv');
    triggerFileDownload(blob, filename);
    setExportFeedback(`表示中データの匿名化CSV（${filteredReports.length}件）を書き出しました`);
  };

  const toggleSpotType = (spot: MicroSpotType) => {
    setFilters((prev) => ({
      ...prev,
      spotTypes: prev.spotTypes.includes(spot)
        ? prev.spotTypes.filter((s) => s !== spot)
        : [...prev.spotTypes, spot],
    }));
  };

  const toggleCategory = (cat: LitterCategory) => {
    setFilters((prev) => ({
      ...prev,
      categories: prev.categories.includes(cat)
        ? prev.categories.filter((c) => c !== cat)
        : [...prev.categories, cat],
    }));
  };

  const toggleEnvironment = (env: EnvironmentType) => {
    setFilters((prev) => ({
      ...prev,
      environments: prev.environments.includes(env)
        ? prev.environments.filter((e) => e !== env)
        : [...prev.environments, env],
    }));
  };

  const toggleQuantity = (qty: QuantityLevel) => {
    setFilters((prev) => ({
      ...prev,
      quantityLevels: prev.quantityLevels.includes(qty)
        ? prev.quantityLevels.filter((q) => q !== qty)
        : [...prev.quantityLevels, qty],
    }));
  };

  const filterPanelBody = (
    <div className="space-y-5">
      <div>
        <label htmlFor="map-search" className="block text-xs font-semibold text-slate-700 mb-1.5">
          キーワード検索
        </label>
        <div className="relative">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            id="map-search"
            type="search"
            value={filters.searchQuery}
            onChange={(e) => setFilters((p) => ({ ...p, searchQuery: e.target.value }))}
            placeholder="ペットボトル、側溝、コメントなど"
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
          />
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="text-xs font-semibold text-slate-700">落ちていた場所</div>
        {SPOT_GROUP_LIST.map((group) => (
          <div key={group.id} className="space-y-1">
            <div className="text-[10px] font-semibold text-slate-400">{group.label}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {MICRO_SPOT_LIST.filter((s) => s.group === group.id).map((spot) => {
                const active = filters.spotTypes.includes(spot.id);
                return (
                  <button
                    key={spot.id}
                    type="button"
                    onClick={() => toggleSpotType(spot.id)}
                    className={`flex items-center gap-1.5 px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-teal-700 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <MicroSpotIcon
                      spotType={spot.id}
                      className="w-3.5 h-3.5 shrink-0 text-teal-700"
                    />
                    <span className="truncate">{spot.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-2.5">
        <div className="text-xs font-semibold text-slate-700">ゴミの種類</div>
        {CATEGORY_GROUP_LIST.map((group) => (
          <div key={group.id} className="space-y-1">
            <div className="text-[10px] font-semibold text-slate-400">{group.label}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {CATEGORY_LIST.filter((c) => c.group === group.id).map((cat) => {
                const active = filters.categories.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => toggleCategory(cat.id)}
                    className={`flex items-center gap-2 px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-teal-700 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-sm flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: cat.color }}
                    >
                      <CategoryIcon category={cat.id} className="w-2.5 h-2.5" />
                    </span>
                    <span className="truncate">{cat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div>
        <div className="text-xs font-semibold text-slate-700 mb-2">回収規模（ゴミ袋換算）</div>
        <div className="grid grid-cols-2 gap-1.5">
          {QUANTITY_LIST.map((q) => {
            const active = filters.quantityLevels.includes(q.id);
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => toggleQuantity(q.id)}
                className={`px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-lg border text-left transition-colors ${
                  active
                    ? 'border-teal-700 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {q.label}
                <span className="text-[11px] text-slate-500 ml-1">({q.rangeLabel})</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="text-xs font-semibold text-slate-700 mb-2">周辺環境</div>
        <div className="grid grid-cols-2 gap-1.5">
          {ENVIRONMENT_LIST.map((env) => {
            const active = filters.environments.includes(env.id);
            return (
              <button
                key={env.id}
                type="button"
                onClick={() => toggleEnvironment(env.id)}
                className={`px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-lg border text-left truncate transition-colors ${
                  active
                    ? 'border-teal-700 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {env.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="map-area" className="block text-xs font-semibold text-slate-700 mb-1">
            調査エリア
          </label>
          <select
            id="map-area"
            value={filters.areaId}
            onChange={(e) => setFilters((p) => ({ ...p, areaId: e.target.value }))}
            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            <option value="all">すべて</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="map-period" className="block text-xs font-semibold text-slate-700 mb-1">
            登録期間
          </label>
          <select
            id="map-period"
            value={filters.dateRange}
            onChange={(e) =>
              setFilters((p) => ({
                ...p,
                dateRange: e.target.value as ReportFilters['dateRange'],
              }))
            }
            className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            <option value="all">全期間</option>
            <option value="7d">直近7日間</option>
            <option value="30d">直近30日間</option>
            <option value="90d">直近90日間</option>
          </select>
        </div>
      </div>

      <div className="space-y-3">
        <div>
          <label htmlFor="map-reporter" className="block text-xs font-semibold text-slate-700 mb-1">
            調査者（匿名IDまたは表示名）
          </label>
          <input
            id="map-reporter"
            type="text"
            value={filters.reporterQuery}
            onChange={(e) => setFilters((p) => ({ ...p, reporterQuery: e.target.value }))}
            placeholder="例: SURV-K402"
            className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
          />
        </div>

        <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer min-h-[36px]">
          <input
            type="checkbox"
            checked={filters.hasPhotoOnly}
            onChange={(e) => setFilters((p) => ({ ...p, hasPhotoOnly: e.target.checked }))}
            className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>写真付きの投稿のみ表示</span>
        </label>
      </div>

      {activeFilterCount > 0 && (
        <button
          type="button"
          onClick={() => setFilters(DEFAULT_FILTERS)}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          絞り込み条件をリセット
        </button>
      )}
    </div>
  );

  const walkedTracksPanelProps = {
    gpsRecording,
    gpsError,
    manualTool,
    onToggleGpsRecording: handleToggleGpsRecording,
    onChangeManualTool: (tool: ManualTrackTool) => {
      setManualTool(tool);
      if (tool !== 'none') {
        setShowTracksOnMap(true);
        setMobileTracksSheetOpen(false);
      }
    },
    draftStrokes: draftTrack.strokes,
    draftElapsedMinutes,
    onUndoDraftStroke: handleUndoDraftStroke,
    onClearDraft: handleClearDraft,
    onSaveDraft: handleSaveDraftTrack,
    savingDraft,
    onQuickLogHere: handleOpenQuickLogHere,
    tracks: walkedTracks,
    showTracksOnMap,
    onToggleShowTracksOnMap: () => setShowTracksOnMap((v) => !v),
    hiddenTrackIds,
    onToggleTrackVisibilityOnMap: handleToggleTrackVisibilityOnMap,
    trackAuthorFilter,
    onChangeTrackAuthorFilter: setTrackAuthorFilter,
    trackFreshnessFilter,
    onChangeTrackFreshnessFilter: setTrackFreshnessFilter,
    shareLivePresence,
    onToggleShareLivePresence: () => setShareLivePresence((v) => !v),
    isPublishingLivePresence,
    liveSurveyors: freshOtherLiveSurveys,
    onFocusLiveSurveyor: handleFocusLiveSurveyor,
    onFocusTrack: handleFocusTrack,
    onUpdateTrack: onUpdateWalkedTrack,
    onDeleteTrack: onDeleteWalkedTrack,
    currentUserId,
    isAdmin,
    isSignedIn,
    onSignIn,
  };

  return (
    <div className="max-w-7xl mx-auto px-0 lg:px-8 lg:py-4">
      <div className="flex flex-col lg:flex-row bg-white lg:border lg:border-slate-200 lg:rounded-2xl overflow-hidden h-[calc(100dvh-112px)] lg:h-[calc(100vh-96px)] min-h-[520px]">
        {/* Desktop Clean 3-Tab Sidebar */}
        {isDesktop && (
          <aside className="flex flex-col w-[356px] shrink-0 border-r border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h1 className="text-base font-bold text-slate-900 truncate">調査マップ</h1>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                    ゴミ記録 {filteredReports.length}件 · 通った道 {walkedTracks.length}件
                  </p>
                </div>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilters(DEFAULT_FILTERS)}
                    className="text-xs font-semibold text-rose-600 hover:text-rose-800 whitespace-nowrap shrink-0"
                  >
                    絞込リセット
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  data-testid="desktop-tab-tracks"
                  onClick={() => setSidebarTab('tracks')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    sidebarTab === 'tracks'
                      ? 'bg-white text-teal-800 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Footprints className="w-3.5 h-3.5 shrink-0" />
                  通った道
                </button>
                <button
                  type="button"
                  data-testid="desktop-tab-filter"
                  onClick={() => setSidebarTab('filter')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    sidebarTab === 'filter'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ListFilter className="w-3.5 h-3.5 shrink-0" />
                  絞込{activeFilterCount > 0 ? `(${activeFilterCount})` : ''}
                </button>
                <button
                  type="button"
                  data-testid="desktop-tab-list"
                  onClick={() => setSidebarTab('list')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-colors tabular-nums whitespace-nowrap ${
                    sidebarTab === 'list'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <List className="w-3.5 h-3.5 shrink-0" />
                  一覧({filteredReports.length})
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              {sidebarTab === 'tracks' ? (
                <div className="p-4">
                  <WalkedTracksPanel {...walkedTracksPanelProps} />
                </div>
              ) : sidebarTab === 'filter' ? (
                <div className="p-4">{filterPanelBody}</div>
              ) : filteredReports.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  表示するゴミ記録がありません。
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {filteredReports.map((rep) => {
                    const cat = CATEGORY_META[rep.category];
                    const env = ENVIRONMENT_META[rep.environment];
                    const qty = QUANTITY_META[rep.quantityLevel];
                    const spot = rep.spotType ? MICRO_SPOT_META[rep.spotType] : null;
                    return (
                      <li key={rep.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedReportId(rep.id);
                            mapRef.current?.setView([rep.latitude, rep.longitude], 17, {
                              animate: false,
                            });
                            onSelectReport(rep);
                          }}
                          className="w-full px-4 py-3 text-left hover:bg-slate-50 flex items-start gap-3 transition-colors"
                        >
                          <span
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0 mt-0.5"
                            style={{ backgroundColor: cat.color }}
                          >
                            <CategoryIcon category={rep.category} className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {cat.label}
                                {rep.subCategory ? `（${rep.subCategory}）` : ''}
                              </span>
                              <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                                {qty.label}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {spot ? `${spot.shortLabel} · ` : ''}
                              {env.label} · {formatTooltipDate(rep.observedAt)}
                            </div>
                            {rep.comment && (
                              <p className="text-[11px] text-slate-600 truncate mt-0.5">
                                {rep.comment}
                              </p>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        )}

        {/* Map Canvas Column */}
        <div className="relative flex-1 flex flex-col min-h-0">
          {/* Clean Single-Row Map Toolbar */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 bg-white border-b border-slate-200 z-20">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              {/* 1-Tap Walked-Path Overlay ON/OFF Toggle */}
              <button
                type="button"
                data-testid="toggle-walked-tracks-overlay-btn"
                onClick={() => setShowTracksOnMap((v) => !v)}
                aria-pressed={showTracksOnMap}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] sm:min-h-[36px] text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  showTracksOnMap
                    ? 'border-teal-700 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {showTracksOnMap ? (
                  <Eye className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span>通った道</span>
                <span className="tabular-nums text-[11px] opacity-75">
                  {showTracksOnMap ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMobileFilterOpen(true)}
                aria-label="絞り込みを開く"
                className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[38px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                絞込{activeFilterCount > 0 ? `(${activeFilterCount})` : ''}
              </button>

              <div
                role="group"
                aria-label="マップ表示レイヤー切り替え"
                className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => setMapLayerMode('markers')}
                  aria-pressed={mapLayerMode === 'markers'}
                  className={`px-2 sm:px-2.5 py-1.5 min-h-[32px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mapLayerMode === 'markers'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ピン
                </button>
                <button
                  type="button"
                  onClick={() => setMapLayerMode('heatmap')}
                  aria-pressed={mapLayerMode === 'heatmap'}
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 min-h-[32px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mapLayerMode === 'heatmap'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                  <span className="hidden sm:inline">ヒートマップ</span>
                  <span className="sm:hidden">密度</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMapLayerMode('both')}
                  aria-pressed={mapLayerMode === 'both'}
                  className={`px-2 sm:px-2.5 py-1.5 min-h-[32px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mapLayerMode === 'both'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span className="hidden sm:inline">両方</span>
                  <span className="sm:hidden">両方</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowAreas((v) => !v)}
                className={`hidden xl:inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  showAreas
                    ? 'border-teal-700 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>調査エリア枠</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div ref={exportMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setExportMenuOpen((v) => !v)}
                  disabled={exportingPng}
                  aria-label="マップを書き出し"
                  aria-haspopup="menu"
                  aria-expanded={exportMenuOpen}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[38px] sm:min-h-[36px] text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span className="hidden sm:inline">
                    {exportingPng ? '書き出し中…' : '書き出し'}
                  </span>
                </button>

                {exportMenuOpen && (
                  <div
                    role="menu"
                    aria-label="マップ書き出し形式の選択"
                    className="absolute right-0 mt-1.5 w-72 sm:w-80 bg-white border border-slate-200 rounded-xl shadow-lg py-2 z-[500]"
                  >
                    <div className="px-3.5 pb-2.5 mb-1.5 border-b border-slate-100">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label
                          htmlFor="map-export-title"
                          className="text-[11px] font-bold text-slate-700"
                        >
                          画像タイトル
                        </label>
                        {exportTitle !== DEFAULT_MAP_EXPORT_TITLE && (
                          <button
                            type="button"
                            onClick={() => setExportTitle(DEFAULT_MAP_EXPORT_TITLE)}
                            className="text-[11px] font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
                          >
                            初期値に戻す
                          </button>
                        )}
                      </div>
                      <input
                        id="map-export-title"
                        type="text"
                        maxLength={80}
                        value={exportTitle}
                        onChange={(e) => setExportTitle(e.target.value)}
                        placeholder={DEFAULT_MAP_EXPORT_TITLE}
                        className="w-full px-2.5 py-2 min-h-[38px] text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                      />
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleExportPng('high')}
                      className="w-full px-3.5 py-2.5 min-h-[48px] flex items-start gap-2.5 text-left hover:bg-teal-50/70 transition-colors"
                    >
                      <ImageDown className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900">
                          高画質マップ画像（PNG）
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          高精細タイル＋凡例・縮尺付き
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleExportPng('standard')}
                      className="w-full px-3.5 py-2.5 min-h-[44px] flex items-start gap-2.5 text-left hover:bg-slate-50 transition-colors"
                    >
                      <ImageDown className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-slate-800">
                          標準画質マップ画像（PNG・軽量）
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          素早く保存・共有向け
                        </span>
                      </span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleExportGeoJson}
                      className="w-full px-3.5 py-2.5 min-h-[44px] flex items-start gap-2.5 text-left hover:bg-slate-50 transition-colors"
                    >
                      <FileJson className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900">
                          GISデータで保存（GeoJSON）
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          QGISやGoogle Earthで開ける標準形式
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleExportFilteredCsv}
                      className="w-full px-3.5 py-2.5 min-h-[44px] flex items-start gap-2.5 text-left hover:bg-slate-50 transition-colors"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900">
                          表示中データ（CSV）
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          絞り込み中の{filteredReports.length}件を匿名化出力
                        </span>
                      </span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleLocateMe}
                aria-label="現在地へ移動"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[38px] sm:min-h-[36px] text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <Crosshair className="w-3.5 h-3.5 text-teal-700" />
                <span className="hidden sm:inline">現在地</span>
              </button>
            </div>
          </div>

          {gpsStatus && (
            <div className="px-4 py-2 text-xs bg-amber-50 text-amber-900 border-b border-amber-200 flex items-center justify-between gap-2">
              <span>{gpsStatus}</span>
              <button
                type="button"
                onClick={() => setGpsStatus(null)}
                aria-label="通知を閉じる"
                className="text-amber-700 hover:text-amber-900"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {exportProgress && (
            <div
              role="status"
              className="px-4 py-2 text-xs bg-slate-900 text-white border-b border-slate-800 tabular-nums"
            >
              {exportProgress}
            </div>
          )}

          {exportFeedback && (
            <div
              role="status"
              className="px-4 py-2 text-xs bg-teal-50 text-teal-900 border-b border-teal-200 flex items-center justify-between gap-2"
            >
              <span className="truncate">{exportFeedback}</span>
              <button
                type="button"
                onClick={() => setExportFeedback(null)}
                aria-label="書き出し通知を閉じる"
                className="text-teal-700 hover:text-teal-900 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* KDE Heatmap Controls */}
          {isHeatmapVisible && (
            <div className="px-3 sm:px-4 py-2 text-xs bg-slate-50 text-slate-700 border-b border-slate-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="ヒートマップ集計指標"
                    className="inline-flex items-center gap-0.5 bg-white border border-slate-200 rounded-lg p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => setHeatmapMetric('items')}
                      aria-pressed={heatmapMetric === 'items'}
                      className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                        heatmapMetric === 'items'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      推定個数
                    </button>
                    <button
                      type="button"
                      onClick={() => setHeatmapMetric('count')}
                      aria-pressed={heatmapMetric === 'count'}
                      className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                        heatmapMetric === 'count'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      登録件数
                    </button>
                    <button
                      type="button"
                      onClick={() => setHeatmapMetric('risk')}
                      aria-pressed={heatmapMetric === 'risk'}
                      className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                        heatmapMetric === 'risk'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      流出リスク
                    </button>
                  </div>

                  <div
                    role="group"
                    aria-label="カーネル解析半径"
                    className="inline-flex items-center gap-0.5 bg-white border border-slate-200 rounded-lg p-0.5"
                  >
                    <span className="px-1.5 text-[10px] font-semibold text-slate-500 whitespace-nowrap">
                      解析半径
                    </span>
                    {HEATMAP_BANDWIDTH_OPTIONS.map((opt) => (
                      <button
                        key={opt.meters}
                        type="button"
                        onClick={() => setHeatmapBandwidth(opt.meters)}
                        aria-pressed={heatmapBandwidth === opt.meters}
                        className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors tabular-nums whitespace-nowrap ${
                          heatmapBandwidth === opt.meters
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    ))}
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={latestOnlyPerSpot}
                      onChange={(e) => setLatestOnlyPerSpot(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>各地点の最新記録のみ</span>
                  </label>
                </div>

                <div className="flex items-center gap-2 text-[11px] tabular-nums text-slate-600">
                  <span>低</span>
                  <span
                    className="w-24 h-2 rounded-full"
                    style={{ background: HEATMAP_LEGEND_CSS_GRADIENT }}
                  />
                  <span>
                    高 ({formatDensityValue(heatScaleStats.peakDensityPerHa)}{' '}
                    {heatScaleStats.unitLabel})
                  </span>
                  {hoverDensityPerHa !== null && hoverDensityPerHa > 0 && (
                    <span className="text-slate-900 font-semibold">
                      · 現在位置 {formatDensityValue(hoverDensityPerHa)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Map Viewport Container */}
          <div className="relative flex-1 min-h-0">
            <div
              ref={mapContainerRef}
              className={`w-full h-full ${
                manualTool === 'draw'
                  ? 'touch-none cursor-crosshair'
                  : manualTool === 'erase'
                    ? 'cursor-pointer'
                    : ''
              }`}
            />

            {/* Floating Manual Draw / Erase Active Banner */}
            {manualTool !== 'none' && (
              <div
                data-testid="manual-tool-active-banner"
                className="absolute top-3 left-3 right-16 sm:right-auto z-[410] flex items-center gap-2 px-3 py-2 bg-slate-900/92 text-white backdrop-blur-md rounded-xl shadow-lg text-xs"
              >
                {manualTool === 'draw' ? (
                  <>
                    <Pencil className="w-3.5 h-3.5 text-teal-300 shrink-0" />
                    <span className="font-medium">道をドラッグしてなぞると印がつきます</span>
                  </>
                ) : (
                  <>
                    <Eraser className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                    <span className="font-medium">記録中の線をタップすると消せます</span>
                  </>
                )}
                {hasDraftPoints && (
                  <button
                    type="button"
                    onClick={handleUndoDraftStroke}
                    className="px-2 py-1 text-[11px] font-semibold bg-white/15 hover:bg-white/25 rounded-md whitespace-nowrap shrink-0"
                  >
                    1本戻す
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setManualTool('none')}
                  className="px-2.5 py-1 text-[11px] font-bold bg-teal-600 hover:bg-teal-500 text-white rounded-md whitespace-nowrap shrink-0"
                >
                  完了
                </button>
              </div>
            )}

            {/* Transient Map Notice */}
            {mapNotice && manualTool === 'none' && (
              <div
                role="status"
                className="absolute top-3 left-3 right-16 sm:right-auto max-w-md z-[410] flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-900/90 text-white backdrop-blur-md rounded-xl shadow-md text-xs"
              >
                <span>{mapNotice}</span>
                <button
                  type="button"
                  onClick={() => setMapNotice(null)}
                  aria-label="閉じる"
                  className="text-slate-300 hover:text-white shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Gentle Non-Blocking Proximity Overlap Banner */}
            {overlapAlert && (
              <div
                role="status"
                data-testid="survey-overlap-banner"
                className={`absolute ${
                  manualTool !== 'none' || mapNotice ? 'top-14' : 'top-3'
                } left-3 right-16 sm:right-auto sm:max-w-md z-[412] flex items-center justify-between gap-2.5 pl-3 pr-1.5 py-2 backdrop-blur-md rounded-xl border shadow-md text-xs ${
                  overlapAlert.kind === 'live_surveyor'
                    ? 'bg-amber-50/95 border-amber-300 text-amber-950'
                    : overlapAlert.kind === 'recent_track'
                      ? 'bg-emerald-50/95 border-emerald-300 text-emerald-950'
                      : 'bg-sky-50/95 border-sky-200 text-slate-900'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0">
                  {overlapAlert.kind === 'live_surveyor' ? (
                    <Radio className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <Info
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        overlapAlert.kind === 'recent_track' ? 'text-emerald-700' : 'text-sky-700'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 leading-snug">
                    <div className="font-bold text-xs">{overlapAlert.title}</div>
                    <div className="text-[11px] opacity-80 mt-0.5">{overlapAlert.detail}</div>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="dismiss-overlap-banner-btn"
                  onClick={() =>
                    setDismissedOverlapIds((prev) => {
                      const next = new Set(prev);
                      next.add(overlapAlert.id);
                      return next;
                    })
                  }
                  aria-label="お知らせを閉じる"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg opacity-70 hover:opacity-100 hover:bg-black/5 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Compact Freshness & Live Surveyors Legend on Map Canvas */}
            {showTracksOnMap && !draftPin && (
              <div
                data-testid="map-freshness-legend"
                className={`absolute ${
                  isDesktop
                    ? 'bottom-3 left-3'
                    : gpsRecording || hasDraftPoints
                      ? 'bottom-[118px] left-3'
                      : 'bottom-[82px] left-3'
                } z-[404] flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 bg-white/92 backdrop-blur-sm border border-slate-200/90 rounded-lg shadow-xs text-[10px] font-medium text-slate-700`}
              >
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="w-3 h-1.5 rounded-full bg-emerald-700/85" />
                  3日以内
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="w-3 h-1 rounded-full bg-sky-600/60" />
                  4〜30日
                </span>
                {trackFreshnessFilter === 'all' && (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                    <span className="w-3 border-t-2 border-dashed border-slate-400" />
                    31日〜
                  </span>
                )}
                {freshOtherLiveSurveys.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleFocusLiveSurveyor(freshOtherLiveSurveys[0])}
                    className="inline-flex items-center gap-1 font-bold text-amber-800 hover:underline whitespace-nowrap"
                  >
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                    調査中 {freshOtherLiveSurveys.length}人
                  </button>
                )}
              </div>
            )}

            {/* Quick-Save Undo Toast */}
            {lastQuickSaved && (
              <div
                role="status"
                className="absolute top-14 left-3 z-[415] flex items-center gap-2.5 px-3.5 py-2 bg-slate-900 text-white rounded-xl shadow-lg text-xs"
              >
                <span>{lastQuickSaved.label}を登録しました</span>
                <button
                  type="button"
                  onClick={() => {
                    const id = lastQuickSaved.reportId;
                    setLastQuickSaved(null);
                    void onUndoQuickReport(id);
                  }}
                  className="inline-flex items-center gap-1 font-bold text-teal-300 hover:text-teal-200 whitespace-nowrap"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  取り消す
                </button>
              </div>
            )}

            {/* Right-Edge Zoom Controls */}
            <div className="absolute right-3 top-3 z-[405] flex flex-col bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl shadow-sm overflow-hidden">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                aria-label="ズームイン"
                className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-100 border-b border-slate-100"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                aria-label="ズームアウト"
                className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-100"
              >
                <Minus className="w-4 h-4" />
              </button>
            </div>

            {/* Click-on-Map Draft Pin Action Card */}
            {draftPin && manualTool === 'none' && (
              <div className="absolute bottom-20 lg:bottom-4 left-3 right-3 sm:left-4 sm:right-auto sm:w-80 z-[415] bg-white border border-slate-200 rounded-2xl shadow-lg p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900">選択した地点</div>
                    <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                      {draftPin.lat.toFixed(5)}, {draftPin.lng.toFixed(5)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDraftPin(null)}
                    aria-label="ピンを消す"
                    className="p-1 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const loc = draftPin;
                      setDraftPin(null);
                      setQuickLogOrigin('map_tap');
                      setQuickLogLocation(loc);
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 px-2.5 min-h-[40px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap"
                  >
                    <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                    すぐ記録
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const loc = draftPin;
                      setDraftPin(null);
                      onNavigateRegisterAt(loc.lat, loc.lng);
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 px-2.5 min-h-[40px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl whitespace-nowrap"
                  >
                    写真付き登録
                  </button>
                </div>
              </div>
            )}

            {/* Mobile Ergonomic Floating Bottom Dock (Always compact, thumb-friendly) */}
            {!isDesktop && !draftPin && (
              <div
                data-testid="mobile-walked-track-dock"
                className="absolute bottom-3 left-3 right-3 z-[410] bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl shadow-lg p-2.5 space-y-2"
              >
                {(gpsRecording || hasDraftPoints) && (
                  <div className="flex items-center justify-between gap-2 px-1 text-xs tabular-nums">
                    <span className="font-bold text-slate-900 flex items-center gap-1.5">
                      {gpsRecording && (
                        <span
                          className="w-2 h-2 rounded-full bg-rose-600 animate-pulse shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      {gpsRecording ? 'GPS記録中' : '保存前の軌跡'}
                    </span>
                    <span className="text-slate-600 font-medium">
                      {formatWalkDistance(draftDistanceMeters)} · {draftElapsedMinutes}分
                    </span>
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="mobile-gps-record-btn"
                    onClick={handleToggleGpsRecording}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[44px] text-xs font-bold rounded-xl transition-colors whitespace-nowrap ${
                      gpsRecording
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-teal-700 hover:bg-teal-800 text-white'
                    }`}
                  >
                    {gpsRecording ? (
                      <>
                        <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                        停止
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                        GPS記録
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-manual-draw-btn"
                    onClick={() => setManualTool((t) => (t === 'draw' ? 'none' : 'draw'))}
                    aria-pressed={manualTool === 'draw'}
                    className={`inline-flex items-center justify-center gap-1 py-2.5 px-3 min-h-[44px] text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
                      manualTool === 'draw'
                        ? 'border-teal-700 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <Pencil className="w-3.5 h-3.5 shrink-0" />
                    なぞる
                  </button>

                  {validDraftStrokeCount > 0 ? (
                    <button
                      type="button"
                      data-testid="mobile-save-track-btn"
                      onClick={() => setMobileTracksSheetOpen(true)}
                      className="inline-flex items-center justify-center gap-1 py-2.5 px-3 min-h-[44px] text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl whitespace-nowrap shrink-0"
                    >
                      <Save className="w-3.5 h-3.5 shrink-0" />
                      保存
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="mobile-open-history-btn"
                      onClick={() => setMobileTracksSheetOpen(true)}
                      className="inline-flex items-center justify-center gap-1 py-2.5 px-3 min-h-[44px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl tabular-nums whitespace-nowrap shrink-0"
                    >
                      <History className="w-3.5 h-3.5 shrink-0" />
                      履歴({walkedTracks.length})
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="mobile-quick-log-btn"
                    onClick={handleOpenQuickLogHere}
                    aria-label="ここにゴミを記録"
                    className="inline-flex items-center justify-center w-11 h-11 text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 active:scale-95 rounded-xl transition-all shrink-0"
                  >
                    <PlusCircle className="w-5 h-5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Filter Drawer */}
      {!isDesktop && mobileFilterOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ゴミ記録の絞り込み"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end"
        >
          <div className="w-full max-h-[85dvh] bg-white rounded-t-3xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                絞り込み（{filteredReports.length}件表示）
              </h2>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                aria-label="閉じる"
                className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">{filterPanelBody}</div>
            <div className="p-4 border-t border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="w-full py-2.5 min-h-[44px] text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl"
              >
                {filteredReports.length}件を地図で見る
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Walked Tracks & History Bottom Sheet */}
      {!isDesktop && mobileTracksSheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="通った道の記録と履歴"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end"
        >
          <div className="w-full max-h-[85dvh] bg-white rounded-t-3xl flex flex-col overflow-hidden">
            <div className="pt-2.5 pb-1 flex justify-center">
              <span className="w-10 h-1.5 bg-slate-300 rounded-full" />
            </div>
            <div className="flex-1 overflow-y-auto px-4 pb-6 pt-1">
              <WalkedTracksPanel
                {...walkedTracksPanelProps}
                onClosePanel={() => setMobileTracksSheetOpen(false)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Quick Litter Registration Sheet while Walking */}
      {quickLogLocation && (
        <SurveyQuickLogSheet
          open={Boolean(quickLogLocation)}
          location={quickLogLocation}
          locationOrigin={quickLogOrigin}
          initialAccuracyMeters={quickLogOrigin === 'gps' ? gpsAccuracyMeters : null}
          linkedSegment={null}
          onClose={() => setQuickLogLocation(null)}
          onOpenFullRegister={() => {
            const loc = quickLogLocation;
            setQuickLogLocation(null);
            onNavigateRegisterAt(loc.lat, loc.lng);
          }}
          onSubmit={async (payload) => {
            const saved = await onQuickSaveReport(payload);
            if (saved) {
              setLastQuickSaved({
                reportId: saved.id,
                label: CATEGORY_META[saved.category].label,
              });
            }
          }}
        />
      )}
    </div>
  );
}
