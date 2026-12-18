import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Ban,
  CheckCircle2,
  Crosshair,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Flame,
  History,
  ImageDown,
  Layers,
  List,
  ListFilter,
  Navigation,
  PlusCircle,
  RotateCcw,
  Route,
  Search,
  SlidersHorizontal,
  Undo2,
  Users,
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
  type CleanReasonTagId,
  type EnvironmentType,
  type LitterCategory,
  type LitterReport,
  type MicroSpotType,
  type QuantityLevel,
  type ReportFilters,
  type SurveyArea,
  type SurveyMethod,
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
import { buildLeafletMarkerHtml, CategoryIcon, MicroSpotIcon } from './CategoryIcon';
import {
  SKIP_REASON_LABELS,
  appendGpsTrailPoint,
  computeDistributionBias,
  createInitialGpsTrailState,
  findClosestSegmentForPoint,
  getBoundaryCenterAndBounds,
  haversineMeters,
  reorderRemainingSegmentsFromPoint,
  type GpsTrailTrackerState,
  type LatLngPoint,
  type RoadSegment,
  type SegmentSkipReason,
  type SurveyBoundary,
  type SurveyCoveragePlan,
} from '../utils/surveyCoveragePlanner';
import {
  buildSavedSurveyRecord,
  compareSurveyRecords,
  type SavedSurveyRecord,
} from '../utils/surveyInquiryReport';
import {
  SurveyRouteNavigator,
  type BoundaryDraftMode,
  type NavigatorDisplayMode,
} from './SurveyRouteNavigator';
import {
  SurveyQuickLogSheet,
  type QuickSurveyLogPayload,
} from './SurveyQuickLogSheet';
import { TeamQrInviteModal } from './TeamQrInviteModal';
import { SurveyHistoryPanel } from './SurveyHistoryPanel';
import { SurveyInquiryReportModal } from './SurveyInquiryReportModal';
import {
  computeTeamMemberStats,
  selectNextSegmentForMember,
  type TeamSegmentAction,
  type TeamSurveyRoom,
} from '../utils/teamSurvey';

type MapLayerMode = 'markers' | 'heatmap' | 'both';

const SURVEY_PLAN_STORAGE_KEY = 'machitrace_survey_coverage_v1';
const SURVEY_TRAIL_STORAGE_KEY = 'gomilog_active_gps_trail_v1';
const SKIP_REASON_ENTRIES = Object.entries(SKIP_REASON_LABELS) as Array<
  [SegmentSkipReason, string]
>;

function loadSavedSurveyPlan(): SurveyCoveragePlan | null {
  try {
    const raw = window.localStorage.getItem(SURVEY_PLAN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SurveyCoveragePlan;
    if (parsed && Array.isArray(parsed.segments) && parsed.boundary) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function loadSavedGpsTrail(): GpsTrailTrackerState {
  try {
    const raw = window.localStorage.getItem(SURVEY_TRAIL_STORAGE_KEY);
    if (!raw) return createInitialGpsTrailState();
    const parsed = JSON.parse(raw) as GpsTrailTrackerState;
    if (parsed && Array.isArray(parsed.points) && typeof parsed.walkedMeters === 'number') {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return createInitialGpsTrailState();
}

interface LitterMapViewProps {
  reports: LitterReport[];
  areas: SurveyArea[];
  focusTarget: { lat: number; lng: number; zoom?: number } | null;
  initialSpotFilter?: MicroSpotType | null;
  onClearInitialSpotFilter?: () => void;
  onClearFocusTarget: () => void;
  onSelectReport: (report: LitterReport) => void;
  onNavigateRegisterAt: (lat: number, lng: number) => void;
  onQuickSaveReport: (
    payload: QuickSurveyLogPayload,
    surveyPlanId?: string,
  ) => Promise<LitterReport | undefined>;
  onUndoQuickReport: (reportId: string) => Promise<void> | void;
  onRecordWalkSession?: (input: {
    areaId: string;
    durationMinutes: number;
    surveyMethod: SurveyMethod;
    notes: string;
  }) => Promise<void>;
  savedSurveys: SavedSurveyRecord[];
  onSaveSurveyRecord: (record: SavedSurveyRecord) => Promise<void> | void;
  onUpdateSurveyRecord: (updated: SavedSurveyRecord) => Promise<void> | void;
  onDeleteSurveyRecord: (recordId: string) => Promise<void> | void;
  isSignedIn: boolean;
  onSignIn: () => Promise<void>;
  currentUserDisplayName: string;
  // Multi-user team survey coordination
  teamRoom: TeamSurveyRoom | null;
  teamMemberId: string;
  preferredTeamName: string;
  pendingInviteCode: string | null;
  teamBusy: boolean;
  teamError: string | null;
  openNavigatorSignal?: number;
  onCreateTeamRoom: (plan: SurveyCoveragePlan, displayName: string) => Promise<void>;
  onJoinTeamRoom: (code: string, displayName: string) => Promise<void>;
  onLeaveTeamRoom: () => void;
  onTeamSegmentAction: (action: TeamSegmentAction) => Promise<void>;
  onTeamLocationUpdate: (pos: LatLngPoint) => void;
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
  onRecordWalkSession,
  savedSurveys,
  onSaveSurveyRecord,
  onUpdateSurveyRecord,
  onDeleteSurveyRecord,
  isSignedIn,
  onSignIn,
  currentUserDisplayName,
  teamRoom,
  teamMemberId,
  preferredTeamName,
  pendingInviteCode,
  teamBusy,
  teamError,
  openNavigatorSignal,
  onCreateTeamRoom,
  onJoinTeamRoom,
  onLeaveTeamRoom,
  onTeamSegmentAction,
  onTeamLocationUpdate,
}: LitterMapViewProps) {
  const [filters, setFilters] = useState<ReportFilters>(DEFAULT_FILTERS);
  const [mapLayerMode, setMapLayerMode] = useState<MapLayerMode>('markers');
  const [heatmapMetric, setHeatmapMetric] = useState<HeatmapMetric>('items');
  const [heatmapBandwidth, setHeatmapBandwidth] =
    useState<HeatmapBandwidthMeters>(DEFAULT_HEATMAP_BANDWIDTH);
  const [latestOnlyPerSpot, setLatestOnlyPerSpot] = useState(false);
  const [hoverDensityPerHa, setHoverDensityPerHa] = useState<number | null>(null);
  const [showAreas, setShowAreas] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<'navigator' | 'history' | 'filter' | 'list'>(
    'navigator',
  );
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileSheetView, setMobileSheetView] = useState<'navigator' | 'history'>('navigator');
  const [mobileNavSetupTab, setMobileNavSetupTab] = useState<'create' | 'join'>('create');
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [draftPin, setDraftPin] = useState<{ lat: number; lng: number } | null>(null);
  const [zoomLevel, setZoomLevel] = useState(14);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportTitle, setExportTitle] = useState(DEFAULT_MAP_EXPORT_TITLE);
  const [exportingPng, setExportingPng] = useState(false);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  // Survey boundary & road-following complete-coverage navigator state
  const [surveyPlan, setSurveyPlan] = useState<SurveyCoveragePlan | null>(() => loadSavedSurveyPlan());
  const [navDisplayMode, setNavDisplayMode] = useState<NavigatorDisplayMode>('route');
  const [draftBoundaryMode, setDraftBoundaryMode] = useState<BoundaryDraftMode>('radius');
  const [radiusCenter, setRadiusCenter] = useState<LatLngPoint>({ lat: 35.6138, lng: 139.6285 });
  const [radiusMeters, setRadiusMeters] = useState<number>(250);
  const [polygonPoints, setPolygonPoints] = useState<LatLngPoint[]>([]);
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [gpsTracking, setGpsTracking] = useState(false);
  const [gpsNavError, setGpsNavError] = useState<string | null>(null);
  const [gpsPosition, setGpsPosition] = useState<LatLngPoint | null>(null);
  const [gpsTrail, setGpsTrail] = useState<GpsTrailTrackerState>(() => loadSavedGpsTrail());
  const [surveyStartedAtMs, setSurveyStartedAtMs] = useState<number | null>(() =>
    loadSavedSurveyPlan() ? Date.now() : null,
  );
  const [elapsedMinutes, setElapsedMinutes] = useState<number>(0);

  // In-map quick-log sheet, undo bar, QR invite modal, inquiry report modal, and mobile skip picker
  const [quickLogState, setQuickLogState] = useState<{
    open: boolean;
    location: LatLngPoint;
    segment: RoadSegment | null;
  } | null>(null);
  const [lastQuickSaved, setLastQuickSaved] = useState<{
    reportId: string;
    label: string;
  } | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [activeReportModalRecord, setActiveReportModalRecord] = useState<SavedSurveyRecord | null>(
    null,
  );
  const [resurveyingId, setResurveyingId] = useState<string | null>(null);
  const [mobileSkipPickerOpen, setMobileSkipPickerOpen] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const heatLayerRef = useRef<LeafletCanvasHeatmapLayer | null>(null);
  const areaLayerRef = useRef<L.LayerGroup | null>(null);
  const gpsTrailLayerRef = useRef<L.LayerGroup | null>(null);
  const coverageLayerRef = useRef<L.LayerGroup | null>(null);
  const gpsMarkerRef = useRef<L.CircleMarker | null>(null);
  const draftMarkerRef = useRef<L.Marker | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);
  const gpsTrailRef = useRef<GpsTrailTrackerState>(gpsTrail);
  const boundaryClickStateRef = useRef<{
    isPicking: boolean;
    mode: BoundaryDraftMode;
  }>({ isPicking: false, mode: 'radius' });

  const effectivePlan = teamRoom ? teamRoom.plan : surveyPlan;
  const isHeatmapVisible = mapLayerMode === 'heatmap' || mapLayerMode === 'both';
  const areMarkersVisible = mapLayerMode === 'markers' || mapLayerMode === 'both';
  const isNavigatorDrawing = (sidebarTab === 'navigator' || mobileNavOpen) && !effectivePlan;
  const isAnyOverlayOpen = Boolean(
    quickLogState?.open || qrModalOpen || activeReportModalRecord || mobileNavOpen || mobileFilterOpen,
  );
  const fittedRoomCodeRef = useRef<string | null>(null);

  useEffect(() => {
    gpsTrailRef.current = gpsTrail;
    try {
      if (gpsTrail.points.length > 0) {
        window.localStorage.setItem(SURVEY_TRAIL_STORAGE_KEY, JSON.stringify(gpsTrail));
      } else {
        window.localStorage.removeItem(SURVEY_TRAIL_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [gpsTrail]);

  useEffect(() => {
    if (!effectivePlan) {
      setElapsedMinutes(0);
      return;
    }
    const startMs = surveyStartedAtMs ?? Date.now();
    if (surveyStartedAtMs === null) {
      setSurveyStartedAtMs(startMs);
    }
    const updateElapsed = () => {
      setElapsedMinutes(Math.max(0, Math.floor((Date.now() - startMs) / 60_000)));
    };
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 30_000);
    return () => window.clearInterval(timer);
  }, [effectivePlan?.id, surveyStartedAtMs]);

  useEffect(() => {
    if (!lastQuickSaved) return;
    const t = window.setTimeout(() => setLastQuickSaved(null), 6500);
    return () => window.clearTimeout(t);
  }, [lastQuickSaved]);

  useEffect(() => {
    boundaryClickStateRef.current = {
      isPicking: isNavigatorDrawing,
      mode: draftBoundaryMode,
    };
  }, [isNavigatorDrawing, draftBoundaryMode]);

  useEffect(() => {
    try {
      if (surveyPlan) {
        window.localStorage.setItem(SURVEY_PLAN_STORAGE_KEY, JSON.stringify(surveyPlan));
      } else {
        window.localStorage.removeItem(SURVEY_PLAN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [surveyPlan]);

  // Open navigator automatically when joining via ?room=CODE or external trigger
  useEffect(() => {
    if (pendingInviteCode) {
      setSidebarTab('navigator');
      setMobileNavSetupTab('join');
      if (window.innerWidth < 1024) {
        setMobileNavOpen(true);
      }
    } else if (openNavigatorSignal && openNavigatorSignal > 0) {
      setSidebarTab('navigator');
      setMobileNavSetupTab('create');
      if (window.innerWidth < 1024) {
        setMobileNavOpen(true);
      }
    }
  }, [pendingInviteCode, openNavigatorSignal]);

  // Track desktop vs mobile breakpoint cleanly so only one navigator/filter form mounts in DOM
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      setIsDesktop(mq.matches);
      if (mq.matches) {
        setMobileNavOpen(false);
        setMobileFilterOpen(false);
      }
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Keep Leaflet viewport tiles & click hit-testing aligned when toolbar bars expand/collapse
  useEffect(() => {
    const t = window.setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 80);
    return () => window.clearTimeout(t);
  }, [isHeatmapVisible, Boolean(effectivePlan), isDesktop]);

  // Fit viewport cleanly when joining or creating a team survey room
  useEffect(() => {
    if (!teamRoom) {
      fittedRoomCodeRef.current = null;
      return;
    }
    if (fittedRoomCodeRef.current === teamRoom.code) return;
    fittedRoomCodeRef.current = teamRoom.code;
    setSidebarTab('navigator');
    const map = mapRef.current;
    if (map) {
      const b = getBoundaryCenterAndBounds(teamRoom.plan.boundary);
      map.fitBounds(
        [
          [b.minLat, b.minLng],
          [b.maxLat, b.maxLng],
        ],
        { padding: [36, 36], animate: false },
      );
    }
  }, [teamRoom]);

  // Apply initial spot filter when navigated from HomeView
  useEffect(() => {
    if (!initialSpotFilter) return;
    setFilters({ ...DEFAULT_FILTERS, spotTypes: [initialSpotFilter] });
    setSidebarTab('list');
    onClearInitialSpotFilter?.();
  }, [initialSpotFilter, onClearInitialSpotFilter]);

  const filteredReports = useMemo(() => filterReports(reports, filters), [reports, filters]);
  const distributionBias = useMemo(
    () => (effectivePlan ? computeDistributionBias(effectivePlan, filteredReports) : null),
    [effectivePlan, filteredReports],
  );
  const teamMemberStats = useMemo(
    () => (teamRoom ? computeTeamMemberStats(teamRoom, reports) : []),
    [teamRoom, reports],
  );
  const memberNextSegment = useMemo(() => {
    if (!effectivePlan) return null;
    if (teamRoom) {
      return selectNextSegmentForMember(effectivePlan, teamRoom.segmentStates, teamMemberId)
        .segment;
    }
    return distributionBias?.nextUnvisited ?? null;
  }, [effectivePlan, teamRoom, teamMemberId, distributionBias]);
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

  // Mount Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [35.6138, 139.6285],
      zoom: 14,
      zoomControl: true,
      zoomAnimation: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      crossOrigin: 'anonymous',
    }).addTo(map);

    areaLayerRef.current = L.layerGroup().addTo(map);
    gpsTrailLayerRef.current = L.layerGroup().addTo(map);
    coverageLayerRef.current = L.layerGroup().addTo(map);
    heatLayerRef.current = new LeafletCanvasHeatmapLayer([], {
      bandwidthMeters: DEFAULT_HEATMAP_BANDWIDTH,
      maxOpacity: 0.82,
      showContours: true,
    }).addTo(map);
    markerLayerRef.current = L.layerGroup().addTo(map);

    map.on('zoomend', () => {
      setZoomLevel(map.getZoom());
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const clickedPt: LatLngPoint = {
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      };
      if (boundaryClickStateRef.current.isPicking) {
        setDraftPin(null);
        if (boundaryClickStateRef.current.mode === 'polygon') {
          setPolygonPoints((prev) => (prev.length >= 24 ? prev : [...prev, clickedPt]));
        } else {
          setRadiusCenter(clickedPt);
        }
        return;
      }
      setDraftPin(clickedPt);
    });

    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(resizeTimer);
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
      map.stop();
      map.off();
      map.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      heatLayerRef.current = null;
      areaLayerRef.current = null;
      gpsTrailLayerRef.current = null;
      coverageLayerRef.current = null;
      gpsMarkerRef.current = null;
      draftMarkerRef.current = null;
    };
  }, []);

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

  // Respond to external focus target (e.g. "地図で確認" from Home or Analytics)
  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    mapRef.current.setView([focusTarget.lat, focusTarget.lng], focusTarget.zoom ?? 17, {
      animate: false,
    });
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

  // Render Survey Coverage Boundary, Draft Preview, and Road-Following Route / Bias Overlay
  useEffect(() => {
    const layer = coverageLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (!effectivePlan) {
      if (!isNavigatorDrawing) return;

      if (draftBoundaryMode === 'radius') {
        L.circle([radiusCenter.lat, radiusCenter.lng], {
          radius: radiusMeters,
          color: '#0F766E',
          weight: 2,
          dashArray: '6 5',
          fillColor: '#0F766E',
          fillOpacity: 0.1,
        }).addTo(layer);

        L.circleMarker([radiusCenter.lat, radiusCenter.lng], {
          radius: 7,
          color: '#ffffff',
          weight: 2.5,
          fillColor: '#0F766E',
          fillOpacity: 1,
        })
          .bindTooltip(`調査中心（半径${radiusMeters}m）`, { direction: 'top' })
          .addTo(layer);
      } else if (polygonPoints.length > 0) {
        const latLngs = polygonPoints.map((p) => [p.lat, p.lng] as [number, number]);
        if (latLngs.length >= 3) {
          L.polygon(latLngs, {
            color: '#0F766E',
            weight: 2,
            dashArray: '6 5',
            fillColor: '#0F766E',
            fillOpacity: 0.12,
          }).addTo(layer);
        } else if (latLngs.length === 2) {
          L.polyline(latLngs, {
            color: '#0F766E',
            weight: 2.5,
            dashArray: '6 5',
          }).addTo(layer);
        }

        polygonPoints.forEach((p, idx) => {
          const icon = L.divIcon({
            className: 'litter-marker-icon',
            html: `<div style="width:22px;height:22px;border-radius:9999px;background:#0F766E;color:#fff;border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;">${idx + 1}</div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          });
          L.marker([p.lat, p.lng], { icon }).addTo(layer);
        });
      }
      return;
    }

    // Active plan boundary outline
    if (effectivePlan.boundary.mode === 'radius') {
      L.circle([effectivePlan.boundary.center.lat, effectivePlan.boundary.center.lng], {
        radius: effectivePlan.boundary.radiusMeters,
        color: '#0F766E',
        weight: 2,
        dashArray: '6 6',
        fillColor: '#0F766E',
        fillOpacity: 0.03,
        interactive: false,
      }).addTo(layer);
    } else {
      L.polygon(
        effectivePlan.boundary.polygon.map((p) => [p.lat, p.lng] as [number, number]),
        {
          color: '#0F766E',
          weight: 2,
          dashArray: '6 6',
          fillColor: '#0F766E',
          fillOpacity: 0.03,
          interactive: false,
        },
      ).addTo(layer);
    }

    const statById = new Map(
      (distributionBias?.segmentStats ?? []).map((st) => [st.segmentId, st]),
    );
    const memberById = new Map(
      (teamRoom?.members ?? []).map((m) => [m.memberId, m]),
    );
    const myColor = memberById.get(teamMemberId)?.color ?? '#0F766E';
    const nextSegId = memberNextSegment?.id ?? null;

    for (const seg of effectivePlan.segments) {
      const latLngs = seg.points.map((p) => [p.lat, p.lng] as [number, number]);
      const stat = statById.get(seg.id);
      const teamSegState = teamRoom?.segmentStates[seg.id];
      const assignedMember = teamSegState?.assignedMemberId
        ? memberById.get(teamSegState.assignedMemberId)
        : undefined;
      const isNext = navDisplayMode === 'route' && seg.id === nextSegId;

      let color = assignedMember ? assignedMember.color : '#2563EB';
      let weight = 4;
      let opacity = 0.76;
      let dashArray: string | undefined = '6 6';

      if (seg.skipped) {
        color = '#94A3B8';
        weight = 3.5;
        opacity = 0.55;
        dashArray = '3 7';
      } else if (navDisplayMode === 'bias' && stat) {
        if (stat.status === 'hotspot') {
          color = '#DC2626';
          weight = 6;
          opacity = 0.94;
          dashArray = undefined;
        } else if (stat.status === 'moderate') {
          color = '#D97706';
          weight = 5;
          opacity = 0.88;
          dashArray = undefined;
        } else if (stat.status === 'clean') {
          color = '#10B981';
          weight = 5;
          opacity = 0.85;
          dashArray = undefined;
        } else {
          color = '#94A3B8';
          weight = 3.5;
          opacity = 0.65;
          dashArray = '5 6';
        }
      } else {
        if (seg.visited) {
          color = '#10B981';
          weight = 5;
          opacity = 0.88;
          dashArray = undefined;
        } else if (isNext) {
          color = myColor;
          weight = 6.5;
          opacity = 0.98;
          dashArray = undefined;
        } else if (assignedMember) {
          color = assignedMember.color;
          weight = assignedMember.memberId === teamMemberId ? 4.5 : 3.5;
          opacity = assignedMember.memberId === teamMemberId ? 0.82 : 0.58;
          dashArray = '6 6';
        }
      }

      if (isNext && !seg.skipped) {
        L.polyline(latLngs, {
          color: '#FFFFFF',
          weight: 10,
          opacity: 0.92,
          interactive: false,
        }).addTo(layer);
      }

      const statusText = seg.skipped
        ? `通行不可（${SKIP_REASON_LABELS[seg.skipReason ?? 'other']}・クリックで調査対象へ戻す）`
        : navDisplayMode === 'bias' && stat
          ? stat.status === 'unvisited'
            ? '未調査'
            : stat.reportCount === 0
              ? `クリーン確認済（0件${teamSegState?.visitedByName ? ` · ${teamSegState.visitedByName}` : ''}）`
              : `発見${stat.reportCount}件（${stat.densityPer100m}件/100m）`
          : seg.visited
            ? teamSegState?.visitedByName
              ? `踏破済（${teamSegState.visitedByName}）`
              : '踏破済'
            : isNext
              ? `次の案内（${seg.bearingLabel}へ${seg.lengthMeters}m）`
              : assignedMember
                ? `担当：${assignedMember.displayName}（クリックで踏破切替）`
                : '未調査（クリックで踏破切替）';

      const line = L.polyline(latLngs, {
        color,
        weight,
        opacity,
        dashArray,
        lineCap: 'round',
        lineJoin: 'round',
      })
        .bindTooltip(`#${seg.orderIndex} ${seg.name} · ${statusText}`, {
          sticky: true,
          className: 'text-xs font-medium',
        })
        .addTo(layer);

      line.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        if (seg.skipped) {
          if (teamRoom) {
            void onTeamSegmentAction({
              type: 'unskip',
              segmentId: seg.id,
              memberId: teamMemberId,
            });
          } else {
            setSurveyPlan((prev) =>
              prev
                ? {
                    ...prev,
                    segments: prev.segments.map((s) =>
                      s.id === seg.id
                        ? { ...s, skipped: false, skipReason: undefined, skippedAt: undefined }
                        : s,
                    ),
                  }
                : prev,
            );
          }
          return;
        }
        if (teamRoom) {
          void onTeamSegmentAction({
            type: 'toggle_visited',
            segmentId: seg.id,
            memberId: teamMemberId,
          });
          return;
        }
        setSurveyPlan((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            segments: prev.segments.map((s) =>
              s.id === seg.id
                ? {
                    ...s,
                    visited: !s.visited,
                    visitedAt: !s.visited ? new Date().toISOString() : undefined,
                  }
                : s,
            ),
          };
        });
      });

      if (isNext && !seg.skipped && seg.points.length > 0) {
        const startPt = seg.points[0];
        const badge = L.divIcon({
          className: 'litter-marker-icon',
          html: `<div style="padding:2px 7px;border-radius:9999px;background:${myColor};color:#fff;border:2px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,0.35);font-size:11px;font-weight:700;white-space:nowrap;">#${seg.orderIndex} ${seg.bearingLabel}</div>`,
          iconSize: [58, 24],
          iconAnchor: [29, 12],
        });
        L.marker([startPt.lat, startPt.lng], { icon: badge, interactive: false }).addTo(layer);
      }
    }

    // Render live teammate markers (GPS position or their next assigned segment midpoint)
    if (teamRoom && navDisplayMode === 'route') {
      for (const mem of teamRoom.members) {
        if (mem.memberId === teamMemberId || !mem.online) continue;
        const pos =
          mem.lastPosition ??
          selectNextSegmentForMember(effectivePlan, teamRoom.segmentStates, mem.memberId).segment
            ?.midpoint;
        if (!pos) continue;
        const initial = mem.displayName.slice(0, 1) || '仲';
        const icon = L.divIcon({
          className: 'litter-marker-icon',
          html: `<div style="width:26px;height:26px;border-radius:9999px;background:${mem.color};color:#fff;border:2.5px solid #fff;box-shadow:0 3px 8px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">${initial}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });
        L.marker([pos.lat, pos.lng], { icon })
          .bindTooltip(`${mem.displayName}（調査中）`, { direction: 'top' })
          .addTo(layer);
      }
    }
  }, [
    effectivePlan,
    teamRoom,
    teamMemberId,
    memberNextSegment,
    onTeamSegmentAction,
    distributionBias,
    navDisplayMode,
    isNavigatorDrawing,
    draftBoundaryMode,
    radiusCenter,
    radiusMeters,
    polygonPoints,
  ]);

  // Render walked GPS breadcrumb trail polyline
  useEffect(() => {
    const layer = gpsTrailLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (gpsTrail.points.length >= 2) {
      L.polyline(
        gpsTrail.points.map((p) => [p.lat, p.lng] as [number, number]),
        {
          color: '#2563EB',
          weight: 4,
          opacity: 0.72,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        },
      ).addTo(layer);
    }
  }, [gpsTrail.points]);

  // Render live GPS tracking dot during active survey
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (gpsMarkerRef.current) {
      gpsMarkerRef.current.remove();
      gpsMarkerRef.current = null;
    }
    if (gpsTracking && gpsPosition) {
      gpsMarkerRef.current = L.circleMarker([gpsPosition.lat, gpsPosition.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#0284C7',
        fillOpacity: 1,
      })
        .bindTooltip('現在地（GPS追従中）', { direction: 'top' })
        .addTo(map);
    }
  }, [gpsTracking, gpsPosition]);

  // Watch live GPS when tracking is enabled (breadcrumb trail + checkpoint-based auto-visit)
  const effectivePlanRef = useRef(effectivePlan);
  const teamRoomRef = useRef(teamRoom);
  useEffect(() => {
    effectivePlanRef.current = effectivePlan;
    teamRoomRef.current = teamRoom;
  }, [effectivePlan, teamRoom]);

  useEffect(() => {
    if (!gpsTracking || !effectivePlan) {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
      return;
    }
    if (!navigator.geolocation) {
      setGpsNavError('この端末はGPS追従に対応していません。区間リストから手動で完了できます。');
      setGpsTracking(false);
      return;
    }
    setGpsNavError(null);
    gpsWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const pt: LatLngPoint = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setGpsPosition(pt);
        const activeTeam = teamRoomRef.current;
        const currentPlan = effectivePlanRef.current;
        if (!currentPlan) return;

        const trailRes = appendGpsTrailPoint(gpsTrailRef.current, currentPlan, {
          lat: pt.lat,
          lng: pt.lng,
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 12,
          timestamp: pos.timestamp || Date.now(),
        });
        if (trailRes.acceptedPoint) {
          setGpsTrail(trailRes.tracker);
        }

        if (activeTeam) {
          onTeamLocationUpdate(pt);
          if (trailRes.newlyVisitedIds.length > 0) {
            void onTeamSegmentAction({
              type: 'mark_near_point',
              segmentIds: trailRes.newlyVisitedIds,
              memberId: teamMemberId,
            });
          }
          return;
        }

        if (trailRes.newlyVisitedIds.length > 0) {
          setSurveyPlan(trailRes.plan);
        }
      },
      () => {
        setGpsNavError('GPSを取得できませんでした。地図やリストから手動で踏破を記録できます。');
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 10000 },
    );
    return () => {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
    };
  }, [gpsTracking, Boolean(effectivePlan), teamMemberId, onTeamLocationUpdate, onTeamSegmentAction]);

  const handleGenerateSurveyPlan = async (
    boundary: SurveyBoundary,
    name?: string,
    extra?: { areaGroupId?: string; roundNumber?: number },
  ) => {
    setGeneratingPlan(true);
    setPlanError(null);
    try {
      const resp = await fetch('/api/survey-route/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boundary,
          name,
          startPoint: gpsPosition ?? undefined,
          areaGroupId: extra?.areaGroupId,
          roundNumber: extra?.roundNumber,
        }),
      });
      const json = (await resp.json()) as {
        plan?: SurveyCoveragePlan;
        error?: string;
      };
      if (!resp.ok || !json.plan) {
        throw new Error(json.error || '調査ルートの生成に失敗しました。');
      }
      setSurveyPlan(json.plan);
      setGpsTrail(createInitialGpsTrailState());
      setSurveyStartedAtMs(Date.now());
      setElapsedMinutes(0);
      setNavDisplayMode('route');
      setDraftPin(null);

      // Fit map viewport cleanly to the generated boundary
      const map = mapRef.current;
      if (map) {
        const b = getBoundaryCenterAndBounds(json.plan.boundary);
        map.fitBounds(
          [
            [b.minLat, b.minLng],
            [b.maxLat, b.maxLng],
          ],
          { padding: [36, 36], animate: false },
        );
      }
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : '調査ルートの生成中にエラーが発生しました。',
      );
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleReorderFromCurrent = () => {
    if (!surveyPlan || teamRoom) return;
    const mapCenter = mapRef.current?.getCenter();
    const anchor: LatLngPoint =
      gpsPosition ??
      (mapCenter ? { lat: mapCenter.lat, lng: mapCenter.lng } : radiusCenter);
    setSurveyPlan((prev) => (prev ? reorderRemainingSegmentsFromPoint(prev, anchor) : prev));
  };

  const handleToggleSegmentVisited = (segmentId: string) => {
    if (teamRoom) {
      void onTeamSegmentAction({
        type: 'toggle_visited',
        segmentId,
        memberId: teamMemberId,
      });
      return;
    }
    setSurveyPlan((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === segmentId
            ? {
                ...s,
                visited: !s.visited,
                skipped: false,
                skipReason: undefined,
                visitedAt: !s.visited ? new Date().toISOString() : undefined,
              }
            : s,
        ),
      };
    });
  };

  const handleSkipSegment = (segmentId: string, reason: SegmentSkipReason) => {
    setMobileSkipPickerOpen(false);
    if (teamRoom) {
      void onTeamSegmentAction({
        type: 'skip',
        segmentId,
        memberId: teamMemberId,
        reason,
      });
      return;
    }
    setSurveyPlan((prev) => {
      if (!prev) return prev;
      const updated: SurveyCoveragePlan = {
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === segmentId
            ? {
                ...s,
                visited: false,
                visitedAt: undefined,
                skipped: true,
                skipReason: reason,
                skippedAt: new Date().toISOString(),
              }
            : s,
        ),
      };
      const upcoming = updated.segments.find((s) => !s.visited && !s.skipped);
      if (upcoming && mapRef.current) {
        mapRef.current.panTo([upcoming.midpoint.lat, upcoming.midpoint.lng], { animate: false });
      }
      return updated;
    });
  };

  const handleUnskipSegment = (segmentId: string) => {
    if (teamRoom) {
      void onTeamSegmentAction({
        type: 'unskip',
        segmentId,
        memberId: teamMemberId,
      });
      return;
    }
    setSurveyPlan((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === segmentId
            ? {
                ...s,
                skipped: false,
                skipReason: undefined,
                skippedAt: undefined,
              }
            : s,
        ),
      };
    });
  };

  const handleCompleteNextSegment = (cleanInfo?: {
    cleanReasonTag?: CleanReasonTagId;
    cleanNote?: string;
  }) => {
    const nextSeg = memberNextSegment;
    if (!nextSeg) return;
    setMobileSkipPickerOpen(false);
    if (teamRoom) {
      void onTeamSegmentAction({
        type: 'complete',
        segmentId: nextSeg.id,
        memberId: teamMemberId,
        cleanReasonTag: cleanInfo?.cleanReasonTag,
        cleanNote: cleanInfo?.cleanNote,
      });
      return;
    }
    setSurveyPlan((prev) => {
      if (!prev) return prev;
      const updated: SurveyCoveragePlan = {
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === nextSeg.id
            ? {
                ...s,
                visited: true,
                skipped: false,
                skipReason: undefined,
                visitedAt: new Date().toISOString(),
                cleanReasonTag: cleanInfo?.cleanReasonTag ?? s.cleanReasonTag,
                cleanNote: cleanInfo?.cleanNote ?? s.cleanNote,
              }
            : s,
        ),
      };
      const upcoming = updated.segments.find((s) => !s.visited && !s.skipped);
      if (upcoming && mapRef.current) {
        mapRef.current.panTo([upcoming.midpoint.lat, upcoming.midpoint.lng], { animate: false });
      }
      return updated;
    });
  };

  const handleOpenQuickLog = (lat: number, lng: number, segment?: RoadSegment | null) => {
    const pt: LatLngPoint = { lat, lng };
    const resolvedSeg =
      segment ?? (effectivePlan ? findClosestSegmentForPoint(effectivePlan, pt, 45) : null);
    setDraftPin(null);
    setMobileNavOpen(false);
    setMobileSkipPickerOpen(false);
    setQuickLogState({
      open: true,
      location: pt,
      segment: resolvedSeg,
    });
  };

  const handleSubmitQuickLog = async (payload: QuickSurveyLogPayload) => {
    const saved = await onQuickSaveReport(payload, effectivePlan?.id);
    setQuickLogState(null);
    if (saved) {
      setLastQuickSaved({
        reportId: saved.id,
        label: `${CATEGORY_META[saved.category].label}を記録しました`,
      });
    }
  };

  const handleFinishAndSummarize = async () => {
    if (!effectivePlan) return;
    const participantNames = teamRoom
      ? teamRoom.members.map((m) => m.displayName)
      : [currentUserDisplayName];
    const duration = Math.max(1, elapsedMinutes || effectivePlan.estimatedWalkMinutes || 5);
    const walkedMeters =
      gpsTrail.walkedMeters > 0
        ? gpsTrail.walkedMeters
        : distributionBias?.visitedLengthMeters ?? effectivePlan.totalLengthMeters;

    const record = buildSavedSurveyRecord({
      plan: effectivePlan,
      reports,
      durationMinutes: duration,
      walkedMeters,
      participantNames,
      isTeamSurvey: Boolean(teamRoom),
      roomCode: teamRoom?.code,
      roundNumber: effectivePlan.roundNumber,
    });

    await onSaveSurveyRecord(record);

    if (onRecordWalkSession && elapsedMinutes >= 1) {
      const center = getBoundaryCenterAndBounds(effectivePlan.boundary).center;
      let nearestAreaId = areas[0]?.id ?? 'area-default';
      let bestDist = Infinity;
      for (const area of areas) {
        const d = haversineMeters(center, { lat: area.centerLat, lng: area.centerLng });
        if (d < bestDist) {
          bestDist = d;
          nearestAreaId = area.id;
        }
      }
      void onRecordWalkSession({
        areaId: nearestAreaId,
        durationMinutes: duration,
        surveyMethod: 'walking',
        notes: `${record.title}（踏破${record.biasSnapshot.coveragePct}%・発見${record.biasSnapshot.totalMatchedReports}件）`,
      }).catch(() => {});
    }

    setMobileNavOpen(false);
    setActiveReportModalRecord(record);
  };

  const handleUpdateSavedSurvey = async (updated: SavedSurveyRecord) => {
    await onUpdateSurveyRecord(updated);
    setActiveReportModalRecord(updated);
  };

  const handleDeleteSavedSurvey = async (recordId: string) => {
    await onDeleteSurveyRecord(recordId);
    setActiveReportModalRecord((prev) => (prev && prev.id === recordId ? null : prev));
  };

  const handleResurveySameArea = async (record: SavedSurveyRecord) => {
    if (resurveyingId) return;
    setResurveyingId(record.id);
    try {
      const sameGroup = savedSurveys.filter((r) => r.areaGroupId === record.areaGroupId);
      const maxRound = sameGroup.reduce((m, r) => Math.max(m, r.roundNumber), record.roundNumber);
      const baseTitle = record.title.replace(/（第\d+回）$/, '').trim();
      await handleGenerateSurveyPlan(record.planSnapshot.boundary, baseTitle, {
        areaGroupId: record.areaGroupId,
        roundNumber: maxRound + 1,
      });
      setSidebarTab('navigator');
      setMobileSheetView('navigator');
      setMobileNavOpen(false);
    } finally {
      setResurveyingId(null);
    }
  };

  const activeReportComparison = useMemo(() => {
    if (!activeReportModalRecord) return null;
    const peers = savedSurveys
      .filter((r) => r.areaGroupId === activeReportModalRecord.areaGroupId)
      .sort((a, b) => a.conductedAt.localeCompare(b.conductedAt));
    if (peers.length < 2) return null;
    const earliest = peers[0];
    if (earliest.id === activeReportModalRecord.id) return null;
    return compareSurveyRecords(earliest, activeReportModalRecord);
  }, [activeReportModalRecord, savedSurveys]);

  const handleClaimSegment = (segmentId: string) => {
    if (!teamRoom) return;
    void onTeamSegmentAction({
      type: 'claim',
      segmentId,
      memberId: teamMemberId,
    });
  };

  const handleFocusSegment = (seg: RoadSegment) => {
    mapRef.current?.setView([seg.midpoint.lat, seg.midpoint.lng], Math.max(zoomLevel, 17), {
      animate: false,
    });
    setMobileNavOpen(false);
  };

  const handleFocusPoint = (pt: LatLngPoint) => {
    mapRef.current?.setView([pt.lat, pt.lng], Math.max(zoomLevel, 17), {
      animate: false,
    });
    setMobileNavOpen(false);
  };

  const handleResetSurveyPlan = () => {
    setGpsTracking(false);
    setSurveyPlan(null);
    setGpsTrail(createInitialGpsTrailState());
    setSurveyStartedAtMs(null);
    setElapsedMinutes(0);
    setPlanError(null);
    setPolygonPoints([]);
    const c = mapRef.current?.getCenter();
    if (c) {
      setRadiusCenter({ lat: Number(c.lat.toFixed(6)), lng: Number(c.lng.toFixed(6)) });
    }
  };

  const handleOpenNavigator = (setupTab: 'create' | 'join' = 'create') => {
    const c = mapRef.current?.getCenter();
    if (c && !effectivePlan) {
      setRadiusCenter({ lat: Number(c.lat.toFixed(6)), lng: Number(c.lng.toFixed(6)) });
    }
    setMobileNavSetupTab(setupTab);
    setMobileSheetView('navigator');
    setSidebarTab('navigator');
    if (window.innerWidth < 1024) {
      setMobileNavOpen(true);
    }
  };

  // Render geographically calibrated Float32 Quartic KDE heatmap layer
  useEffect(() => {
    const heatLayer = heatLayerRef.current;
    if (!heatLayer) return;
    if (!isHeatmapVisible) {
      heatLayer.setPoints([]);
      setHoverDensityPerHa(null);
      return;
    }
    heatLayer.setPoints(heatPoints, {
      bandwidthMeters: heatmapBandwidth,
      maxOpacity: mapLayerMode === 'heatmap' ? 0.84 : 0.7,
      referencePeakPerHa: heatScaleStats.peakDensityPerHa,
      showContours: true,
    });
  }, [heatPoints, isHeatmapVisible, heatmapBandwidth, heatScaleStats.peakDensityPerHa, mapLayerMode]);

  // Live quantitative density readout when hovering the map in heatmap mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isHeatmapVisible || heatPoints.length === 0) {
      setHoverDensityPerHa(null);
      return;
    }
    const handleMouseMove = (e: L.LeafletMouseEvent) => {
      const density = evaluateKdeDensityPerHa(
        e.latlng.lat,
        e.latlng.lng,
        heatPoints,
        heatmapBandwidth,
      );
      setHoverDensityPerHa(density > 0.05 ? density : 0);
    };
    const handleMouseOut = () => setHoverDensityPerHa(null);

    map.on('mousemove', handleMouseMove);
    map.on('mouseout', handleMouseOut);
    return () => {
      map.off('mousemove', handleMouseMove);
      map.off('mouseout', handleMouseOut);
    };
  }, [isHeatmapVisible, heatPoints, heatmapBandwidth]);

  // Render clustered / individual markers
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

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setGpsStatus('このブラウザはGPS取得に対応していません。地図を操作してご確認ください。');
      return;
    }
    setGpsStatus('現在地を取得中...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        mapRef.current?.setView([latitude, longitude], 16, { animate: false });
        setGpsStatus(null);
      },
      () => {
        setGpsStatus('位置情報の取得が許可されていないか、取得できませんでした。');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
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
        `${quality === 'high' ? '高画質' : '標準画質'}マップ画像を書き出しました（${result.width}×${result.height}px · ${result.filename}）`,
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
    setExportFeedback(`GeoJSON（${fc.features.length}件）を書き出しました（${filename}）`);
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
      {/* Search */}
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

      {/* Micro-spot filter grouped by analytical spot category */}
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

      {/* Category multi-filter grouped by analytical litter group */}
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

      {/* Quantity / Cleanup Scale filter */}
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

      {/* Environment filter */}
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

      {/* Area & Date Range */}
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

      {/* Reporter & Photo toggle */}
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

  return (
    <div className="max-w-7xl mx-auto px-0 lg:px-8 lg:py-4">
      <div className="flex flex-col lg:flex-row bg-white lg:border lg:border-slate-200 lg:rounded-2xl overflow-hidden h-[calc(100dvh-112px)] lg:h-[calc(100vh-96px)] min-h-[520px]">
        {/* Desktop Primary Survey & Map Sidebar (mounted only at lg+ to avoid duplicate form IDs) */}
        {isDesktop && (
        <aside className="flex flex-col w-[364px] shrink-0 border-r border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h1 className="text-base font-bold text-slate-900 truncate">
                  {teamRoom
                    ? `チーム調査（${teamRoom.members.length}名）`
                    : 'フィールド調査'}
                </h1>
                <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                  {effectivePlan && distributionBias
                    ? `踏破 ${distributionBias.coveragePct}%（${distributionBias.visitedSegments}/${distributionBias.activeSegments}区間） · 記録 ${filteredReports.length}件`
                    : `表示中の記録 ${filteredReports.length}件 / 全${reports.length}件`}
                </p>
              </div>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilters(DEFAULT_FILTERS)}
                  className="text-xs font-semibold text-rose-600 hover:text-rose-800 whitespace-nowrap shrink-0"
                >
                  条件リセット
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                data-testid="desktop-tab-navigator"
                onClick={() => {
                  if (!effectivePlan) {
                    const c = mapRef.current?.getCenter();
                    if (c) {
                      setRadiusCenter({
                        lat: Number(c.lat.toFixed(6)),
                        lng: Number(c.lng.toFixed(6)),
                      });
                    }
                  }
                  setSidebarTab('navigator');
                }}
                className={`inline-flex items-center justify-center gap-1 py-2 text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  sidebarTab === 'navigator'
                    ? 'bg-white text-teal-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Route className="w-3.5 h-3.5 shrink-0 text-teal-700" />
                調査
              </button>
              <button
                type="button"
                data-testid="desktop-tab-history"
                onClick={() => setSidebarTab('history')}
                className={`inline-flex items-center justify-center gap-1 py-2 text-[11px] font-semibold rounded-lg transition-colors tabular-nums whitespace-nowrap ${
                  sidebarTab === 'history'
                    ? 'bg-white text-teal-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5 shrink-0" />
                履歴{savedSurveys.length > 0 ? `(${savedSurveys.length})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('filter')}
                className={`inline-flex items-center justify-center gap-1 py-2 text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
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
                onClick={() => setSidebarTab('list')}
                className={`inline-flex items-center justify-center gap-1 py-2 text-[11px] font-semibold rounded-lg transition-colors tabular-nums whitespace-nowrap ${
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
            {sidebarTab === 'navigator' ? (
              <div className="p-4">
                <SurveyRouteNavigator
                  plan={effectivePlan}
                  bias={distributionBias}
                  displayMode={navDisplayMode}
                  onChangeDisplayMode={setNavDisplayMode}
                  draftMode={draftBoundaryMode}
                  onChangeDraftMode={(mode) => {
                    setDraftBoundaryMode(mode);
                    setPlanError(null);
                  }}
                  radiusCenter={radiusCenter}
                  radiusMeters={radiusMeters}
                  onChangeRadiusMeters={setRadiusMeters}
                  polygonPoints={polygonPoints}
                  onUndoPolygonPoint={() => setPolygonPoints((p) => p.slice(0, -1))}
                  onClearPolygonPoints={() => setPolygonPoints([])}
                  onUseCurrentMapCenter={() => {
                    const c = mapRef.current?.getCenter();
                    if (c) {
                      setRadiusCenter({
                        lat: Number(c.lat.toFixed(6)),
                        lng: Number(c.lng.toFixed(6)),
                      });
                    }
                  }}
                  onGeneratePlan={handleGenerateSurveyPlan}
                  generating={generatingPlan}
                  planError={planError}
                  gpsTracking={gpsTracking}
                  gpsError={gpsNavError}
                  gpsPosition={gpsPosition}
                  walkedMeters={gpsTrail.walkedMeters}
                  elapsedMinutes={elapsedMinutes}
                  onToggleGpsTracking={() => setGpsTracking((v) => !v)}
                  onReorderFromCurrent={handleReorderFromCurrent}
                  onToggleSegmentVisited={handleToggleSegmentVisited}
                  onCompleteNextSegment={handleCompleteNextSegment}
                  onSkipSegment={handleSkipSegment}
                  onUnskipSegment={handleUnskipSegment}
                  onFocusSegment={handleFocusSegment}
                  onFocusPoint={handleFocusPoint}
                  onQuickLogAt={handleOpenQuickLog}
                  onFinishAndSummarize={() => void handleFinishAndSummarize()}
                  onResetPlan={handleResetSurveyPlan}
                  teamRoom={teamRoom}
                  teamMemberId={teamMemberId}
                  teamMemberStats={teamMemberStats}
                  preferredTeamName={preferredTeamName}
                  pendingInviteCode={pendingInviteCode}
                  teamBusy={teamBusy}
                  teamError={teamError}
                  onCreateTeamRoom={async (name) => {
                    if (!effectivePlan) return;
                    await onCreateTeamRoom(effectivePlan, name);
                  }}
                  onJoinTeamRoom={onJoinTeamRoom}
                  onLeaveTeamRoom={onLeaveTeamRoom}
                  onTeamAutoSplit={async () => {
                    await onTeamSegmentAction({ type: 'auto_split' });
                  }}
                  onTeamSetFreeClaim={async () => {
                    await onTeamSegmentAction({ type: 'set_free_claim' });
                  }}
                  onClaimSegment={handleClaimSegment}
                  onOpenTeamQr={() => setQrModalOpen(true)}
                />
              </div>
            ) : sidebarTab === 'history' ? (
              <div className="p-4">
                <SurveyHistoryPanel
                  records={savedSurveys}
                  onOpenReport={(rec) => setActiveReportModalRecord(rec)}
                  onResurveySameArea={handleResurveySameArea}
                  onDeleteRecord={(id) => void handleDeleteSavedSurvey(id)}
                  resurveyingId={resurveyingId}
                  isSignedIn={isSignedIn}
                  onSignIn={onSignIn}
                />
              </div>
            ) : sidebarTab === 'filter' ? (
              <div className="p-4">{filterPanelBody}</div>
            ) : filteredReports.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                条件に一致する投稿がありません。絞り込みを解除してお試しください。
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {filteredReports.map((r) => {
                  const cat = CATEGORY_META[r.category];
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedReportId(r.id);
                          mapRef.current?.setView([r.latitude, r.longitude], 17, { animate: false });
                          onSelectReport(r);
                        }}
                        className="w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5 truncate">
                            <span
                              className="w-3.5 h-3.5 rounded-xs inline-block shrink-0"
                              style={{ backgroundColor: cat.color }}
                            />
                            {cat.label}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                            {QUANTITY_META[r.quantityLevel].label}
                            {r.count !== null ? `・${r.count}個` : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 truncate">
                          {r.spotType ? `${MICRO_SPOT_META[r.spotType].label} · ` : ''}
                          {ENVIRONMENT_META[r.environment].label} · {r.observedAt.slice(0, 10)} ·{' '}
                          {r.comment || 'コメントなし'}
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
          {/* Streamlined Single-Row Map Controls Toolbar */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 bg-white border-b border-slate-200 z-20">
            <div className="flex items-center gap-1.5 min-w-0">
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
                  マーカー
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
                  <span className="hidden sm:inline">重ね合わせ</span>
                  <span className="sm:hidden">両方</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowAreas((v) => !v)}
                className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  showAreas
                    ? 'border-teal-700 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>調査エリア枠</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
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
                  <span className="hidden sm:inline">{exportingPng ? '書き出し中…' : '書き出し'}</span>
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
                      onClick={() => handleExportPng('high')}
                      className="w-full px-3.5 py-2.5 min-h-[48px] flex items-start gap-2.5 text-left hover:bg-teal-50/70 transition-colors"
                    >
                      <ImageDown className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900">
                          高画質マップ画像（PNG・印刷/資料用）
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          高精細タイル＋凡例・縮尺付き（約2400px〜）
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleExportPng('standard')}
                      className="w-full px-3.5 py-2.5 min-h-[44px] flex items-start gap-2.5 text-left hover:bg-slate-50 transition-colors"
                    >
                      <ImageDown className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-slate-800">
                          標準画質マップ画像（PNG・軽量）
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          素早く保存・チャット共有向け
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
                <span className="hidden sm:inline">現在地へ</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const c = mapRef.current?.getCenter();
                  onNavigateRegisterAt(c?.lat ?? 35.6138, c?.lng ?? 139.6285);
                }}
                className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
              >
                この付近を登録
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
              className="px-4 py-2 text-xs bg-slate-900 text-white border-b border-slate-800 flex items-center justify-between gap-2 tabular-nums"
            >
              <span>{exportProgress}</span>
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

          {/* Calibrated KDE Heatmap Controls & Quantitative Density Scale Bar */}
          {isHeatmapVisible && (
            <div className="px-3 sm:px-4 py-2 text-xs bg-slate-50 text-slate-700 border-b border-slate-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Weighting Metric */}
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

                  {/* Geographic Metric Bandwidth */}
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
                        title={opt.label}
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

                  {/* Fixed-point repeat survey de-biasing */}
                  <button
                    type="button"
                    onClick={() => setLatestOnlyPerSpot((v) => !v)}
                    aria-pressed={latestOnlyPerSpot}
                    title="半径25m以内の定点重複調査を最新1件に補正し、現況の正確な密度を表示します"
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                      latestOnlyPerSpot
                        ? 'bg-teal-50 border-teal-700 text-teal-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    定点重複補正：{latestOnlyPerSpot ? `ON（${heatPoints.length}地点）` : 'OFF'}
                  </button>
                </div>

                {/* Live Cursor Density Inspector */}
                {hoverDensityPerHa !== null && filteredReports.length > 0 && (
                  <div
                    data-testid="heatmap-cursor-density"
                    className="text-[11px] font-semibold text-teal-900 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg tabular-nums whitespace-nowrap"
                  >
                    カーソル地点: {formatDensityValue(hoverDensityPerHa)} {heatScaleStats.unitLabel}
                  </div>
                )}
              </div>

              {/* Calibrated Quantitative Density Legend */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                <div className="flex items-center gap-2 tabular-nums">
                  <span className="font-semibold text-slate-700">実空間KDE密度:</span>
                  <span>0</span>
                  <span
                    aria-hidden="true"
                    className="w-28 sm:w-40 h-2.5 rounded-full border border-slate-200 shrink-0"
                    style={{ background: HEATMAP_LEGEND_CSS_GRADIENT }}
                  />
                  {heatScaleStats.peakDensityPerHa > 0 ? (
                    <span className="font-semibold text-slate-900 whitespace-nowrap">
                      最大 {formatDensityValue(heatScaleStats.peakDensityPerHa)}{' '}
                      {heatScaleStats.unitLabel}
                    </span>
                  ) : (
                    <span>高密度</span>
                  )}
                </div>

                <span className="text-[11px] text-slate-500">
                  {filteredReports.length === 0
                    ? '調査データが登録されると実距離ベースの密度ヒートマップが表示されます。'
                    : `実距離${heatmapBandwidth}mカーネル・全域基準で正規化（移動や拡大で色基準は変動しません）`}
                </span>
              </div>
            </div>
          )}

          <div className="relative flex-1 flex flex-col min-h-0">
            <div
              ref={mapContainerRef}
              data-testid="litter-map-canvas"
              className="flex-1 w-full min-h-0"
            />

            {/* Instant Undo Bar after in-map quick logging */}
            {lastQuickSaved && !isAnyOverlayOpen && (
              <div
                role="status"
                data-testid="quick-log-undo-banner"
                className="absolute top-3 left-3 right-3 sm:left-auto sm:right-3 sm:max-w-sm z-[410] bg-slate-900 text-white rounded-xl px-3.5 py-2.5 shadow-lg flex items-center justify-between gap-2.5 text-xs"
              >
                <span className="font-medium truncate">{lastQuickSaved.label}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-testid="quick-log-undo-btn"
                    onClick={() => {
                      const id = lastQuickSaved.reportId;
                      setLastQuickSaved(null);
                      void onUndoQuickReport(id);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-amber-300 hover:text-amber-200 whitespace-nowrap"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastQuickSaved(null)}
                    aria-label="閉じる"
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Mobile Thumb-Zone Quick-Start Survey Dock when no route is active yet */}
            {!isDesktop && !effectivePlan && !draftPin && !isAnyOverlayOpen && (
              <div
                data-testid="mobile-survey-quick-start"
                className="lg:hidden absolute bottom-3 left-3 right-3 z-[400] bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl p-3 shadow-lg flex items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    道なり調査をはじめる
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    1人でも複数人でも抜け漏れゼロ
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-testid="mobile-quick-create-survey-btn"
                    onClick={() => handleOpenNavigator('create')}
                    className="inline-flex items-center gap-1 px-3 py-2 min-h-[44px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap"
                  >
                    <Route className="w-3.5 h-3.5 shrink-0" />
                    範囲指定
                  </button>
                  <button
                    type="button"
                    data-testid="mobile-quick-join-team-btn"
                    onClick={() => handleOpenNavigator('join')}
                    className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[44px] text-xs font-semibold text-teal-900 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-xl whitespace-nowrap"
                  >
                    <Users className="w-3.5 h-3.5 shrink-0" />
                    参加
                  </button>
                </div>
              </div>
            )}

            {/* Compact On-Map Road Guidance Thumb-Zone Dock while walking a survey route */}
            {effectivePlan && distributionBias && !draftPin && !isAnyOverlayOpen && (
              <div
                data-testid="map-route-guidance-banner"
                className="absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-xl z-[400] bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl p-3 shadow-lg space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2">
                    <Navigation className="w-4 h-4 text-teal-700 shrink-0" />
                    <div className="min-w-0">
                      {memberNextSegment ? (
                        <>
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {teamRoom ? '担当次：' : '次：'}#{memberNextSegment.orderIndex}{' '}
                            {memberNextSegment.name}
                          </div>
                          <div className="text-[11px] text-slate-600 tabular-nums truncate">
                            {memberNextSegment.bearingLabel}方向へ約
                            {memberNextSegment.lengthMeters}m · 踏破
                            {distributionBias.coveragePct}%
                            {teamRoom ? ` · ${teamRoom.members.length}名で同期中` : ''}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-xs font-bold text-emerald-800 truncate">
                            対象{distributionBias.activeSegments}区間を踏破完了（100%）
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">
                            探究レポートを作成して保存・比較できます
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileSheetView('navigator');
                      setSidebarTab('navigator');
                      setMobileNavOpen(true);
                    }}
                    className="lg:hidden px-2.5 py-1.5 min-h-[38px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
                  >
                    詳細
                  </button>
                </div>

                {memberNextSegment ? (
                  <>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="dock-quick-log-btn"
                        onClick={() => {
                          const pt = gpsPosition ?? memberNextSegment.midpoint;
                          handleOpenQuickLog(pt.lat, pt.lng, memberNextSegment);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap"
                      >
                        <PlusCircle className="w-4 h-4 shrink-0" />
                        ゴミを記録
                      </button>
                      <button
                        type="button"
                        data-testid="dock-mark-clean-btn"
                        onClick={() => handleCompleteNextSegment()}
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[44px] text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-xl whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                        ゴミ0完了
                      </button>
                      <button
                        type="button"
                        data-testid="dock-skip-segment-btn"
                        onClick={() => setMobileSkipPickerOpen((v) => !v)}
                        aria-expanded={mobileSkipPickerOpen}
                        className={`inline-flex items-center justify-center gap-1 px-2.5 py-2 min-h-[44px] text-xs font-semibold rounded-xl border whitespace-nowrap shrink-0 ${
                          mobileSkipPickerOpen
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5 shrink-0" />
                        通行不可
                      </button>
                    </div>

                    {mobileSkipPickerOpen && (
                      <div className="p-2 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-700">
                          通行不可の理由（分母から除外されます）
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          {SKIP_REASON_ENTRIES.map(([reason, label]) => (
                            <button
                              key={reason}
                              type="button"
                              onClick={() => handleSkipSegment(memberNextSegment.id, reason)}
                              className="px-2 py-2 min-h-[38px] text-[11px] font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-400 rounded-lg"
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="dock-finish-report-btn"
                      onClick={() => void handleFinishAndSummarize()}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl whitespace-nowrap"
                    >
                      <FileText className="w-4 h-4 shrink-0" />
                      探究レポートを作成・保存
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNavDisplayMode('bias');
                        setSidebarTab('navigator');
                        if (window.innerWidth < 1024) {
                          setMobileNavOpen(true);
                        }
                      }}
                      className="px-3 py-2 min-h-[44px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl whitespace-nowrap shrink-0"
                    >
                      偏りを見る
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Floating prompt when user taps an empty spot on the map */}
            {draftPin && !isAnyOverlayOpen && (
              <div className="absolute bottom-3 left-3 right-3 sm:right-auto z-[400] bg-white/95 backdrop-blur-md border border-slate-200 rounded-xl px-3.5 py-2.5 shadow-lg flex flex-wrap items-center gap-2.5">
                <div className="text-xs text-slate-700 tabular-nums">
                  <span className="font-bold text-slate-900 block">選択した地点に新規記録</span>
                  {draftPin.lat.toFixed(5)}, {draftPin.lng.toFixed(5)}
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenQuickLog(draftPin.lat, draftPin.lng)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  ここで即記録
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateRegisterAt(draftPin.lat, draftPin.lng)}
                  className="px-2.5 py-2 min-h-[40px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                >
                  詳細画面へ
                </button>
                <button
                  type="button"
                  onClick={() => setDraftPin(null)}
                  aria-label="選択解除"
                  className="p-2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Compact Single-Row Scrollable Legend Bar on Mobile, Wrapping on Desktop */}
          <div className="px-3 sm:px-4 py-1.5 bg-white border-t border-slate-200 flex items-center gap-x-3.5 gap-y-1 text-[11px] text-slate-600 overflow-x-auto flex-nowrap sm:flex-wrap">
            <span className="font-semibold text-slate-800 whitespace-nowrap shrink-0">凡例:</span>
            {CATEGORY_LIST.filter((c) => c.id !== 'unknown').map((c) => (
              <span key={c.id} className="inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                <span
                  className="w-4 h-4 rounded-full text-[9px] font-bold text-white inline-flex items-center justify-center"
                  style={{ backgroundColor: c.color }}
                >
                  {c.symbol}
                </span>
                {c.shortLabel}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Mobile Filter Drawer */}
      {!isDesktop && mobileFilterOpen && (
        <div
          className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-end lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="マップの絞り込み条件"
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            className="w-full max-h-[85vh] bg-white rounded-t-3xl overflow-y-auto px-5 pb-6 pt-3 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto" aria-hidden="true" />
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">絞り込み・検索</h2>
                <p className="text-xs text-slate-500 tabular-nums">
                  該当 {filteredReports.length}件 / 全{reports.length}件
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                aria-label="絞り込みを閉じる"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {filterPanelBody}
            <button
              type="button"
              onClick={() => setMobileFilterOpen(false)}
              className="w-full py-3 min-h-[48px] text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
            >
              この条件で地図を表示（{filteredReports.length}件）
            </button>
          </div>
        </div>
      )}

      {/* Mobile Survey Route Navigator & History Sheet */}
      {!isDesktop && mobileNavOpen && (
        <div
          className="fixed inset-0 z-[1100] bg-slate-900/45 backdrop-blur-xs flex items-end lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="調査範囲・道なりルートナビ"
          onClick={() => setMobileNavOpen(false)}
        >
          <div
            className="w-full max-h-[84vh] bg-white rounded-t-3xl overflow-y-auto px-5 pb-6 pt-3 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto" aria-hidden="true" />
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => setMobileSheetView('navigator')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors ${
                  mobileSheetView === 'navigator'
                    ? 'bg-white text-teal-800 shadow-2xs'
                    : 'text-slate-600'
                }`}
              >
                <Route className="w-3.5 h-3.5" />
                調査ナビ
              </button>
              <button
                type="button"
                onClick={() => setMobileSheetView('history')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 min-h-[38px] text-xs font-semibold rounded-lg transition-colors tabular-nums ${
                  mobileSheetView === 'history'
                    ? 'bg-white text-teal-800 shadow-2xs'
                    : 'text-slate-600'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                履歴({savedSurveys.length})
              </button>
            </div>

            {mobileSheetView === 'navigator' ? (
              <SurveyRouteNavigator
                plan={effectivePlan}
                bias={distributionBias}
                displayMode={navDisplayMode}
                onChangeDisplayMode={setNavDisplayMode}
                draftMode={draftBoundaryMode}
                onChangeDraftMode={(mode) => {
                  setDraftBoundaryMode(mode);
                  setPlanError(null);
                }}
                radiusCenter={radiusCenter}
                radiusMeters={radiusMeters}
                onChangeRadiusMeters={setRadiusMeters}
                polygonPoints={polygonPoints}
                onUndoPolygonPoint={() => setPolygonPoints((p) => p.slice(0, -1))}
                onClearPolygonPoints={() => setPolygonPoints([])}
                onUseCurrentMapCenter={() => {
                  const c = mapRef.current?.getCenter();
                  if (c) {
                    setRadiusCenter({
                      lat: Number(c.lat.toFixed(6)),
                      lng: Number(c.lng.toFixed(6)),
                    });
                  }
                }}
                onGeneratePlan={async (boundary, name) => {
                  await handleGenerateSurveyPlan(boundary, name);
                  setMobileNavOpen(false);
                }}
                generating={generatingPlan}
                planError={planError}
                gpsTracking={gpsTracking}
                gpsError={gpsNavError}
                gpsPosition={gpsPosition}
                walkedMeters={gpsTrail.walkedMeters}
                elapsedMinutes={elapsedMinutes}
                onToggleGpsTracking={() => setGpsTracking((v) => !v)}
                onReorderFromCurrent={handleReorderFromCurrent}
                onToggleSegmentVisited={handleToggleSegmentVisited}
                onCompleteNextSegment={handleCompleteNextSegment}
                onSkipSegment={handleSkipSegment}
                onUnskipSegment={handleUnskipSegment}
                onFocusSegment={handleFocusSegment}
                onFocusPoint={handleFocusPoint}
                onQuickLogAt={(lat, lng, seg) => {
                  setMobileNavOpen(false);
                  handleOpenQuickLog(lat, lng, seg);
                }}
                onFinishAndSummarize={() => void handleFinishAndSummarize()}
                onResetPlan={handleResetSurveyPlan}
                onClosePanel={() => setMobileNavOpen(false)}
                teamRoom={teamRoom}
                teamMemberId={teamMemberId}
                teamMemberStats={teamMemberStats}
                preferredTeamName={preferredTeamName}
                pendingInviteCode={pendingInviteCode}
                teamBusy={teamBusy}
                teamError={teamError}
                initialSetupTab={mobileNavSetupTab}
                onCreateTeamRoom={async (name) => {
                  if (!effectivePlan) return;
                  await onCreateTeamRoom(effectivePlan, name);
                }}
                onJoinTeamRoom={async (code, name) => {
                  await onJoinTeamRoom(code, name);
                  setMobileNavOpen(false);
                }}
                onLeaveTeamRoom={onLeaveTeamRoom}
                onTeamAutoSplit={async () => {
                  await onTeamSegmentAction({ type: 'auto_split' });
                }}
                onTeamSetFreeClaim={async () => {
                  await onTeamSegmentAction({ type: 'set_free_claim' });
                }}
                onClaimSegment={handleClaimSegment}
                onOpenTeamQr={() => {
                  setMobileNavOpen(false);
                  setQrModalOpen(true);
                }}
              />
            ) : (
              <SurveyHistoryPanel
                records={savedSurveys}
                onOpenReport={(rec) => {
                  setMobileNavOpen(false);
                  setActiveReportModalRecord(rec);
                }}
                onResurveySameArea={handleResurveySameArea}
                onDeleteRecord={(id) => void handleDeleteSavedSurvey(id)}
                resurveyingId={resurveyingId}
                isSignedIn={isSignedIn}
                onSignIn={onSignIn}
              />
            )}
          </div>
        </div>
      )}

      {/* In-Map One-Handed Quick-Log Sheet */}
      {quickLogState?.open && (
        <SurveyQuickLogSheet
          open={quickLogState.open}
          location={quickLogState.location}
          linkedSegment={quickLogState.segment}
          onClose={() => setQuickLogState(null)}
          onSubmit={handleSubmitQuickLog}
          onOpenFullRegister={() => {
            const loc = quickLogState.location;
            setQuickLogState(null);
            onNavigateRegisterAt(loc.lat, loc.lng);
          }}
        />
      )}

      {/* Offline SVG QR Invite Modal for Team Survey */}
      {qrModalOpen && teamRoom && (
        <TeamQrInviteModal
          room={teamRoom}
          onClose={() => setQrModalOpen(false)}
        />
      )}

      {/* Post-Survey Inquiry Summary & Printable Proposal Report Modal */}
      {activeReportModalRecord && (
        <SurveyInquiryReportModal
          record={activeReportModalRecord}
          comparison={activeReportComparison}
          onSaveEdits={(updated) => void handleUpdateSavedSurvey(updated)}
          onClose={() => setActiveReportModalRecord(null)}
        />
      )}
    </div>
  );
}
