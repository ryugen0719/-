import L from 'leaflet';
import {
  buildHeatGradientPalette,
  computeGlobalPeakDensityPerHa,
  computeHeatmapScaleStats,
  computeHeatPoints,
  deduplicateLatestReportsByLocation,
  DEFAULT_HEATMAP_BANDWIDTH,
  evaluateKdeDensityPerHa,
  formatDensityValue,
  getHeatmapMetricMeta,
  HEATMAP_BANDWIDTH_OPTIONS,
  HEATMAP_LEGEND_CSS_GRADIENT,
  metersPerPixelAtLat,
  normalizeHeatIntensity,
  quarticKernelPerHa,
  rasterizeKdeField,
  type HeatmapBandwidthMeters,
  type HeatmapMetric,
  type HeatmapRenderOptions,
  type HeatmapScaleStats,
  type HeatPoint,
  type ProjectedHeatPoint,
} from './heatmapMath';

export {
  buildHeatGradientPalette,
  computeGlobalPeakDensityPerHa,
  computeHeatmapScaleStats,
  computeHeatPoints,
  deduplicateLatestReportsByLocation,
  DEFAULT_HEATMAP_BANDWIDTH,
  evaluateKdeDensityPerHa,
  formatDensityValue,
  getHeatmapMetricMeta,
  HEATMAP_BANDWIDTH_OPTIONS,
  HEATMAP_LEGEND_CSS_GRADIENT,
  metersPerPixelAtLat,
  normalizeHeatIntensity,
  quarticKernelPerHa,
  rasterizeKdeField,
  type HeatmapBandwidthMeters,
  type HeatmapMetric,
  type HeatmapRenderOptions,
  type HeatmapScaleStats,
  type HeatPoint,
};

/**
 * Custom Leaflet Canvas Layer rendering a geographically accurate Float32
 * Quartic Kernel Density Estimation (KDE) heatmap in Leaflet's overlay pane.
 *
 * Key accuracy properties:
 * - Metric bandwidth in real-world meters (locked to ground coordinates across zoom levels).
 * - Float32 additive accumulation (eliminates 8-bit Canvas alpha saturation bias).
 * - Viewport-invariant global peak normalization (panning never distorts density colors).
 * - Subtle iso-density contour lines highlighting hotspot structure.
 */
export class LeafletCanvasHeatmapLayer extends L.Layer {
  private canvas: HTMLCanvasElement | null = null;
  private scratchCanvas: HTMLCanvasElement | null = null;
  private points: HeatPoint[] = [];
  private bandwidthMeters: number;
  private maxOpacity: number;
  private referencePeakPerHa: number | null;
  private showContours: boolean;

  constructor(points: HeatPoint[] = [], options: HeatmapRenderOptions = {}) {
    super();
    this.points = points;
    this.bandwidthMeters = options.bandwidthMeters ?? DEFAULT_HEATMAP_BANDWIDTH;
    this.maxOpacity = options.maxOpacity ?? 0.82;
    this.referencePeakPerHa = options.referencePeakPerHa ?? null;
    this.showContours = options.showContours ?? true;
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.canvas;
  }

  setPoints(points: HeatPoint[], options?: HeatmapRenderOptions): this {
    this.points = points;
    if (options) {
      if (options.bandwidthMeters !== undefined) {
        this.bandwidthMeters = options.bandwidthMeters;
      }
      if (options.maxOpacity !== undefined) {
        this.maxOpacity = options.maxOpacity;
      }
      if (options.referencePeakPerHa !== undefined) {
        this.referencePeakPerHa = options.referencePeakPerHa;
      }
      if (options.showContours !== undefined) {
        this.showContours = options.showContours;
      }
    }
    this.redraw();
    return this;
  }

  onAdd(map: L.Map): this {
    const canvas = L.DomUtil.create(
      'canvas',
      'leaflet-heatmap-layer leaflet-layer leaflet-zoom-hide',
    ) as HTMLCanvasElement;
    canvas.style.pointerEvents = 'none';
    canvas.style.position = 'absolute';
    canvas.style.top = '0';
    canvas.style.left = '0';

    const pane = map.getPanes().overlayPane;
    pane.appendChild(canvas);
    this.canvas = canvas;

    map.on('moveend zoomend resize viewreset', this.redraw, this);
    this.redraw();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('moveend zoomend resize viewreset', this.redraw, this);
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    this.canvas = null;
    this.scratchCanvas = null;
    return this;
  }

  redraw = (): void => {
    const map = this._map;
    const canvas = this.canvas;
    if (!map || !canvas) return;

    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;

    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(canvas, topLeft);

    if (canvas.width !== size.x || canvas.height !== size.y) {
      canvas.width = size.x;
      canvas.height = size.y;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, size.x, size.y);
    if (this.points.length === 0) return;

    const center = map.getCenter();
    const zoom = map.getZoom();
    const mpp = metersPerPixelAtLat(center.lat, zoom);
    // Exact geographic radius in CSS pixels; gently floored at 7px only at extreme city/regional zoom-out
    const exactRadiusCss = this.bandwidthMeters / Math.max(0.01, mpp);
    const radiusCss = Math.max(7, Math.min(320, exactRadiusCss));

    // Adaptive sub-resolution grid keeps large-radius high-zoom KDE fast (<6ms) with smooth upscaling
    const gridScale = radiusCss > 90 ? 0.35 : radiusCss > 42 ? 0.5 : 1;
    const gridW = Math.max(40, Math.round(size.x * gridScale));
    const gridH = Math.max(40, Math.round(size.y * gridScale));
    const radiusGrid = Math.max(4, radiusCss * gridScale);
    const padGrid = radiusGrid + 4;

    const projectedPoints: ProjectedHeatPoint[] = [];
    for (let i = 0; i < this.points.length; i += 1) {
      const pt = this.points[i];
      const containerPt = map.latLngToContainerPoint([pt.lat, pt.lng]);
      const gx = containerPt.x * gridScale;
      const gy = containerPt.y * gridScale;
      if (gx < -padGrid || gy < -padGrid || gx > gridW + padGrid || gy > gridH + padGrid) {
        continue;
      }
      projectedPoints.push({ x: gx, y: gy, weight: pt.weight });
    }

    if (projectedPoints.length === 0) return;

    const refPeak =
      this.referencePeakPerHa && this.referencePeakPerHa > 0
        ? this.referencePeakPerHa
        : computeGlobalPeakDensityPerHa(this.points, this.bandwidthMeters);

    if (refPeak <= 0) return;

    const raster = rasterizeKdeField({
      width: gridW,
      height: gridH,
      projectedPoints,
      bandwidthMeters: this.bandwidthMeters,
      radiusPx: radiusGrid,
      referencePeakPerHa: refPeak,
      maxOpacity: this.maxOpacity,
      showContours: this.showContours,
    });

    if (gridScale === 1) {
      const imgData = new ImageData(new Uint8ClampedArray(raster.rgba), gridW, gridH);
      ctx.putImageData(imgData, 0, 0);
      return;
    }

    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement('canvas');
    }
    this.scratchCanvas.width = gridW;
    this.scratchCanvas.height = gridH;
    const sCtx = this.scratchCanvas.getContext('2d');
    if (!sCtx) return;

    const imgData = new ImageData(new Uint8ClampedArray(raster.rgba), gridW, gridH);
    sCtx.putImageData(imgData, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.scratchCanvas, 0, 0, size.x, size.y);
    ctx.restore();
  };
}
