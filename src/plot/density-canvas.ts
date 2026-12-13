import type { PlotView } from "./decimate.ts";
import type { PlotRect } from "./scope-canvas.ts";
import {
  buildSampleDensity,
  createSampleDensityRaster,
  SAMPLE_DENSITY_EDGE_WIDTH,
  shadeSampleDensityRgba,
  updateSampleDensityEdges,
  type DensityCenter,
  type SampleDensityHistogram,
  type SampleDensityRaster,
} from "./sample-density.ts";

export interface DensityRenderOptions {
  bins: number;
  center: DensityCenter;
  areas: boolean;
}

type DensityContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function drawSampleDensityOverlays(
  ctx: DensityContext,
  rect: PlotRect,
  raster: SampleDensityRaster,
  rgb: readonly [number, number, number],
  theme: "dark" | "light",
  center: DensityCenter,
): void {
  const { centerRows, centerTop, centerBottom, lowEdgeRows, highEdgeRows, height } = raster;
  const dx = rect.width / centerRows.length;
  const dy = rect.height / height;
  const [red, green, blue] = rgb;
  ctx.fillStyle = `rgba(${red}, ${green}, ${blue}, 0.85)`;
  for (const edgeRows of [lowEdgeRows, highEdgeRows]) {
    for (let column = 0; column < edgeRows.length; column++) {
      const row = edgeRows[column]!;
      if (row < 0) continue;
      const markerWidth = Math.max(dx, SAMPLE_DENSITY_EDGE_WIDTH);
      const x = rect.left + (column + 0.5) * dx - markerWidth / 2;
      ctx.fillRect(x, rect.top + row * dy, markerWidth, dy);
    }
  }

  if (center === "off") return;
  // Keep the contrast stroke inside the measured band. Even a wide stroke
  // must leave a constant voltage exactly one logical row high.
  ctx.beginPath();
  for (let i = 0; i < centerRows.length; i++) {
    if (centerRows[i]! < 0) continue;
    const top = centerTop[i]!;
    ctx.rect(rect.left + i * dx, rect.top + top * dy, dx, (centerBottom[i]! - top + 1) * dy);
  }
  ctx.clip();

  const foreground = theme === "light" ? 0 : 255;
  const tint = (value: number) => Math.round(value * 0.25 + foreground * 0.75);
  // Give wider plots a stronger trace, but keep closely spaced turns
  // from painting over the distribution on narrow plots and in Auto.
  const thickness = Math.min(2.5, Math.max(0.9, Math.min(dx * 0.6, rect.height / 600)));
  ctx.lineJoin = "round";
  ctx.beginPath();
  let prevRow = -1;

  for (let column = 0; column < centerRows.length; column++) {
    const row = centerRows[column]!;
    const x = rect.left + column * dx;
    const y = rect.top + (row + 0.5) * dy;
    // Pass through each bin's centre. At a shared boundary the connector
    // must lie in both bands, or stop altogether for distinct levels.
    const join = prevRow >= 0 && row >= 0 &&
      centerTop[column - 1]! <= centerBottom[column]! && centerTop[column]! <= centerBottom[column - 1]!;
    if (!join) {
      if (prevRow >= 0) ctx.lineTo(x, rect.top + (prevRow + 0.5) * dy);
      if (row >= 0) ctx.moveTo(x, y);
    } else {
      const top = Math.max(centerTop[column - 1]!, centerTop[column]!);
      const bottom = Math.min(centerBottom[column - 1]!, centerBottom[column]!);
      const joint = Math.max(top, Math.min(bottom, (prevRow + row) / 2));
      ctx.lineTo(x, rect.top + (joint + 0.5) * dy);
    }
    if (row >= 0) ctx.lineTo(x + dx * 0.5, y);
    prevRow = row;
  }
  if (prevRow >= 0) ctx.lineTo(rect.right, rect.top + (prevRow + 0.5) * dy);
  ctx.globalAlpha = Math.min(1, Math.max(0.55, dx / 2));
  ctx.strokeStyle = theme === "light" ? "rgba(255,255,255,0.8)" : "rgba(0,0,0,0.75)";
  ctx.lineWidth = thickness + Math.min(thickness, 2);
  ctx.stroke();
  ctx.strokeStyle = `rgb(${tint(red)}, ${tint(green)}, ${tint(blue)})`;
  ctx.lineWidth = thickness;
  ctx.stroke();
}

interface DensityLayer {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  image: ImageData;
  plotWidth: number;
  areas: boolean;
  raster: SampleDensityRaster;
  histogram: SampleDensityHistogram;
  source: WeakRef<ArrayBufferLike>;
  offset: number;
  length: number;
  view: PlotView;
  color: number;
  center: DensityCenter;
}

// Two slots per plot, independent of the number of sweeps or gallery entries.
// A temporary PNG canvas and its layers can be collected after export.
const layers = new WeakMap<DensityContext, Partial<Record<1 | 2, DensityLayer>>>();

export function drawSampleDensity(
  ctx: DensityContext,
  channel: 1 | 2,
  rect: PlotRect,
  samples: Uint8Array,
  view: PlotView,
  rgb: readonly [number, number, number],
  { bins, center, areas }: DensityRenderOptions,
  theme: "dark" | "light",
): boolean {
  // Never drop time bins by downsampling the finished bitmap. Fold coincident
  // bins into the available device pixels during shading instead.
  const width = Math.min(bins, Math.max(1, Math.floor(rect.width * ctx.getTransform().a)));
  const height = Math.max(1, Math.floor(rect.height));
  let slots = layers.get(ctx);
  if (!slots) {
    slots = {};
    layers.set(ctx, slots);
  }
  const last = slots[channel];
  // Captures are immutable. Screen Window can return a fresh subarray on
  // every draw, so identify the slice by the underlying buffer and range.
  const reuseCounts = last && last.source.deref() === samples.buffer &&
    last.offset === samples.byteOffset && last.length === samples.length &&
    last.histogram.width === bins && last.view.x.lo === view.x.lo && last.view.x.hi === view.x.hi;
  const color = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
  let layer: DensityLayer;
  if (reuseCounts && last.image.width === width && last.image.height === height &&
      last.center === center && last.areas === areas &&
      last.color === color && last.view.y.lo === view.y.lo && last.view.y.hi === view.y.hi) {
    layer = last;
    if (layer.plotWidth !== rect.width) {
      updateSampleDensityEdges(layer.histogram, layer.raster, rect.width);
      layer.plotWidth = rect.width;
    }
  } else {
    const canvas = last?.canvas ?? (typeof document === "undefined"
      ? new OffscreenCanvas(width, height)
      : document.createElement("canvas"));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const off = canvas.getContext("2d");
    if (!off) return false;
    const sameSize = last && last.image.width === width && last.image.height === height;
    const image = sameSize ? last.image : off.createImageData(width, height);
    const raster = sameSize && last.histogram.width === bins
      ? last.raster
      : createSampleDensityRaster(width, height, image.data, bins);
    const histogram = reuseCounts ? last.histogram : buildSampleDensity(samples, view.x, bins, last?.histogram);
    shadeSampleDensityRgba(histogram, view.y, center, rgb, raster, areas, rect.width);
    off.putImageData(image, 0, 0);
    layer = {
      canvas, image, plotWidth: rect.width, areas, raster, histogram, view, color, center,
      source: new WeakRef(samples.buffer), offset: samples.byteOffset, length: samples.length,
    };
    slots[channel] = layer;
  }

  ctx.save();
  // The worker bitmap's margins can move inside the plot during pan or zoom.
  ctx.beginPath();
  ctx.rect(rect.left, rect.top, rect.width, rect.height);
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(layer.canvas, rect.left, rect.top, rect.width, rect.height);
  drawSampleDensityOverlays(ctx, rect, layer.raster, rgb, theme, center);
  ctx.restore();
  return true;
}
