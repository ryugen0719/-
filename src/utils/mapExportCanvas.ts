import type L from 'leaflet';
import { CATEGORY_LIST, CATEGORY_META, type SurveyArea } from '../types/litter';
import type { MarkerCluster } from './litterAnalytics';
import {
  computeGlobalPeakDensityPerHa,
  DEFAULT_HEATMAP_BANDWIDTH,
  formatDensityValue,
  getHeatmapMetricMeta,
  metersPerPixelAtLat,
  rasterizeKdeField,
  type HeatmapMetric,
  type HeatPoint,
  type ProjectedHeatPoint,
} from './heatmapMath';
import {
  buildExportFilename,
  computeHighResExportPlan,
  computeScaleBarSpec,
  computeTileGridForViewport,
  DEFAULT_MAP_EXPORT_TITLE,
  formatExportSubtitle,
  latToWorldY,
  lngToWorldX,
  resolveExportTitle,
  type MapExportLayerMode,
  type MapExportQuality,
  type TileDrawRect,
} from './mapExportData';

import type { WalkedTrack } from './walkedTracks';
import { classifyTrackFreshness, getFreshnessLineStyle } from './surveyOverlap';

export {
  buildExportFilename,
  buildMapGeoJson,
  computeHighResExportPlan,
  computeScaleBarSpec,
  DEFAULT_MAP_EXPORT_TITLE,
  formatExportSubtitle,
  resolveExportTitle,
  type MapExportQuality,
} from './mapExportData';

export interface ExportMapPngParams {
  map: L.Map;
  clusters: MarkerCluster[];
  areas: SurveyArea[];
  showAreas: boolean;
  walkedTracks?: WalkedTrack[];
  currentUserId?: string;
  layerMode: MapExportLayerMode;
  heatmapMetric: HeatmapMetric;
  bandwidthMeters?: number;
  latestOnlyPerSpot?: boolean;
  referencePeakPerHa?: number;
  heatPoints: HeatPoint[];
  heatCanvas: HTMLCanvasElement | null;
  shownCount: number;
  totalCount: number;
  activeFilterCount: number;
  title?: string;
  quality?: MapExportQuality;
  onProgress?: (message: string) => void;
}

export interface ExportedPngResult {
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  tilesComposited: number;
  quality: MapExportQuality;
}

/**
 * Triggers a client-side file download cleanly without window.open.
 */
export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawFallbackGrid(
  ctx: CanvasRenderingContext2D,
  offsetY: number,
  width: number,
  height: number,
): void {
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, offsetY, width, height);

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  const step = 48;
  for (let x = 0; x <= width; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, offsetY);
    ctx.lineTo(x, offsetY + height);
    ctx.stroke();
  }
  for (let y = offsetY; y <= offsetY + height; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
}

function formatExportTimestamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(
    now.getHours(),
  )}:${pad(now.getMinutes())}`;
}

function isCanvasSafeImage(img: HTMLImageElement): boolean {
  if (!img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return false;
  try {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const pctx = probe.getContext('2d');
    if (!pctx) return false;
    pctx.drawImage(img, 0, 0, 1, 1);
    pctx.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

function loadCorsImage(url: string, timeoutMs = 5500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result && isCanvasSafeImage(result) ? result : null);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

async function fetchTileImageSafe(rect: TileDrawRect): Promise<HTMLImageElement | null> {
  // Prefer same-origin tile proxy (100% immune to CORS / non-CORS cache tainting)
  const proxyUrl = `/api/map-tiles/${rect.z}/${rect.x}/${rect.y}.png`;
  const viaProxy = await loadCorsImage(proxyUrl, 5500);
  if (viaProxy) return viaProxy;

  // Fallback directly to OSM CORS tile endpoint if proxy is unavailable
  return loadCorsImage(rect.url, 5500);
}

async function fetchHighResTiles(
  tiles: TileDrawRect[],
  onProgress?: (loaded: number, total: number) => void,
): Promise<Array<{ rect: TileDrawRect; img: HTMLImageElement }>> {
  const results: Array<{ rect: TileDrawRect; img: HTMLImageElement }> = [];
  const concurrency = 6;
  let nextIdx = 0;
  let completed = 0;

  async function worker() {
    while (nextIdx < tiles.length) {
      const idx = nextIdx;
      nextIdx += 1;
      const rect = tiles[idx];
      const img = await fetchTileImageSafe(rect);
      completed += 1;
      onProgress?.(completed, tiles.length);
      if (img) {
        results.push({ rect, img });
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tiles.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Renders a native high-resolution Float32 Quartic KDE heatmap canvas directly
 * in the exported coordinate space so exported PNGs match the live map's exact
 * geographic metric density and contour accuracy without upscaling artifacts.
 */
function renderHighResHeatmapCanvas(params: {
  heatPoints: HeatPoint[];
  centerLat: number;
  centerLng: number;
  baseZoom: number;
  mapWidthCss: number;
  mapHeightCss: number;
  layerMode: MapExportLayerMode;
  bandwidthMeters: number;
  referencePeakPerHa: number;
  targetWidthPx: number;
  targetHeightPx: number;
}): HTMLCanvasElement | null {
  const {
    heatPoints,
    centerLat,
    centerLng,
    baseZoom,
    mapWidthCss,
    mapHeightCss,
    layerMode,
    bandwidthMeters,
    referencePeakPerHa,
    targetWidthPx,
    targetHeightPx,
  } = params;
  if (heatPoints.length === 0 || referencePeakPerHa <= 0) return null;

  // Rasterize KDE grid up to 1100px wide for crisp contour lines & fast execution (<25ms)
  const scaleDown = targetWidthPx > 1100 ? 1100 / targetWidthPx : 1;
  const w = Math.max(200, Math.round(targetWidthPx * scaleDown));
  const h = Math.max(150, Math.round(targetHeightPx * scaleDown));
  const cssToHeatScale = w / mapWidthCss;

  const mpp = metersPerPixelAtLat(centerLat, baseZoom);
  const exactRadiusCss = bandwidthMeters / Math.max(0.01, mpp);
  const radiusCss = Math.max(7, Math.min(320, exactRadiusCss));
  const radiusGrid = Math.max(4, radiusCss * cssToHeatScale);
  const maxOpacity = layerMode === 'heatmap' ? 0.84 : 0.68;

  const originX = lngToWorldX(centerLng, baseZoom) - mapWidthCss / 2;
  const originY = latToWorldY(centerLat, baseZoom) - mapHeightCss / 2;
  const pad = radiusGrid + 4;

  const projectedPoints: ProjectedHeatPoint[] = [];
  for (const pt of heatPoints) {
    const px = (lngToWorldX(pt.lng, baseZoom) - originX) * cssToHeatScale;
    const py = (latToWorldY(pt.lat, baseZoom) - originY) * cssToHeatScale;
    if (px < -pad || py < -pad || px > w + pad || py > h + pad) continue;
    projectedPoints.push({ x: px, y: py, weight: pt.weight });
  }

  if (projectedPoints.length === 0) return null;

  const raster = rasterizeKdeField({
    width: w,
    height: h,
    projectedPoints,
    bandwidthMeters,
    radiusPx: radiusGrid,
    referencePeakPerHa,
    maxOpacity,
    showContours: true,
  });

  const offscreen = document.createElement('canvas');
  offscreen.width = w;
  offscreen.height = h;
  const ctx = offscreen.getContext('2d');
  if (!ctx) return null;

  const imgData = new ImageData(new Uint8ClampedArray(raster.rgba), w, h);
  ctx.putImageData(imgData, 0, 0);
  return offscreen;
}

/**
 * Renders the current Leaflet map viewport into a crisp PNG Blob.
 * In `'high'` quality mode, fetches higher-zoom OpenStreetMap tiles directly,
 * re-renders the Gaussian heatmap natively at high resolution, and draws crisp
 * vector markers, north arrow, scale bar, and legend ready for printing/slides.
 */
export async function renderMapToPng(
  params: ExportMapPngParams,
  skipTiles = false,
): Promise<ExportedPngResult> {
  const {
    map,
    clusters,
    areas,
    showAreas,
    walkedTracks = [],
    currentUserId,
    layerMode,
    heatmapMetric,
    bandwidthMeters = DEFAULT_HEATMAP_BANDWIDTH,
    latestOnlyPerSpot = false,
    referencePeakPerHa,
    heatPoints,
    heatCanvas,
    shownCount,
    totalCount,
    activeFilterCount,
    title,
    quality = 'high',
    onProgress,
  } = params;

  const resolvedPeakPerHa =
    referencePeakPerHa && referencePeakPerHa > 0
      ? referencePeakPerHa
      : computeGlobalPeakDensityPerHa(heatPoints, bandwidthMeters);

  const mapSize = map.getSize();
  const mapW = Math.max(360, Math.round(mapSize.x));
  const mapH = Math.max(300, Math.round(mapSize.y));
  const baseZoom = map.getZoom();
  const center = map.getCenter();

  const plan = computeHighResExportPlan(mapW, mapH, baseZoom, quality);
  const scale = plan.renderScale;

  // Keep UI chrome proportional even when exporting from a narrow mobile viewport
  const uiScale = Math.max(1, mapW / 760);
  const showHeat = layerMode === 'heatmap' || layerMode === 'both';
  const showMarkers = layerMode === 'markers' || layerMode === 'both';

  const headerH = Math.round(68 * Math.max(0.95, uiScale));
  const footerH = Math.round((showHeat && showMarkers ? 76 : 50) * Math.max(0.95, uiScale));
  const logicalW = mapW;
  const logicalH = headerH + mapH + footerH;

  const pixelW = Math.round(logicalW * scale);
  const pixelH = Math.round(logicalH * scale);

  // Always pre-fetch CORS-safe OSM tiles for the viewport (both standard and high quality)
  // so exported PNGs never lose the basemap due to tainted DOM tiles or zoom parity.
  let fetchedTiles: Array<{ rect: TileDrawRect; img: HTMLImageElement }> = [];
  if (!skipTiles) {
    const grid = computeTileGridForViewport({
      centerLat: center.lat,
      centerLng: center.lng,
      baseZoom,
      mapWidthCss: mapW,
      mapHeightCss: mapH,
      tileZoom: plan.tileZoom,
      renderScale: scale,
    });
    const fetchLabel =
      quality === 'high' ? '高精細マップタイルを取得中' : 'マップタイルを取得中';
    onProgress?.(`${fetchLabel} (0/${grid.length})…`);
    fetchedTiles = await fetchHighResTiles(grid, (loaded, total) => {
      onProgress?.(`${fetchLabel} (${loaded}/${total})…`);
    });
  }

  onProgress?.('高画質画像を合成中…');

  const canvas = document.createElement('canvas');
  canvas.width = pixelW;
  canvas.height = pixelH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(scale, scale);

  const now = new Date();
  const fontScale = mapW < 520 ? 0.86 : 1;

  // 1. Background & Header Band
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, logicalW, logicalH);

  const resolvedTitle = resolveExportTitle(title);
  const maxTitleWidth = logicalW >= 540 ? Math.max(200, logicalW - 255) : Math.max(180, logicalW - 32);

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${Math.round(18 * fontScale)}px "BIZ UDPGothic", "Plus Jakarta Sans", sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillText(resolvedTitle, 16, 13, maxTitleWidth);

  const subtitle = formatExportSubtitle({
    shownCount,
    totalCount,
    layerMode,
    heatmapMetric,
    activeFilterCount,
    bandwidthMeters,
    latestOnlyPerSpot,
  });
  ctx.fillStyle = '#475569';
  ctx.font = `500 ${Math.round(12 * fontScale)}px "BIZ UDPGothic", "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(subtitle, 16, 39, Math.max(200, logicalW - 32));

  if (logicalW >= 540) {
    const dateText = `出力日時: ${formatExportTimestamp(now)} · ${pixelW}×${pixelH}px`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748B';
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.fillText(dateText, logicalW - 16, 17);
    ctx.textAlign = 'left';
  }

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, headerH - 0.5);
  ctx.lineTo(logicalW, headerH - 0.5);
  ctx.stroke();

  // 2. Clipped Map Viewport
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, headerH, mapW, mapH);
  ctx.clip();

  drawFallbackGrid(ctx, headerH, mapW, mapH);

  // 2a. Composite base map tiles: draw live DOM tiles first as guaranteed base,
  // then overlay crisp higher-zoom fetched tiles on top!
  let tilesComposited = 0;

  if (!skipTiles) {
    // Draw only verified CORS-safe DOM tiles as an instant base layer
    const containerRect = map.getContainer().getBoundingClientRect();
    const domTileImgs = Array.from(
      map.getContainer().querySelectorAll<HTMLImageElement>('.leaflet-tile-pane img.leaflet-tile'),
    );
    for (const img of domTileImgs) {
      if (!isCanvasSafeImage(img)) continue;
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const dx = rect.left - containerRect.left;
      const dy = rect.top - containerRect.top;
      try {
        ctx.drawImage(img, dx, headerH + dy, rect.width, rect.height);
        tilesComposited += 1;
      } catch {
        // Ignore cross-origin draw failures
      }
    }

    if (fetchedTiles.length > 0) {
      // Draw fetched tiles directly in physical pixel space for exact 1:1 sharpness
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const headerPx = headerH * scale;
      for (const { rect, img } of fetchedTiles) {
        try {
          ctx.drawImage(
            img,
            Math.floor(rect.dx),
            Math.floor(headerPx + rect.dy),
            Math.ceil(rect.dw) + 1,
            Math.ceil(rect.dh) + 1,
          );
          tilesComposited += 1;
        } catch {
          // Skip failed tile
        }
      }
      ctx.restore();
    }
  }

  // 2b. Draw Survey Area dashed boundaries
  if (showAreas && areas.length > 0) {
    const metersPerPixel =
      (156543.03392 * Math.cos((center.lat * Math.PI) / 180)) / Math.pow(2, baseZoom);

    for (const area of areas) {
      const pt = map.latLngToContainerPoint([area.centerLat, area.centerLng]);
      const radiusPx = Math.max(8, area.radiusMeters / Math.max(0.01, metersPerPixel));

      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, headerH + pt.y, radiusPx, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 118, 110, 0.06)';
      ctx.fill();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = '#0F766E';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2b-2. Draw visible Walked Tracks ("通った道") colored by freshness under heatmap and markers
  if (walkedTracks.length > 0) {
    const nowMs = now.getTime();
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const track of walkedTracks) {
      const style = getFreshnessLineStyle(classifyTrackFreshness(track, nowMs));
      const dashPattern = style.dashArray
        ? style.dashArray.split(' ').map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
        : [];
      for (const stroke of track.strokes) {
        if (stroke.points.length < 2) continue;
        const pts = stroke.points.map((p) => map.latLngToContainerPoint([p.lat, p.lng]));

        // White outer halo for clarity over road lines
        ctx.save();
        ctx.setLineDash([]);
        ctx.globalAlpha = style.haloOpacity;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, headerH + pts[0].y);
        for (let i = 1; i < pts.length; i += 1) {
          ctx.lineTo(pts[i].x, headerH + pts[i].y);
        }
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = style.weight + 3.5;
        ctx.stroke();

        // Walked path line styled by freshness tier
        ctx.setLineDash(dashPattern);
        ctx.globalAlpha = style.opacity;
        ctx.strokeStyle = style.color;
        ctx.lineWidth = style.weight;
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // 2c. Composite Quartic KDE Heatmap (native high-res render in high quality mode!)
  if (showHeat) {
    const nativeHeat =
      quality === 'high' && heatPoints.length > 0
        ? renderHighResHeatmapCanvas({
            heatPoints,
            centerLat: center.lat,
            centerLng: center.lng,
            baseZoom,
            mapWidthCss: mapW,
            mapHeightCss: mapH,
            layerMode,
            bandwidthMeters,
            referencePeakPerHa: resolvedPeakPerHa,
            targetWidthPx: plan.outputMapWidth,
            targetHeightPx: plan.outputMapHeight,
          })
        : heatCanvas;

    if (nativeHeat && nativeHeat.width > 0 && nativeHeat.height > 0) {
      ctx.drawImage(nativeHeat, 0, headerH, mapW, mapH);
    }
  }

  // 2d. Draw Crisp Vector Markers
  if (showMarkers) {
    for (const cluster of clusters) {
      const pt = map.latLngToContainerPoint([cluster.latitude, cluster.longitude]);
      if (pt.x < -30 || pt.y < -30 || pt.x > mapW + 30 || pt.y > mapH + 30) continue;

      const isSingle = cluster.reports.length === 1;
      const meta = CATEGORY_META[cluster.dominantCategory];
      const radius = isSingle ? 14 : cluster.reports.length >= 10 ? 21 : 18;
      const cx = pt.x;
      const cy = headerH + pt.y;

      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.3)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = meta.color;
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = isSingle
        ? '700 11px "BIZ UDPGothic", sans-serif'
        : '700 13px "JetBrains Mono", sans-serif';
      const label = isSingle ? meta.symbol : String(cluster.reports.length);
      ctx.fillText(label, cx, cy + 0.5);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }

  // 2e. North Arrow Badge (Top-Right inside map)
  const northX = mapW - 30;
  const northY = headerH + 28;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(northX, northY, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.moveTo(northX, northY - 11);
  ctx.lineTo(northX - 5, northY - 2);
  ctx.lineTo(northX + 5, northY - 2);
  ctx.closePath();
  ctx.fill();

  ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('N', northX, northY + 1);
  ctx.restore();

  // 2f. Scale Bar & OSM Attribution (Bottom-Right inside map)
  const scaleSpec = computeScaleBarSpec(center.lat, baseZoom, Math.min(110, mapW * 0.28));
  const scaleBoxW = Math.max(scaleSpec.widthPx + 58, 174);
  const scaleBoxH = 42;
  const scaleBoxX = mapW - scaleBoxW - 12;
  const scaleBoxY = headerH + mapH - scaleBoxH - 10;

  ctx.save();
  drawRoundedRect(ctx, scaleBoxX, scaleBoxY, scaleBoxW, scaleBoxH, 8);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.stroke();

  const barX = scaleBoxX + 12;
  const barY = scaleBoxY + 14;
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(barX, barY - 4);
  ctx.lineTo(barX, barY);
  ctx.lineTo(barX + scaleSpec.widthPx, barY);
  ctx.lineTo(barX + scaleSpec.widthPx, barY - 4);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText(scaleSpec.label, barX + scaleSpec.widthPx + 6, barY - 2);

  ctx.fillStyle = '#64748B';
  ctx.font = '500 9px "Plus Jakarta Sans", sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText('© OpenStreetMap contributors', scaleBoxX + 12, scaleBoxY + 24);
  ctx.restore();

  ctx.restore(); // end map clip

  // 3. Footer Legend Band
  const footerTop = headerH + mapH;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, footerTop + 0.5);
  ctx.lineTo(logicalW, footerTop + 0.5);
  ctx.stroke();

  let cursorY = footerTop + 14;

  if (showHeat) {
    const metricMeta = getHeatmapMetricMeta(heatmapMetric);
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 11px "BIZ UDPGothic", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('KDE密度:', 16, cursorY + 6);

    ctx.fillStyle = '#475569';
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.fillText('0', 74, cursorY + 6);

    const gradX = 88;
    const gradW = Math.min(150, Math.max(84, logicalW - 260));
    const grad = ctx.createLinearGradient(gradX, 0, gradX + gradW, 0);
    grad.addColorStop(0.0, 'rgba(14, 165, 233, 0.38)');
    grad.addColorStop(0.22, '#0D9488');
    grad.addColorStop(0.45, '#10B981');
    grad.addColorStop(0.68, '#FACC15');
    grad.addColorStop(0.85, '#F97316');
    grad.addColorStop(1.0, '#DC2626');
    drawRoundedRect(ctx, gradX, cursorY + 1, gradW, 10, 5);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    const peakLabel =
      resolvedPeakPerHa > 0
        ? `最大 ${formatDensityValue(resolvedPeakPerHa)} ${metricMeta.unit}（半径${bandwidthMeters}m）`
        : '高密度';
    ctx.fillStyle = '#334155';
    ctx.font = '600 10.5px "BIZ UDPGothic", sans-serif';
    ctx.fillText(peakLabel, gradX + gradW + 8, cursorY + 6, Math.max(120, logicalW - (gradX + gradW + 24)));

    cursorY += 26;
  }

  if (showMarkers) {
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 11px "BIZ UDPGothic", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('凡例:', 16, cursorY + 6);

    let x = 52;
    for (const cat of CATEGORY_LIST.slice(0, 7)) {
      if (x > logicalW - 76) break;
      ctx.beginPath();
      ctx.arc(x + 6, cursorY + 6, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = cat.color;
      ctx.fill();

      ctx.fillStyle = '#334155';
      ctx.font = '500 10.5px "BIZ UDPGothic", sans-serif';
      ctx.fillText(cat.label, x + 15, cursorY + 6);
      x += Math.max(64, ctx.measureText(cat.label).width + 24);
    }
  }

  // Safely convert canvas to Blob (re-render with clean grid fallback if any tile tainted the canvas)
  let blob: Blob;
  try {
    blob = await new Promise<Blob>((resolve, reject) => {
      try {
        canvas.toBlob((b) => {
          if (b) resolve(b);
          else reject(new Error('PNG生成に失敗しました。'));
        }, 'image/png');
      } catch (err) {
        reject(err);
      }
    });
  } catch (err) {
    if (!skipTiles) {
      return renderMapToPng(params, true);
    }
    throw err;
  }

  return {
    blob,
    filename: buildExportFilename(
      quality === 'high' ? 'gomilog-map-hd' : 'gomilog-map',
      'png',
      now,
    ),
    width: pixelW,
    height: pixelH,
    tilesComposited,
    quality,
  };
}
