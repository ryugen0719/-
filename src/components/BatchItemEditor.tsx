import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Camera,
  CameraOff,
  Check,
  ChevronUp,
  Loader2,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  X,
} from 'lucide-react';
import {
  CATEGORY_GROUP_LIST,
  CATEGORY_LIST,
  CATEGORY_META,
  CONDITION_LABELS,
  ENVIRONMENT_LIST,
  MICRO_SPOT_LIST,
  MICRO_SPOT_META,
  QUANTITY_LIST,
  SHOT_SCALE_LIST,
  SPOT_GROUP_LIST,
  type EnvironmentType,
  type LitterCategory,
  type LitterCondition,
  type MicroSpotType,
  type QuantityLevel,
  type ShotScale,
  type SurveyArea,
} from '../types/litter';
import type {
  BatchEditableField,
  BatchPhotoDraft,
  BatchPhotoItem,
} from '../utils/batchPhotoQueue';
import { findNearestSurveyArea } from '../utils/litterAnalytics';
import {
  acquirePreciseGpsPosition,
  formatLocationAccuracyLabel,
} from '../utils/preciseLocation';
import { CategoryIcon, MicroSpotIcon } from './CategoryIcon';

const SPOT_GROUPS_WITH_ITEMS = SPOT_GROUP_LIST.map((group) => ({
  group,
  items: MICRO_SPOT_LIST.filter((s) => s.group === group.id),
}));

const CATEGORY_GROUPS_WITH_ITEMS = CATEGORY_GROUP_LIST.map((group) => ({
  group,
  items: CATEGORY_LIST.filter((c) => c.group === group.id),
}));

interface BatchItemEditorProps {
  item: BatchPhotoItem;
  areas: SurveyArea[];
  presentation?: 'inline' | 'sheet';
  onPatchDraft: (patch: Partial<BatchPhotoDraft>, overriddenField?: BatchEditableField) => void;
  onToggleIncludePhoto: () => void;
  onClose: () => void;
}

export function BatchItemEditor({
  item,
  areas,
  presentation = 'inline',
  onPatchDraft,
  onToggleIncludePhoto,
  onClose,
}: BatchItemEditorProps) {
  const { draft } = item;
  const [showMiniMap, setShowMiniMap] = useState(draft.locationSource === 'default');
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsStatusNote, setGpsStatusNote] = useState<string | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const gpsAbortRef = useRef<AbortController | null>(null);
  const onPatchRef = useRef(onPatchDraft);
  const areasRef = useRef(areas);

  useEffect(() => {
    onPatchRef.current = onPatchDraft;
    areasRef.current = areas;
  }, [onPatchDraft, areas]);

  useEffect(() => {
    return () => {
      gpsAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!showMiniMap || !mapContainerRef.current || mapRef.current) return;
    const container = mapContainerRef.current;

    const map = L.map(container, {
      center: [draft.latitude, draft.longitude],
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
      html: `<div style="width:26px;height:26px;border-radius:9999px;background:#0F766E;border:3px solid #fff;box-shadow:0 3px 8px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;">●</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });

    const marker = L.marker([draft.latitude, draft.longitude], {
      draggable: true,
      icon: pinIcon,
    }).addTo(map);

    const applyPosition = (lat: number, lng: number) => {
      gpsAbortRef.current?.abort();
      setLocatingGps(false);
      setGpsStatusNote(null);
      const roundedLat = Number(lat.toFixed(6));
      const roundedLng = Number(lng.toFixed(6));
      const nearest = findNearestSurveyArea(roundedLat, roundedLng, areasRef.current);
      onPatchRef.current({
        latitude: roundedLat,
        longitude: roundedLng,
        locationSource: 'manual',
        locationAccuracyMeters: null,
        ...(nearest ? { areaId: nearest.id } : {}),
      });
    };

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      applyPosition(pos.lat, pos.lng);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      marker.setLatLng([e.latlng.lat, e.latlng.lng]);
      applyPosition(e.latlng.lat, e.latlng.lng);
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
  }, [showMiniMap]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    marker.setLatLng([draft.latitude, draft.longitude]);
    if (draft.locationSource !== 'manual') {
      map.panTo([draft.latitude, draft.longitude], { animate: false });
    }
    if (accuracyCircleRef.current) {
      accuracyCircleRef.current.remove();
      accuracyCircleRef.current = null;
    }
    const acc = draft.locationAccuracyMeters;
    if (
      draft.locationSource !== 'manual' &&
      typeof acc === 'number' &&
      Number.isFinite(acc) &&
      acc > 0
    ) {
      accuracyCircleRef.current = L.circle([draft.latitude, draft.longitude], {
        radius: Math.min(acc, 500),
        color: acc <= 15 ? '#0F766E' : acc <= 40 ? '#0284C7' : '#D97706',
        fillColor: acc <= 15 ? '#14B8A6' : acc <= 40 ? '#38BDF8' : '#F59E0B',
        fillOpacity: 0.14,
        weight: 1.5,
        dashArray: '4 4',
        interactive: false,
      }).addTo(map);
    }
  }, [draft.latitude, draft.longitude, draft.locationAccuracyMeters, draft.locationSource, showMiniMap]);

  const handleAcquireGpsForItem = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatusNote('この端末ではGPS取得に対応していません。地図をタップしてください。');
      setShowMiniMap(true);
      return;
    }
    gpsAbortRef.current?.abort();
    const ctrl = new AbortController();
    gpsAbortRef.current = ctrl;
    setLocatingGps(true);
    setGpsStatusNote('現在地を高精度測位中…');
    void acquirePreciseGpsPosition({
      targetAccuracyMeters: 12,
      maxWaitMs: 6500,
      signal: ctrl.signal,
      onProgress: (progress) => {
        if (ctrl.signal.aborted) return;
        const nearest = findNearestSurveyArea(progress.lat, progress.lng, areasRef.current);
        onPatchRef.current({
          latitude: progress.lat,
          longitude: progress.lng,
          locationSource: 'gps',
          locationAccuracyMeters: progress.accuracyMeters,
          ...(nearest ? { areaId: nearest.id } : {}),
        });
        setGpsStatusNote(`現在地を測位中（±${progress.accuracyMeters}m）…`);
      },
    })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        const nearest = findNearestSurveyArea(res.lat, res.lng, areasRef.current);
        onPatchRef.current({
          latitude: res.lat,
          longitude: res.lng,
          locationSource: 'gps',
          locationAccuracyMeters: res.accuracyMeters,
          ...(nearest ? { areaId: nearest.id } : {}),
        });
        setGpsStatusNote(null);
        setLocatingGps(false);
        setShowMiniMap(true);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setLocatingGps(false);
        setGpsStatusNote(
          err instanceof Error
            ? `${err.message}。地図でピンを合わせてください。`
            : '現在地を取得できませんでした。地図でピンを合わせてください。',
        );
        setShowMiniMap(true);
      });
  };

  const handleStepCount = (delta: number) => {
    const next = Math.max(0, (draft.count ?? 0) + delta);
    onPatchDraft({ count: next === 0 ? null : next }, 'quantityLevel');
  };

  const editorBody = (
    <div className="space-y-4">
      {/* 1. Spot Type (4 groups) */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-600">落ちていた場所</div>
        <div className="space-y-2.5">
          {SPOT_GROUPS_WITH_ITEMS.map(({ group, items }) => (
            <div key={group.id} className="space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: group.color }}
                  aria-hidden="true"
                />
                <span>{group.label}</span>
              </div>
              <div
                className={`grid gap-1.5 ${
                  items.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
                }`}
              >
                {items.map((spot) => {
                  const selected = draft.spotType === spot.id;
                  return (
                    <button
                      key={spot.id}
                      type="button"
                      onClick={() =>
                        onPatchDraft({ spotType: spot.id as MicroSpotType }, 'spotType')
                      }
                      aria-pressed={selected}
                      className={`flex items-center justify-center gap-1.5 px-2 min-h-[44px] rounded-xl border text-xs font-semibold active:scale-[0.97] transition-all whitespace-nowrap ${
                        selected
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <MicroSpotIcon
                        spotType={spot.id}
                        className={`w-3.5 h-3.5 shrink-0 ${
                          selected ? 'text-white' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{spot.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2. Litter Category (4 groups) */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-600">ゴミの種類</div>
        <div className="space-y-2.5">
          {CATEGORY_GROUPS_WITH_ITEMS.map(({ group, items }) => (
            <div key={group.id} className="space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: group.color }}
                  aria-hidden="true"
                />
                <span>{group.label}</span>
              </div>
              <div
                className={`grid gap-1.5 ${
                  items.length === 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'
                }`}
              >
                {items.map((cat) => {
                  const selected = draft.category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        onPatchDraft({ category: cat.id as LitterCategory }, 'category')
                      }
                      aria-pressed={selected}
                      className={`flex items-center gap-2 px-2.5 min-h-[46px] rounded-xl border text-left active:scale-[0.98] transition-all ${
                        selected
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className="w-6 h-6 rounded-md flex items-center justify-center shrink-0"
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
      </div>

      {/* 3. Cleanup Scale (Bag-size) & Optional Exact Count + Shot Scale */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-bold text-slate-600">回収規模（ゴミ袋換算）</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleStepCount(-1)}
              disabled={!draft.count || draft.count <= 0}
              aria-label="実測個数を1減らす"
              className="w-11 h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-95 disabled:opacity-40 flex items-center justify-center text-slate-800"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="min-w-[56px] text-center text-xs font-bold tabular-nums text-slate-900">
              {draft.count !== null ? `${draft.count}個` : '規模判定'}
            </span>
            <button
              type="button"
              onClick={() => handleStepCount(1)}
              aria-label="実測個数を1増やす"
              className="w-11 h-11 rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100 active:scale-95 flex items-center justify-center text-teal-800"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {QUANTITY_LIST.map((qty) => {
            const selected = draft.quantityLevel === qty.id;
            return (
              <button
                key={qty.id}
                type="button"
                onClick={() =>
                  onPatchDraft(
                    {
                      quantityLevel: qty.id as QuantityLevel,
                      count: null,
                      countType: 'visual',
                    },
                    'quantityLevel',
                  )
                }
                aria-pressed={selected}
                className={`py-2 px-2 min-h-[48px] rounded-xl border text-center active:scale-[0.98] transition-all ${
                  selected
                    ? 'bg-teal-700 border-teal-700 text-white'
                    : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-bold">{qty.label}</div>
                <div
                  className={`text-[10px] ${
                    selected ? 'text-teal-100' : 'text-slate-500'
                  }`}
                >
                  {qty.rangeLabel}
                </div>
              </button>
            );
          })}
        </div>

        {/* Shot Distance / Framing Scale */}
        <div className="pt-1 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">撮影距離（AI自動判定）</div>
          <div className="grid grid-cols-3 gap-1.5">
            {SHOT_SCALE_LIST.map((scale) => {
              const selected = (draft.shotScale ?? 'medium') === scale.id;
              return (
                <button
                  key={scale.id}
                  type="button"
                  onClick={() => onPatchDraft({ shotScale: scale.id as ShotScale })}
                  aria-pressed={selected}
                  className={`px-2 py-2 min-h-[44px] rounded-xl border text-xs font-semibold active:scale-[0.98] transition-all whitespace-nowrap ${
                    selected
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {scale.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. Environment */}
      <div className="space-y-1.5">
        <div className="text-xs font-bold text-slate-600">まわりの環境</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {ENVIRONMENT_LIST.map((env) => {
            const selected = draft.environment === env.id;
            return (
              <button
                key={env.id}
                type="button"
                onClick={() =>
                  onPatchDraft({ environment: env.id as EnvironmentType }, 'environment')
                }
                aria-pressed={selected}
                className={`px-2.5 min-h-[44px] rounded-xl border text-xs font-semibold text-center active:scale-[0.98] transition-all ${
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
      </div>

      {/* 5. Condition, Area, Memo & Per-Photo Location */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="block text-xs font-medium text-slate-600">ゴミの状態</span>
          <select
            value={draft.condition}
            onChange={(e) =>
              onPatchDraft({ condition: e.target.value as LitterCondition }, 'condition')
            }
            className="w-full px-3 min-h-[44px] text-base sm:text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
          >
            {Object.entries(CONDITION_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1">
          <span className="block text-xs font-medium text-slate-600">調査エリア</span>
          <select
            value={draft.areaId}
            onChange={(e) => onPatchDraft({ areaId: e.target.value })}
            className="w-full px-3 min-h-[44px] text-base sm:text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
          >
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block space-y-1">
        <span className="block text-xs font-medium text-slate-600">現地メモ（任意）</span>
        <input
          type="text"
          value={draft.comment}
          onChange={(e) => onPatchDraft({ comment: e.target.value })}
          maxLength={500}
          placeholder="状況や気づいたことをメモ"
          className="w-full px-3 min-h-[44px] text-base sm:text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700"
        />
      </label>

      {/* Site flags + photo save toggle + map pin adjuster */}
      <div className="space-y-2.5 pt-1">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-4 text-xs text-slate-700">
          <label className="inline-flex items-center gap-2 px-3 min-h-[44px] sm:px-0 rounded-xl border border-slate-200 sm:border-0 bg-slate-50/70 sm:bg-transparent cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(draft.nearDrain)}
              onChange={(e) => onPatchDraft({ nearDrain: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-teal-700"
            />
            <span>水辺・排水溝</span>
          </label>
          <label className="inline-flex items-center gap-2 px-3 min-h-[44px] sm:px-0 rounded-xl border border-slate-200 sm:border-0 bg-slate-50/70 sm:bg-transparent cursor-pointer">
            <input
              type="checkbox"
              checked={draft.hasTrashBin === false}
              onChange={(e) => onPatchDraft({ hasTrashBin: e.target.checked ? false : undefined })}
              className="w-4 h-4 rounded border-slate-300 text-teal-700"
            />
            <span>ゴミ箱なし</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {item.photoBlob && (
            <button
              type="button"
              onClick={onToggleIncludePhoto}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap"
            >
              {item.includePhoto ? (
                <>
                  <CameraOff className="w-3.5 h-3.5" aria-hidden="true" />
                  写真を外して保存
                </>
              ) : (
                <>
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  写真を付けて保存
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleAcquireGpsForItem}
            disabled={locatingGps}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1 px-3 min-h-[44px] text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap"
          >
            {locatingGps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {locatingGps ? '測位中…' : '現在地を取得'}
          </button>
          <button
            type="button"
            onClick={() => setShowMiniMap((v) => !v)}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1 px-3 min-h-[44px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap"
          >
            <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
            {showMiniMap ? '地図を閉じる' : '地図で微調整'}
          </button>
        </div>
      </div>

      {showMiniMap && (
        <div className="space-y-1.5">
          <div
            ref={mapContainerRef}
            className="w-full h-52 rounded-xl overflow-hidden border border-slate-200 z-0"
          />
          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
            <span className={draft.locationSource === 'default' ? 'text-amber-800 font-medium' : ''}>
              {gpsStatusNote ??
                formatLocationAccuracyLabel(draft.locationAccuracyMeters, draft.locationSource)}
            </span>
            <span className="tabular-nums font-mono text-slate-500">
              {draft.latitude.toFixed(5)}, {draft.longitude.toFixed(5)}
            </span>
          </div>
          <p className="text-[11px] text-slate-500">
            地図をタップまたはピンをドラッグしてゴミの正確な位置へ合わせられます。
          </p>
        </div>
      )}
    </div>
  );

  if (presentation === 'sheet') {
    const thumb = item.thumbnailUrl ?? item.photoPreviewUrl;
    const catLabel = draft.category ? CATEGORY_META[draft.category]?.label : '種類未設定';
    const spotLabel = draft.spotType ? MICRO_SPOT_META[draft.spotType]?.shortLabel : '場所未設定';

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="写真の記録内容を編集"
        onClick={onClose}
        className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-h-[90dvh] bg-white rounded-t-3xl flex flex-col overflow-hidden shadow-2xl"
        >
          <div className="pt-2.5 pb-1 shrink-0">
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto" aria-hidden="true" />
          </div>
          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              {thumb && (
                <img
                  src={thumb}
                  alt="編集中の写真"
                  className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                />
              )}
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">記録内容を編集</h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {catLabel} · {spotLabel}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="編集を閉じる"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4">
            {editorBody}
          </div>

          <div className="px-4 pt-3 pb-sheet-safe border-t border-slate-200 bg-white shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[48px] text-sm font-bold text-white bg-teal-700 hover:bg-teal-800 active:scale-[0.98] rounded-xl transition-all"
            >
              編集を完了する
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-3 pt-4 border-t border-slate-100 space-y-4">
      {editorBody}

      {/* Collapse Button (Desktop Inline) */}
      <div className="pt-2 border-t border-slate-100 flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 px-4 min-h-[44px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap"
        >
          <ChevronUp className="w-4 h-4" aria-hidden="true" />
          編集を閉じる
        </button>
      </div>
    </div>
  );
}
