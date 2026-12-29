/**
 * HiDPI HTML5 2D Canvas oscilloscope waveform renderer & PNG export engine.
 */

import {
  DEFAULT_FFT_CONFIG,
  FFT_WINDOWS,
  computeCaptureFft,
  fftFreqToUnitX,
  fftUnitXToFreq,
  fftUnitYToValue,
  fftValueToUnitY,
  formatFftAxisTick,
  formatFftDelta,
  formatFftValue,
  sampleFftAtScreenX,
  sampleFftAtUnitX,
  type FftChannelSpectrum,
  type FftConfig,
  type FftResult,
} from "../dsp/fft.ts";
import {
  formatMathValue,
  getDefaultMathColor,
  mathValueToUnitY,
  sampleMathAtUnitX,
  unitYToMathValue,
  type ComputedMathTrace,
} from "../dsp/math.ts";
import type { DecodedItemKind, ProtocolDecodeResult } from "../dsp/protocol-decode.ts";
import {
  extractXyData,
  screenByteToXyUnitX,
  xyUnitXToVolts,
  type PlotMode,
  type XyData,
} from "../dsp/xy.ts";
import {
  captureTimeAtUnitX,
  captureTimeSpanS,
  captureTriggerUnitX,
  captureZeroOffsetPx,
  getSampleCount,
  resolveTimeZeroUnitX,
  sampleChannelAtUnitX,
  sampleCodeToVolts,
  toScreenChannel,
  type CaptureItem,
  type ResolvedScale,
  type SampleArray,
  type TimeZeroMode,
  type WaveformChannel,
} from "../model/capture.ts";
import {
  HORIZONTAL_DIVS,
  PIXELS_PER_DIV,
  SCREEN_HEIGHT_PX,
  VERTICAL_DIVS,
  formatFreq,
  formatTime,
  formatVolts,
} from "../parsers/units.ts";
import {
  axisSpan,
  axisToData,
  axisToScreen,
  columnSpans,
  columnSpansFloat,
  distinctValues,
  isUnitAxis,
  isUnitView,
  screenByteToUnitY,
  smoothFloatSamples,
  smoothSamples,
  unitYToVolts,
  type AxisView,
  type PlotView,
} from "./decimate.ts";
import {
  buildPhosphorDensity,
  buildPhosphorDensityFloat,
  buildXyPhosphorDensity,
  interpolateSincCurve,
  interpolateSincFloatCurve,
  shadePhosphorRgba,
} from "./dsp.ts";
import {
  formatPersistenceShortLabel,
  shadePersistenceRgba,
  type PersistenceMode,
  type PersistencePlane,
  type PersistenceRenderData,
} from "./persistence.ts";
import {
  densityBinCount,
  isSampleDensityEligible,
  sampleDensityColumnAtScreenX,
  type DensityCenter,
  type DensityXResolution,
} from "./sample-density.ts";
import { drawSampleDensity, type DensityRenderOptions } from "./density-canvas.ts";
import { drawDensityImage, type DensityRenderer, type DensityTrace } from "./density-renderer.ts";

export type ViewMode = "line" | "dot" | "smooth" | "sinc" | "phosphor";
export type EnvelopeStyle = "band" | "outline" | "mid" | "bars";

export const CANVAS_FONT_SCALE_MIN = 0.85;
export const CANVAS_FONT_SCALE_MAX = 1.6;
export const CANVAS_FONT_SCALE_OPTIONS = [0.85, 1.0, 1.15, 1.3, 1.5] as const;

export function normalizeCanvasFontScale(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return Math.max(CANVAS_FONT_SCALE_MIN, Math.min(CANVAS_FONT_SCALE_MAX, value));
}

const MONO_FONT_FAMILY = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const SANS_FONT_FAMILY = "system-ui, -apple-system, Segoe UI, sans-serif";

function monoFont(basePx: number, scale: number, weight?: number): string {
  const px = +(basePx * scale).toFixed(1);
  return weight ? `${weight} ${px}px ${MONO_FONT_FAMILY}` : `${px}px ${MONO_FONT_FAMILY}`;
}

function sansFont(basePx: number, scale: number, weight?: number): string {
  const px = +(basePx * scale).toFixed(1);
  return weight ? `${weight} ${px}px ${SANS_FONT_FAMILY}` : `${px}px ${SANS_FONT_FAMILY}`;
}

export interface CursorState {
  xEnabled: boolean;
  yEnabled: boolean;
  x1: number; // unit coordinate [0..1]
  x2: number;
  y1: number; // unit coordinate [0..1] (0 = top grid, 1 = bottom grid)
  y2: number;
}

export interface PlotRect {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface HoveredCursor {
  xWhich?: "x1" | "x2";
  yWhich?: "y1" | "y2";
}

export interface HoverProbePoint {
  /** Normalized screen coordinate inside plotRect [0..1] */
  sx: number;
  sy: number;
}

export type RemoteHandleKind = "ch1" | "ch2" | "trig";

export interface RemoteCanvasOverlay {
  groundEditable: boolean;
  trigEditable: boolean;
  localMode?: boolean;
  ch1OffsetPx: number | null;
  ch2OffsetPx: number | null;
  ch1ShiftPx?: number;
  ch2ShiftPx?: number;
  trigLevelPx: number | null;
  trigSource: 0 | 1;
  hoveredHandle: RemoteHandleKind | null;
  draggingHandle: RemoteHandleKind | null;
}

export function gridPxToUnitY(px: number): number {
  return 0.5 - px / SCREEN_HEIGHT_PX;
}

export function unitYToGridPx(unitY: number): number {
  const half = SCREEN_HEIGHT_PX / 2;
  return Math.max(-half, Math.min(half, Math.round((0.5 - unitY) * SCREEN_HEIGHT_PX)));
}

export function shiftViewY(view: PlotView, shiftPx: number): PlotView {
  if (shiftPx === 0) return view;
  const d = shiftPx / SCREEN_HEIGHT_PX;
  return { x: view.x, y: { lo: view.y.lo + d, hi: view.y.hi + d } };
}

export interface ScopeRenderOptions {
  capture: CaptureItem | null;
  scale: ResolvedScale;
  view: PlotView;
  viewMode: ViewMode;
  ytDensity?: boolean;
  densityCenter?: DensityCenter;
  densityAreas?: boolean;
  densityXResolution?: DensityXResolution;
  envelopeStyle?: EnvelopeStyle;
  showCh1: boolean;
  showCh2: boolean;
  showScales: boolean;
  showDeviceX: boolean;
  showDeviceY: boolean;
  useVisibleSlice: boolean;
  timeZeroMode?: TimeZeroMode;
  cursors: CursorState;
  hoveredCursor?: HoveredCursor | null;
  hoverProbe?: HoverProbePoint | null;
  remoteOverlay?: RemoteCanvasOverlay | null;
  theme?: "dark" | "light";
  ch1Color?: string | null;
  ch2Color?: string | null;
  mathColor?: string | null;
  mathTraces?: readonly ComputedMathTrace[];
  protocolResult?: ProtocolDecodeResult | null;
  persistence?: PersistenceRenderData | null;
  fontScale?: number;
  suppressEmptyHint?: boolean;
  rawCapture?: CaptureItem | null;
  measurementCapture?: CaptureItem | null;
  showRawGhost?: boolean;
  eresBadge?: string | null;
}

export const CH1_COLOR = "#e8e800";
export const CH2_COLOR = "#22d3ee";
export const MATH_COLOR = "#c084fc";
export const CH1_RGB: readonly [number, number, number] = [232, 232, 0];
export const CH2_RGB: readonly [number, number, number] = [34, 211, 238];
export const MATH_RGB: readonly [number, number, number] = [192, 132, 252];
export const MEAS_CURSOR_COLOR = "#f472b6";
export const DEVICE_CURSOR_COLOR = "#4ade80";

export interface TraceColorPreset {
  name: string;
  hex: string;
}

export const TRACE_COLOR_PRESETS: readonly TraceColorPreset[] = [
  { name: "Yellow (Classic CH1)", hex: "#e8e800" },
  { name: "Amber", hex: "#d97706" },
  { name: "Orange", hex: "#f97316" },
  { name: "Red", hex: "#ef4444" },
  { name: "Magenta", hex: "#ec4899" },
  { name: "Violet", hex: "#a855f7" },
  { name: "Blue", hex: "#3b82f6" },
  { name: "Sky", hex: "#0284c7" },
  { name: "Cyan (Classic CH2)", hex: "#22d3ee" },
  { name: "Teal", hex: "#14b8a6" },
  { name: "Green (CRT)", hex: "#22c55e" },
  { name: "Lime", hex: "#84cc16" },
];

export function parseHexColor(hex: string | null | undefined): readonly [number, number, number] | null {
  if (!hex) return null;
  const trimmed = hex.trim();
  const m6 = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (m6) {
    const n = Number.parseInt(m6[1]!, 16);
    return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  }
  const m3 = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (m3) {
    const s = m3[1]!;
    return [
      Number.parseInt(s[0]! + s[0]!, 16),
      Number.parseInt(s[1]! + s[1]!, 16),
      Number.parseInt(s[2]! + s[2]!, 16),
    ];
  }
  return null;
}

interface ScopePalette {
  outerBg: string;
  screenBg: string;
  grid: string;
  centerAxis: string;
  ticks: string;
  border: string;
  ch1: string;
  ch2: string;
  math: string;
  ch1Rgb: readonly [number, number, number];
  ch2Rgb: readonly [number, number, number];
  mathRgb: readonly [number, number, number];
  cursor: string;
  cursorActive: string;
  cursorText: string;
  cursorFill: string;
  deviceCursor: string;
  timeLabel: string;
  pillBg: string;
  pillBorder: string;
  pillText: string;
  zoomBorder: string;
  zoomText: string;
  emptyBg: string;
  emptyBorder: string;
  emptyTitle: string;
  emptySub: string;
  markerStroke: string;
  probeGuide: string;
  probeBg: string;
  probeBorder: string;
  probeText: string;
}

const DARK_PALETTE: ScopePalette = {
  outerBg: "#0a0e14",
  screenBg: "#06090d",
  grid: "#1c2430",
  centerAxis: "#334155",
  ticks: "#475569",
  border: "#334155",
  ch1: CH1_COLOR,
  ch2: CH2_COLOR,
  math: MATH_COLOR,
  ch1Rgb: CH1_RGB,
  ch2Rgb: CH2_RGB,
  mathRgb: MATH_RGB,
  cursor: MEAS_CURSOR_COLOR,
  cursorActive: "#fbcfe8",
  cursorText: "#0b0f14",
  cursorFill: "rgba(244, 114, 182, 0.09)",
  deviceCursor: DEVICE_CURSOR_COLOR,
  timeLabel: "#94a3b8",
  pillBg: "rgba(15, 23, 42, 0.88)",
  pillBorder: "rgba(244, 114, 182, 0.65)",
  pillText: "#fbcfe8",
  zoomBorder: "#388bfd",
  zoomText: "#93c5fd",
  emptyBg: "rgba(15, 23, 42, 0.92)",
  emptyBorder: "#3b4c63",
  emptyTitle: "#e6edf3",
  emptySub: "#94a3b8",
  markerStroke: "#0b0f14",
  probeGuide: "rgba(148, 163, 184, 0.45)",
  probeBg: "rgba(15, 23, 42, 0.92)",
  probeBorder: "rgba(148, 163, 184, 0.45)",
  probeText: "#e2e8f0",
};

const LIGHT_PALETTE: ScopePalette = {
  outerBg: "#f8fafc",
  screenBg: "#ffffff",
  grid: "#e2e8f0",
  centerAxis: "#94a3b8",
  ticks: "#94a3b8",
  border: "#cbd5e1",
  ch1: "#d97706",
  ch2: "#0284c7",
  math: "#7c3aed",
  ch1Rgb: [217, 119, 6],
  ch2Rgb: [2, 132, 199],
  mathRgb: [124, 58, 237],
  cursor: "#db2777",
  cursorActive: "#be185d",
  cursorText: "#ffffff",
  cursorFill: "rgba(219, 39, 119, 0.08)",
  deviceCursor: "#16a34a",
  timeLabel: "#475569",
  pillBg: "rgba(255, 255, 255, 0.94)",
  pillBorder: "rgba(219, 39, 119, 0.55)",
  pillText: "#9d174d",
  zoomBorder: "#2563eb",
  zoomText: "#1d4ed8",
  emptyBg: "rgba(255, 255, 255, 0.95)",
  emptyBorder: "#cbd5e1",
  emptyTitle: "#0f172a",
  emptySub: "#475569",
  markerStroke: "#ffffff",
  probeGuide: "rgba(71, 85, 105, 0.40)",
  probeBg: "rgba(255, 255, 255, 0.95)",
  probeBorder: "rgba(100, 116, 139, 0.45)",
  probeText: "#0f172a",
};

export function getScopePalette(
  theme: "dark" | "light" = "dark",
  ch1Color?: string | null,
  ch2Color?: string | null,
  mathColor?: string | null,
): ScopePalette {
  const base = theme === "light" ? LIGHT_PALETTE : DARK_PALETTE;
  const rgb1 = parseHexColor(ch1Color);
  const rgb2 = parseHexColor(ch2Color);
  const rgbM = parseHexColor(mathColor);
  if (!rgb1 && !rgb2 && !rgbM) return base;
  return {
    ...base,
    ch1: rgb1 && ch1Color ? ch1Color : base.ch1,
    ch1Rgb: rgb1 ?? base.ch1Rgb,
    ch2: rgb2 && ch2Color ? ch2Color : base.ch2,
    ch2Rgb: rgb2 ?? base.ch2Rgb,
    math: rgbM && mathColor ? mathColor : base.math,
    mathRgb: rgbM ?? base.mathRgb,
  };
}

export interface HoverProbeRow {
  label: string;
  value: string;
  color: string;
}

function drawHoverProbeTooltip(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  anchorX: number,
  anchorY: number,
  header: string | null,
  rows: readonly HoverProbeRow[],
  pal: ScopePalette,
  fs: number,
): void {
  if (rows.length === 0) return;
  const padX = Math.round(8 * fs);
  const padY = Math.round(6 * fs);
  const lineH = Math.round(16 * fs);
  const gap = Math.round(8 * fs);
  const swatchSize = Math.round(6 * fs);

  ctx.save();
  ctx.font = monoFont(11, fs, 600);
  let maxW = header ? ctx.measureText(header).width : 0;
  const rowWidths: { labelW: number; valueW: number }[] = [];
  for (const row of rows) {
    ctx.font = monoFont(11, fs, 600);
    const labelW = ctx.measureText(row.label).width;
    ctx.font = monoFont(11, fs);
    const valueW = ctx.measureText(row.value).width;
    const totalW = swatchSize + 5 + labelW + gap + valueW;
    if (totalW > maxW) maxW = totalW;
    rowWidths.push({ labelW, valueW });
  }

  const totalLines = (header ? 1 : 0) + rows.length;
  const bw = Math.ceil(maxW + padX * 2);
  const bh = Math.ceil(totalLines * lineH + padY * 2);

  let bx = anchorX + 12;
  if (bx + bw > rect.right - 6) {
    bx = anchorX - 12 - bw;
  }
  bx = Math.max(rect.left + 6, Math.min(Math.max(rect.left + 6, rect.right - bw - 6), bx));

  const desiredBy = anchorY - bh / 2 - Math.round(8 * fs);
  const by = Math.max(rect.top + 6, Math.min(Math.max(rect.top + 6, rect.bottom - bh - 6), desiredBy));

  ctx.fillStyle = pal.probeBg;
  ctx.strokeStyle = pal.probeBorder;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 4);
  ctx.fill();
  ctx.stroke();

  let curY = by + padY;
  ctx.textBaseline = "middle";
  if (header) {
    ctx.font = monoFont(11, fs, 600);
    ctx.fillStyle = pal.probeText;
    ctx.textAlign = "left";
    ctx.fillText(header, bx + padX, curY + lineH / 2);
    curY += lineH;
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const rw = rowWidths[i]!;
    const midY = curY + lineH / 2;
    ctx.fillStyle = row.color;
    ctx.beginPath();
    ctx.arc(bx + padX + swatchSize / 2, midY, swatchSize / 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = monoFont(11, fs, 600);
    ctx.fillStyle = row.color;
    ctx.textAlign = "left";
    ctx.fillText(row.label, bx + padX + swatchSize + 5, midY);

    ctx.font = monoFont(11, fs);
    ctx.fillStyle = pal.probeText;
    ctx.textAlign = "right";
    ctx.fillText(row.value, bx + bw - padX, midY, rw.valueW + 4);
    curY += lineH;
  }
  ctx.restore();
}

export function resolveMathTraceColor(
  customColor: string | null | undefined,
  slotIndex: number,
  theme: "dark" | "light" = "dark",
): { hex: string; rgb: readonly [number, number, number] } {
  const customRgb = parseHexColor(customColor);
  if (customRgb && customColor) {
    return { hex: customColor, rgb: customRgb };
  }
  const defHex = getDefaultMathColor(slotIndex, theme);
  const defRgb = parseHexColor(defHex) ?? MATH_RGB;
  return { hex: defHex, rgb: defRgb };
}

export function computePlotRect(
  width: number,
  height: number,
  showScales: boolean,
  fontScale = 1,
): PlotRect {
  const s = normalizeCanvasFontScale(fontScale);
  const left = showScales ? Math.round(64 * s) : 16;
  const rightPad = showScales ? Math.round(58 * s) : 16;
  const top = Math.max(16, Math.round(14 * s));
  const bottomPad = showScales ? Math.round(28 * s) : 16;
  const w = Math.max(40, width - left - rightPad);
  const h = Math.max(40, height - top - bottomPad);
  return {
    left,
    top,
    width: w,
    height: h,
    right: left + w,
    bottom: top + h,
  };
}

/**
 * Compute a centered square 8×8 PlotRect for XY (Lissajous) mode so a 90° phase shift
 * renders as a geometrically true circle rather than a stretched ellipse.
 */
export function computeXyPlotRect(
  width: number,
  height: number,
  showScales: boolean,
  fontScale = 1,
): PlotRect {
  const s = normalizeCanvasFontScale(fontScale);
  const leftPad = showScales ? Math.round(68 * s) : 16;
  const rightPad = showScales ? Math.round(24 * s) : 16;
  const topPad = Math.max(16, Math.round(16 * s));
  const bottomPad = showScales ? Math.round(40 * s) : 16;
  const availW = Math.max(40, width - leftPad - rightPad);
  const availH = Math.max(40, height - topPad - bottomPad);
  const side = Math.min(availW, availH);
  const left = Math.round(leftPad + (availW - side) / 2);
  const top = Math.round(topPad + (availH - side) / 2);
  return {
    left,
    top,
    width: side,
    height: side,
    right: left + side,
    bottom: top + side,
  };
}

/**
 * Compute a wide PlotRect for FFT Spectrum Analyzer mode (left margin for dBV/dBm/Vrms labels,
 * bottom margin for frequency ticks and axis summary).
 */
export function computeFftPlotRect(
  width: number,
  height: number,
  showScales: boolean,
  fontScale = 1,
): PlotRect {
  const s = normalizeCanvasFontScale(fontScale);
  const left = showScales ? Math.round(68 * s) : 16;
  const rightPad = showScales ? Math.round(20 * s) : 16;
  const top = Math.max(16, Math.round(16 * s));
  const bottomPad = showScales ? Math.round(36 * s) : 16;
  const w = Math.max(40, width - left - rightPad);
  const h = Math.max(40, height - top - bottomPad);
  return {
    left,
    top,
    width: w,
    height: h,
    right: left + w,
    bottom: top + h,
  };
}

function getVisibleSamples<T extends SampleArray>(
  samples: T,
  capture: CaptureItem,
  useVisibleSlice: boolean,
): T {
  const range = useVisibleSlice ? capture.visibleRange : null;
  return (range ? samples.subarray(range.start, range.end) : samples) as T;
}

export function isChannelDensityEligible(
  capture: CaptureItem,
  channel: WaveformChannel | null,
  useVisibleSlice: boolean,
  xView: AxisView,
  plotWidth: number,
  resolution?: DensityXResolution,
): boolean {
  if (channel?.kind !== "raw" || !(channel.samples instanceof Uint8Array)) return false;
  const samples = getVisibleSamples(channel.samples, capture, useVisibleSlice);
  return isSampleDensityEligible(samples.length, xView, densityBinCount(plotWidth, resolution));
}

function getSlice(
  ch: WaveformChannel,
  capture: CaptureItem,
  useVisibleSlice: boolean,
): WaveformChannel {
  const screen = toScreenChannel(ch);
  if (screen.kind === "envelope") return screen;
  const samples = getVisibleSamples(screen.samples, capture, useVisibleSlice);
  return samples === screen.samples ? screen : { kind: "raw", samples };
}

let sharedPhosphorCanvas: HTMLCanvasElement | null = null;

function getSharedPhosphorCanvas(w: number, h: number): HTMLCanvasElement {
  if (!sharedPhosphorCanvas) {
    sharedPhosphorCanvas = document.createElement("canvas");
  }
  if (sharedPhosphorCanvas.width !== w) sharedPhosphorCanvas.width = w;
  if (sharedPhosphorCanvas.height !== h) sharedPhosphorCanvas.height = h;
  return sharedPhosphorCanvas;
}

function drawPersistenceYtPlane(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  plane: PersistencePlane,
  view: PlotView,
  rgb: readonly [number, number, number],
  mode: PersistenceMode,
  theme: "dark" | "light",
): void {
  if (plane.maxCount <= 0) return;
  const rgba = shadePersistenceRgba(plane, rgb, mode, theme);
  const off = getSharedPhosphorCanvas(plane.width, plane.height);
  const offCtx = off.getContext("2d");
  if (!offCtx) return;
  const img = offCtx.createImageData(plane.width, plane.height);
  img.data.set(rgba);
  offCtx.putImageData(img, 0, 0);

  // Align pixel centers (gx + 0.5, gy + 0.5) exactly with data coordinates [0..1] x [0..255]
  const denomX = Math.max(1, plane.width - 1);
  const dx0 = rect.left + axisToScreen(view.x, -0.5 / denomX) * rect.width;
  const dx1 = rect.left + axisToScreen(view.x, (plane.width - 0.5) / denomX) * rect.width;
  const dy0 = rect.top + axisToScreen(view.y, screenByteToUnitY(-0.5)) * rect.height;
  const dy1 = rect.top + axisToScreen(view.y, screenByteToUnitY(plane.height - 0.5)) * rect.height;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, dx0, dy0, dx1 - dx0, dy1 - dy0);
  ctx.restore();
}

function drawPersistenceXyPlane(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  plane: PersistencePlane,
  view: PlotView,
  rgb: readonly [number, number, number],
  mode: PersistenceMode,
  theme: "dark" | "light",
): void {
  if (plane.maxCount <= 0) return;
  const rgba = shadePersistenceRgba(plane, rgb, mode, theme);
  const off = getSharedPhosphorCanvas(plane.width, plane.height);
  const offCtx = off.getContext("2d");
  if (!offCtx) return;
  const img = offCtx.createImageData(plane.width, plane.height);
  img.data.set(rgba);
  offCtx.putImageData(img, 0, 0);

  // gx = 255 - xByte maps left (-4 div+) to right (+4 div+); gy = yByte maps top to bottom
  const dx0 = rect.left + axisToScreen(view.x, screenByteToXyUnitX(plane.width - 0.5)) * rect.width;
  const dx1 = rect.left + axisToScreen(view.x, screenByteToXyUnitX(-0.5)) * rect.width;
  const dy0 = rect.top + axisToScreen(view.y, screenByteToUnitY(-0.5)) * rect.height;
  const dy1 = rect.top + axisToScreen(view.y, screenByteToUnitY(plane.height - 0.5)) * rect.height;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, dx0, dy0, dx1 - dx0, dy1 - dy0);
  ctx.restore();
}

function drawTrace(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  channel: WaveformChannel,
  view: PlotView,
  viewMode: ViewMode,
  envelopeStyle: EnvelopeStyle,
  color: string,
  rgb: readonly [number, number, number],
): void {
  const mapX = (u: number): number => rect.left + axisToScreen(view.x, u) * rect.width;
  const mapY = (rawScreenByte: number): number =>
    rect.top + axisToScreen(view.y, screenByteToUnitY(rawScreenByte)) * rect.height;

  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  if (channel.kind === "envelope") {
    const n = Math.min(channel.min.length, channel.max.length);
    if (n === 0) return;
    const denom = Math.max(1, n - 1);
    const i0 = Math.max(0, Math.floor(view.x.lo * denom) - 1);
    const i1 = Math.min(n - 1, Math.ceil(view.x.hi * denom) + 1);
    const count = i1 - i0 + 1;
    if (count <= 0) return;

    const xs = new Float32Array(count);
    const yTops = new Float32Array(count);
    const yBots = new Float32Array(count);
    const yMids = new Float32Array(count);

    for (let k = 0; k < count; k++) {
      const i = i0 + k;
      const yA = mapY(channel.min[i] ?? 127);
      const yB = mapY(channel.max[i] ?? 127);
      xs[k] = mapX(i / denom);
      yTops[k] = Math.min(yA, yB);
      yBots[k] = Math.max(yA, yB);
      yMids[k] = (yA + yB) / 2;
    }

    const [r, g, b] = rgb;

    if (envelopeStyle === "band" || envelopeStyle === "outline") {
      // Filled translucent min..max envelope polygon
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${envelopeStyle === "band" ? 0.26 : 0.14})`;
      ctx.beginPath();
      for (let k = 0; k < count; k++) {
        if (k === 0) ctx.moveTo(xs[k]!, yTops[k]!);
        else ctx.lineTo(xs[k]!, yTops[k]!);
      }
      for (let k = count - 1; k >= 0; k--) {
        ctx.lineTo(xs[k]!, yBots[k]!);
      }
      ctx.closePath();
      ctx.fill();

      // Subtle upper & lower envelope bounds (dashed in outline mode, soft solid in band mode)
      ctx.save();
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${envelopeStyle === "outline" ? 0.72 : 0.45})`;
      ctx.lineWidth = envelopeStyle === "outline" ? 1.15 : 0.9;
      if (envelopeStyle === "outline") ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let k = 0; k < count; k++) {
        if (k === 0) ctx.moveTo(xs[k]!, yTops[k]!);
        else ctx.lineTo(xs[k]!, yTops[k]!);
      }
      for (let k = 0; k < count; k++) {
        if (k === 0) ctx.moveTo(xs[k]!, yBots[k]!);
        else ctx.lineTo(xs[k]!, yBots[k]!);
      }
      ctx.stroke();
      ctx.restore();
    } else if (envelopeStyle === "bars") {
      // Soft peak-to-peak vertical stems with crisp horizontal end-caps
      ctx.save();
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.55)`;
      ctx.lineWidth = 1.2;
      const colSpacing = count > 1 ? Math.abs(xs[1]! - xs[0]!) : 0;
      const capHalf = colSpacing >= 6 ? Math.min(3.5, colSpacing * 0.22) : 0;
      ctx.beginPath();
      for (let k = 0; k < count; k++) {
        const x = xs[k]!;
        const yt = yTops[k]!;
        const yb = yBots[k]!;
        if (yb - yt < 0.75) continue;
        ctx.moveTo(x, yt);
        ctx.lineTo(x, yb);
        if (capHalf > 0) {
          ctx.moveTo(x - capHalf, yt);
          ctx.lineTo(x + capHalf, yt);
          ctx.moveTo(x - capHalf, yb);
          ctx.lineTo(x + capHalf, yb);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Crisp center midpoint polyline on top
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.65;
    ctx.beginPath();
    for (let k = 0; k < count; k++) {
      if (k === 0) ctx.moveTo(xs[k]!, yMids[k]!);
      else ctx.lineTo(xs[k]!, yMids[k]!);
    }
    ctx.stroke();
    return;
  }

  const rawSamples = channel.samples;
  const n = rawSamples.length;
  if (n === 0) return;
  const denom = Math.max(1, n - 1);
  const startIdx = Math.max(0, Math.floor(view.x.lo * denom) - 1);
  const endIdx = Math.min(n, Math.ceil(view.x.hi * denom) + 2);
  const isFloat = rawSamples instanceof Float32Array;
  let visible: SampleArray;
  if (viewMode === "smooth") {
    const padStart = Math.max(0, startIdx - 3);
    const padEnd = Math.min(n, endIdx + 3);
    const smoothedWindow = isFloat
      ? smoothFloatSamples(rawSamples.subarray(padStart, padEnd), 3)
      : smoothSamples(rawSamples.subarray(padStart, padEnd), 3);
    visible = smoothedWindow.subarray(startIdx - padStart, endIdx - padStart);
  } else {
    visible = rawSamples.subarray(startIdx, endIdx);
  }
  if (visible.length === 0) return;

  const pixelCols = Math.max(1, Math.floor(rect.width));

  if (viewMode === "phosphor") {
    const pw = Math.max(1, Math.floor(rect.width));
    const ph = Math.max(1, Math.floor(rect.height));
    const density = isFloat
      ? buildPhosphorDensityFloat(rawSamples, screenByteToUnitY, view, pw, ph)
      : buildPhosphorDensity(rawSamples, view, pw, ph);
    if (density.maxCount > 0) {
      const rgba = shadePhosphorRgba(density, rgb);
      const off = getSharedPhosphorCanvas(pw, ph);
      const offCtx = off.getContext("2d");
      if (offCtx) {
        const img = offCtx.createImageData(pw, ph);
        img.data.set(rgba);
        offCtx.putImageData(img, 0, 0);
        ctx.drawImage(off, rect.left, rect.top, rect.width, rect.height);
      }
    }
    return;
  }

  if (viewMode === "sinc" && visible.length < pixelCols) {
    const curve = isFloat
      ? interpolateSincFloatCurve(rawSamples, view.x.lo, view.x.hi, pixelCols, 7)
      : interpolateSincCurve(rawSamples, view.x.lo, view.x.hi, pixelCols, 7);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < curve.length; i++) {
      const x = rect.left + (i / Math.max(1, curve.length - 1)) * rect.width;
      const y = mapY(curve[i] ?? 127);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Subtle dots at actual sample locations when zoomed way in
    if (visible.length <= 80) {
      for (let i = 0; i < visible.length; i++) {
        const x = mapX((startIdx + i) / denom);
        const y = mapY(visible[i] ?? 127);
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  if (viewMode === "dot") {
    const dotSize = visible.length <= pixelCols / 2 ? 2.5 : 1.5;
    if (visible.length <= pixelCols) {
      for (let i = 0; i < visible.length; i++) {
        const x = mapX((startIdx + i) / denom);
        const y = mapY(visible[i] ?? 127);
        ctx.fillRect(x - dotSize / 2, y - dotSize / 2, dotSize, dotSize);
      }
    } else if (visible instanceof Float32Array) {
      const spans = columnSpansFloat(visible, pixelCols);
      for (let c = 0; c < spans.length; c++) {
        const span = spans[c];
        if (!span) continue;
        const x = mapX((startIdx + (span.start + span.end) / 2) / denom);
        const yMin = mapY(span.min);
        const yMax = mapY(span.max);
        ctx.fillRect(x - dotSize / 2, yMin - dotSize / 2, dotSize, dotSize);
        if (Math.abs(yMax - yMin) >= 0.75) {
          ctx.fillRect(x - dotSize / 2, yMax - dotSize / 2, dotSize, dotSize);
        }
      }
    } else {
      const spans = columnSpans(visible, pixelCols);
      for (let c = 0; c < spans.length; c++) {
        const span = spans[c];
        if (!span) continue;
        const x = mapX((startIdx + (span.start + span.end) / 2) / denom);
        const vals = distinctValues(visible, span.start, span.end);
        for (const v of vals) {
          const y = mapY(v);
          ctx.fillRect(x - dotSize / 2, y - dotSize / 2, dotSize, dotSize);
        }
      }
    }
    return;
  }

  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (visible.length <= pixelCols) {
    for (let i = 0; i < visible.length; i++) {
      const x = mapX((startIdx + i) / denom);
      const y = mapY(visible[i] ?? 127);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  } else {
    const spans =
      visible instanceof Float32Array
        ? columnSpansFloat(visible, pixelCols)
        : columnSpans(visible, pixelCols);
    let started = false;
    for (let c = 0; c < spans.length; c++) {
      const span = spans[c];
      if (!span) continue;
      const x = mapX((startIdx + (span.start + span.end) / 2) / denom);
      const yA = mapY(span.rising ? span.min : span.max);
      const yB = mapY(span.rising ? span.max : span.min);
      if (!started) {
        ctx.moveTo(x, yA);
        started = true;
      } else {
        ctx.lineTo(x, yA);
      }
      if (yB !== yA) {
        ctx.lineTo(x, yB);
      }
    }
  }
  ctx.stroke();
}

function drawMathTrace(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  mathTrace: ComputedMathTrace,
  view: PlotView,
  viewMode: ViewMode,
  color: string,
  rgb: readonly [number, number, number],
): void {
  const samples =
    viewMode === "smooth" ? smoothFloatSamples(mathTrace.samples, 3) : mathTrace.samples;
  const n = samples.length;
  if (n === 0) return;

  const { scalePerDiv, offset } = mathTrace;
  const mapX = (u: number): number => rect.left + axisToScreen(view.x, u) * rect.width;
  const mapY = (val: number): number =>
    rect.top + axisToScreen(view.y, mathValueToUnitY(val, scalePerDiv, offset)) * rect.height;

  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  const denom = Math.max(1, n - 1);
  const startIdx = Math.max(0, Math.floor(view.x.lo * denom) - 1);
  const endIdx = Math.min(n, Math.ceil(view.x.hi * denom) + 2);
  const visible = samples.subarray(startIdx, endIdx);
  if (visible.length === 0) return;

  const pixelCols = Math.max(1, Math.floor(rect.width));

  if (viewMode === "phosphor") {
    const pw = Math.max(1, Math.floor(rect.width));
    const ph = Math.max(1, Math.floor(rect.height));
    const density = buildPhosphorDensityFloat(
      samples,
      (v) => mathValueToUnitY(v, scalePerDiv, offset),
      view,
      pw,
      ph,
    );
    if (density.maxCount > 0) {
      const rgba = shadePhosphorRgba(density, rgb);
      const off = getSharedPhosphorCanvas(pw, ph);
      const offCtx = off.getContext("2d");
      if (offCtx) {
        const img = offCtx.createImageData(pw, ph);
        img.data.set(rgba);
        offCtx.putImageData(img, 0, 0);
        ctx.drawImage(off, rect.left, rect.top, rect.width, rect.height);
      }
    }
    return;
  }

  if (viewMode === "sinc" && visible.length < pixelCols) {
    const curve = interpolateSincFloatCurve(samples, view.x.lo, view.x.hi, pixelCols, 7);
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    for (let i = 0; i < curve.length; i++) {
      const x = rect.left + (i / Math.max(1, curve.length - 1)) * rect.width;
      const y = mapY(curve[i] ?? 0);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    if (visible.length <= 80) {
      for (let i = 0; i < visible.length; i++) {
        const x = mapX((startIdx + i) / denom);
        const y = mapY(visible[i] ?? 0);
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  if (viewMode === "dot") {
    const dotSize = visible.length <= pixelCols / 2 ? 2.5 : 1.5;
    if (visible.length <= pixelCols) {
      for (let i = 0; i < visible.length; i++) {
        const x = mapX((startIdx + i) / denom);
        const y = mapY(visible[i] ?? 0);
        ctx.fillRect(x - dotSize / 2, y - dotSize / 2, dotSize, dotSize);
      }
    } else {
      const spans = columnSpansFloat(visible, pixelCols);
      for (let c = 0; c < spans.length; c++) {
        const span = spans[c];
        if (!span) continue;
        const x = mapX((startIdx + (span.start + span.end) / 2) / denom);
        const yMin = mapY(span.min);
        const yMax = mapY(span.max);
        ctx.fillRect(x - dotSize / 2, yMin - dotSize / 2, dotSize, dotSize);
        if (Math.abs(yMax - yMin) >= 1) {
          ctx.fillRect(x - dotSize / 2, yMax - dotSize / 2, dotSize, dotSize);
        }
      }
    }
    return;
  }

  ctx.lineWidth = 1.65;
  ctx.beginPath();
  if (visible.length <= pixelCols) {
    for (let i = 0; i < visible.length; i++) {
      const x = mapX((startIdx + i) / denom);
      const y = mapY(visible[i] ?? 0);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  } else {
    const spans = columnSpansFloat(visible, pixelCols);
    let started = false;
    for (let c = 0; c < spans.length; c++) {
      const span = spans[c];
      if (!span) continue;
      const x = mapX((startIdx + (span.start + span.end) / 2) / denom);
      const yA = mapY(span.rising ? span.min : span.max);
      const yB = mapY(span.rising ? span.max : span.min);
      if (!started) {
        ctx.moveTo(x, yA);
        started = true;
      } else {
        ctx.lineTo(x, yA);
      }
      if (yB !== yA) {
        ctx.lineTo(x, yB);
      }
    }
  }
  ctx.stroke();
}

function protocolBubbleStyle(
  kind: DecodedItemKind,
  theme: "dark" | "light",
): { fill: string; stroke: string; text: string } {
  const dark = theme === "dark";
  switch (kind) {
    case "start":
      return dark
        ? { fill: "rgba(16, 185, 129, 0.28)", stroke: "#34d399", text: "#a7f3d0" }
        : { fill: "rgba(16, 185, 129, 0.18)", stroke: "#059669", text: "#065f46" };
    case "stop":
      return dark
        ? { fill: "rgba(239, 68, 68, 0.28)", stroke: "#f87171", text: "#fecaca" }
        : { fill: "rgba(239, 68, 68, 0.16)", stroke: "#dc2626", text: "#991b1b" };
    case "addr":
      return dark
        ? { fill: "rgba(59, 130, 246, 0.30)", stroke: "#60a5fa", text: "#dbeafe" }
        : { fill: "rgba(37, 99, 235, 0.16)", stroke: "#2563eb", text: "#1e3a8a" };
    case "nack":
    case "error":
      return dark
        ? { fill: "rgba(245, 158, 11, 0.30)", stroke: "#fbbf24", text: "#fef3c7" }
        : { fill: "rgba(217, 119, 6, 0.18)", stroke: "#d97706", text: "#78350f" };
    case "pwm":
      return dark
        ? { fill: "rgba(168, 85, 247, 0.28)", stroke: "#c084fc", text: "#f3e8ff" }
        : { fill: "rgba(124, 58, 237, 0.15)", stroke: "#7c3aed", text: "#4c1d95" };
    default:
      return dark
        ? { fill: "rgba(6, 182, 212, 0.26)", stroke: "#22d3ee", text: "#cffafe" }
        : { fill: "rgba(2, 132, 199, 0.15)", stroke: "#0284c7", text: "#0c4a6e" };
  }
}

function drawProtocolOverlay(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  result: ProtocolDecodeResult,
  scale: ResolvedScale,
  view: PlotView,
  showCh1: boolean,
  showCh2: boolean,
  theme: "dark" | "light",
  ch1Color: string,
  ch2Color: string,
  fontScale: number,
): void {
  // Subtle dotted threshold reference line(s)
  const drawThresholdLine = (thrV: number | null, visible: boolean, vDiv: number, vOff: number, color: string) => {
    if (thrV === null || !visible || vDiv <= 0) return;
    const unitY = 0.5 - (thrV - vOff) / (VERTICAL_DIVS * vDiv);
    const sy = axisToScreen(view.y, unitY);
    if (sy < 0 || sy > 1) return;
    const py = Math.round(rect.top + sy * rect.height) + 0.5;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(rect.left, py);
    ctx.lineTo(rect.right, py);
    ctx.stroke();
    ctx.restore();
  };

  drawThresholdLine(result.thresholdCh1V, showCh1, scale.vPerDivCh1, scale.vOffCh1, ch1Color);
  drawThresholdLine(result.thresholdCh2V, showCh2, scale.vPerDivCh2, scale.vOffCh2, ch2Color);

  if (result.items.length === 0) return;

  // Hexagonal logic-analyzer packet bubble lane near top of plot (below X1/X2 cursor pills)
  const laneTop = rect.top + Math.round(22 * fontScale);
  const laneH = Math.round(20 * fontScale);
  const laneMidY = laneTop + laneH / 2;
  const swatchSize = Math.round(10 * fontScale);
  const swatchGap = Math.round(4 * fontScale);

  ctx.save();
  ctx.font = monoFont(10.5, fontScale, 600);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const item of result.items) {
    if (item.endUnitX < view.x.lo || item.startUnitX > view.x.hi) continue;
    let x0 = rect.left + axisToScreen(view.x, item.startUnitX) * rect.width;
    let x1 = rect.left + axisToScreen(view.x, item.endUnitX) * rect.width;
    if (item.kind === "start" || item.kind === "stop") {
      const cx = (x0 + x1) / 2;
      const minW = 16;
      if (x1 - x0 < minW) {
        x0 = cx - minW / 2;
        x1 = cx + minW / 2;
      }
    }

    const clampedX0 = Math.max(rect.left - 8, x0);
    const clampedX1 = Math.min(rect.right + 8, Math.max(clampedX0 + 2, x1));
    const w = clampedX1 - clampedX0;
    const style = protocolBubbleStyle(item.kind === "data" && item.direction === "request" ? "addr" : item.kind, theme);
    const tip = item.direction ? Math.min(7 * fontScale, w * 0.28) : Math.min(4.5, w * 0.22);
    const leftTip = item.direction === "request" ? 0 : tip;
    const rightTip = item.direction === "response" ? 0 : tip;

    ctx.fillStyle = style.fill;
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = 1.1;

    if (w >= 12) {
      ctx.beginPath();
      ctx.moveTo(clampedX0 + leftTip, laneTop);
      ctx.lineTo(clampedX1 - rightTip, laneTop);
      ctx.lineTo(clampedX1, laneMidY);
      ctx.lineTo(clampedX1 - rightTip, laneTop + laneH);
      ctx.lineTo(clampedX0 + leftTip, laneTop + laneH);
      ctx.lineTo(clampedX0, laneMidY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(clampedX0, laneTop + 1, Math.max(1.5, w), laneH - 2);
    }

    // Keep pixel colors visible even when the hex labels are too wide.
    const visX0 = Math.max(rect.left, clampedX0 + (w >= 12 && item.direction ? leftTip : 0));
    const visX1 = Math.min(rect.right, clampedX1 - (w >= 12 && item.direction ? rightTip : 0));
    const visW = visX1 - visX0;
    if (visW <= 0) continue;
    const textSpace = visW - (item.swatch ? swatchSize + swatchGap : 0);
    let text = "";
    if (textSpace >= 14) {
      if (ctx.measureText(item.label).width + 10 <= textSpace) text = item.label;
      else text = item.intermediateLabels?.find((label) => ctx.measureText(label).width + 8 <= textSpace)
        ?? (ctx.measureText(item.shortLabel).width + 6 <= textSpace ? item.shortLabel : "");
    }

    let textX = (visX0 + visX1) / 2;
    if (item.swatch) {
      const chipW = text ? swatchSize : Math.min(swatchSize * 1.5, visW >= 5 ? visW - 2 : Math.max(1, visW));
      let chipX = text
        ? textX - (ctx.measureText(text).width + chipW + swatchGap) / 2
        : textX - chipW / 2;
      if (chipW < 2) chipX = Math.floor(chipX);
      const chipY = laneMidY - swatchSize / 2;
      ctx.fillStyle = item.swatch;
      ctx.fillRect(chipX, chipY, chipW, swatchSize);
      if (chipW >= 4) {
        ctx.strokeStyle = theme === "dark" ? "#a3adba" : "#596474";
        ctx.lineWidth = 1;
        ctx.strokeRect(chipX, chipY, chipW, swatchSize);
      }
      textX += (chipW + swatchGap) / 2;
    }
    if (text) {
      ctx.fillStyle = style.text;
      ctx.fillText(text, textX, laneMidY + 0.5);
    }
  }
  ctx.restore();
}

export function renderScopeCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: ScopeRenderOptions,
  densityRenderer?: DensityRenderer,
): PlotRect {
  const { capture, scale, view, viewMode, showCh1, showCh2, showScales } = opts;
  const envelopeStyle = opts.envelopeStyle ?? "band";
  const theme = opts.theme ?? "dark";
  const fs = normalizeCanvasFontScale(opts.fontScale);
  const mathTraces = opts.mathTraces ?? [];
  const pal = getScopePalette(theme, opts.ch1Color, opts.ch2Color, opts.mathColor);
  const rect = computePlotRect(width, height, showScales, fs);
  const density: DensityRenderOptions | undefined = opts.ytDensity ? {
    bins: densityBinCount(rect.width, opts.densityXResolution),
    center: opts.densityCenter ?? "median",
    areas: opts.densityAreas ?? true,
  } : undefined;

  // Outer background
  ctx.fillStyle = pal.outerBg;
  ctx.fillRect(0, 0, width, height);

  // Plot screen background
  ctx.fillStyle = pal.screenBg;
  ctx.fillRect(rect.left, rect.top, rect.width, rect.height);

  // 12x8 graticule grid
  ctx.lineWidth = 1;
  ctx.strokeStyle = pal.grid;
  ctx.beginPath();
  for (let i = 0; i <= HORIZONTAL_DIVS; i++) {
    const x = Math.round(rect.left + (i / HORIZONTAL_DIVS) * rect.width) + 0.5;
    ctx.moveTo(x, rect.top);
    ctx.lineTo(x, rect.bottom);
  }
  for (let j = 0; j <= VERTICAL_DIVS; j++) {
    const y = Math.round(rect.top + (j / VERTICAL_DIVS) * rect.height) + 0.5;
    ctx.moveTo(rect.left, y);
    ctx.lineTo(rect.right, y);
  }
  ctx.stroke();

  // Center axes
  const midX = Math.round(rect.left + rect.width / 2) + 0.5;
  const midY = Math.round(rect.top + rect.height / 2) + 0.5;
  ctx.strokeStyle = pal.centerAxis;
  ctx.beginPath();
  ctx.moveTo(midX, rect.top);
  ctx.lineTo(midX, rect.bottom);
  ctx.moveTo(rect.left, midY);
  ctx.lineTo(rect.right, midY);
  ctx.stroke();

  // Subtle sub-division ticks along center axes
  ctx.strokeStyle = pal.ticks;
  ctx.beginPath();
  for (let i = 1; i < HORIZONTAL_DIVS * 5; i++) {
    const x = rect.left + (i / (HORIZONTAL_DIVS * 5)) * rect.width;
    ctx.moveTo(x, midY - 3);
    ctx.lineTo(x, midY + 3);
  }
  for (let j = 1; j < VERTICAL_DIVS * 5; j++) {
    const y = rect.top + (j / (VERTICAL_DIVS * 5)) * rect.height;
    ctx.moveTo(midX - 3, y);
    ctx.lineTo(midX + 3, y);
  }
  ctx.stroke();

  // Clipped interior: ADC boundary lines, traces, cursors
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.left, rect.top, rect.width, rect.height);
  ctx.clip();

  // Orange screen boundary lines when zoomed out past 200-px screen window
  if (view.y.lo < 0 || view.y.hi > 1) {
    ctx.strokeStyle = "#f97316";
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    for (const bound of [0, 1]) {
      const y = rect.top + axisToScreen(view.y, bound) * rect.height;
      ctx.beginPath();
      ctx.moveTo(rect.left, y);
      ctx.lineTo(rect.right, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Traces (CH2 underneath CH1)
  const ro = opts.remoteOverlay ?? null;
  const ch1ShiftPx = ro?.ch1ShiftPx ?? 0;
  const ch2ShiftPx = ro?.ch2ShiftPx ?? 0;
  const ch1View = shiftViewY(view, ch1ShiftPx);
  const ch2View = shiftViewY(view, ch2ShiftPx);
  const effVOffCh1 = scale.vOffCh1 - (ch1ShiftPx / PIXELS_PER_DIV) * scale.vPerDivCh1;
  const effVOffCh2 = scale.vOffCh2 - (ch2ShiftPx / PIXELS_PER_DIV) * scale.vPerDivCh2;
  const primary = capture?.ch1 && showCh1 ? 1 : capture?.ch2 && showCh2 ? 2 : null;
  const effScale =
    ch1ShiftPx !== 0 || ch2ShiftPx !== 0
      ? { ...scale, vOffCh1: effVOffCh1, vOffCh2: effVOffCh2 }
      : scale;

  const ytPersist =
    opts.persistence && opts.persistence.plotMode === "yt" && opts.persistence.frameCount >= 2
      ? opts.persistence
      : null;

  if (capture) {
    // Request both channels together, then draw their layers in trace order.
    const traces: DensityTrace[] = [];
    const channels = [
      { channel: 2, source: showCh2 && capture.ch2, rawSource: showCh2 ? opts.rawCapture?.ch2 : null, plane: ytPersist?.ch2, view: ch2View, color: pal.ch2, rgb: pal.ch2Rgb },
      { channel: 1, source: showCh1 && capture.ch1, rawSource: showCh1 ? opts.rawCapture?.ch1 : null, plane: ytPersist?.ch1, view: ch1View, color: pal.ch1, rgb: pal.ch1Rgb },
    ] as const;
    const layers = channels.map(({ channel, source, rawSource, plane, view, color, rgb }) => {
      const slice = source && !plane ? getSlice(source, capture, opts.useVisibleSlice) : null;
      const eligible = density && slice?.kind === "raw" && slice.samples instanceof Uint8Array && isSampleDensityEligible(slice.samples.length, view.x, density.bins);
      if (eligible && slice.kind === "raw" && slice.samples instanceof Uint8Array) {
        traces.push({ channel, samples: slice.samples, view, rgb });
      }
      return { channel, slice, rawSource, plane: source && plane, view, color, rgb, eligible };
    });
    const images = density && densityRenderer?.request({
      ...density, ...rect, dpr: ctx.getTransform().a, theme, traces,
    });
    for (const { channel, slice, rawSource, plane, view, color, rgb, eligible } of layers) {
      if (plane && ytPersist) {
        drawPersistenceYtPlane(ctx, rect, plane, view, rgb, ytPersist.mode, theme);
        continue;
      }
      if (!slice) continue;
      if (opts.showRawGhost && opts.rawCapture && rawSource && rawSource.kind === "raw" && slice.kind === "raw") {
        const rawSlice = getSlice(rawSource, opts.rawCapture, opts.useVisibleSlice);
        if (rawSlice.kind === "raw" && rawSlice.samples !== slice.samples) {
          ctx.save();
          ctx.globalAlpha *= theme === "light" ? 0.30 : 0.25;
          drawTrace(ctx, rect, rawSlice, view, "line", envelopeStyle, color, rgb);
          ctx.restore();
        }
      }
      if (eligible && images !== undefined) {
        const image = images?.[channel];
        const preview = () => {
          // Only the uncovered part of this channel needs a dim Line preview.
          ctx.save();
          ctx.globalAlpha *= density?.areas ? 0.55 : 0.22;
          drawTrace(ctx, rect, slice, view, "line", envelopeStyle, color, rgb);
          ctx.restore();
        };
        if (image) drawDensityImage(ctx, rect, image, preview);
        else preview();
        continue;
      }
      if (eligible && density && slice.kind === "raw" && slice.samples instanceof Uint8Array &&
          drawSampleDensity(ctx, channel, rect, slice.samples, view, rgb, density, theme)) continue;
      drawTrace(ctx, rect, slice, view, density ? "line" : viewMode, envelopeStyle, color, rgb);
    }
    for (const mt of mathTraces) {
      const mc = resolveMathTraceColor(mt.color, mt.slotIndex, theme);
      drawMathTrace(ctx, rect, mt, view, density ? "line" : viewMode, mc.hex, mc.rgb);
    }
  }

  // Protocol decoder threshold lines & packet bubbles
  if (opts.protocolResult) {
    drawProtocolOverlay(
      ctx,
      rect,
      opts.protocolResult,
      effScale,
      view,
      showCh1,
      showCh2,
      theme,
      pal.ch1,
      pal.ch2,
      fs,
    );
  }

  // Green read-only device cursors (from scopeState)
  const st = capture?.scopeState ?? null;
  const trigSrcNum: 0 | 1 = ro
    ? ro.trigSource
    : st?.triggerSource === "CH2"
      ? 1
      : 0;
  const trigColor = trigSrcNum === 1 ? pal.ch2 : pal.ch1;
  const trigUnitX = captureTriggerUnitX(capture, scale, opts.useVisibleSlice);
  const timeZeroUnitX = resolveTimeZeroUnitX(
    capture,
    scale,
    opts.useVisibleSlice,
    opts.timeZeroMode ?? "trigger",
  );
  const trigScreenX = trigUnitX !== null ? axisToScreen(view.x, trigUnitX) : null;

  if (trigScreenX !== null && trigScreenX >= 0 && trigScreenX <= 1) {
    const tx = Math.round(rect.left + trigScreenX * rect.width) + 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.left, rect.top, rect.width, rect.height);
    ctx.clip();
    ctx.strokeStyle = trigColor;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.28;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(tx, rect.top);
    ctx.lineTo(tx, rect.bottom);
    ctx.stroke();
    ctx.restore();
  }

  if (st) {
    ctx.strokeStyle = pal.deviceCursor;
    ctx.fillStyle = pal.deviceCursor;
    ctx.lineWidth = 1;
    ctx.font = monoFont(11, fs);

    if (opts.showDeviceX && st.cursorsXEnable) {
      ctx.setLineDash([3, 3]);
      for (const frac of [st.cursorX1Frac, st.cursorX2Frac]) {
        const sx = axisToScreen(view.x, frac);
        if (sx < 0 || sx > 1) continue;
        const x = Math.round(rect.left + sx * rect.width) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, rect.top);
        ctx.lineTo(x, rect.bottom);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    if (opts.showDeviceY && st.cursorsYEnable) {
      ctx.setLineDash([3, 3]);
      for (const frac of [st.cursorY1Frac, st.cursorY2Frac]) {
        // Device cursor Y frac is in 0..256 ADC coords; convert to unit Y
        const unitY = screenByteToUnitY(frac * 256);
        const sy = axisToScreen(view.y, unitY);
        if (sy < 0 || sy > 1) continue;
        const y = Math.round(rect.top + sy * rect.height) + 0.5;
        ctx.beginPath();
        ctx.moveTo(rect.left, y);
        ctx.lineTo(rect.right, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }

  // Pink interactive measurement cursors
  const { cursors, hoveredCursor } = opts;
  const totalTimeS = captureTimeSpanS(capture, scale);

  if (cursors.xEnabled) {
    const sx1 = axisToScreen(view.x, cursors.x1);
    const sx2 = axisToScreen(view.x, cursors.x2);
    const x1 = rect.left + sx1 * rect.width;
    const x2 = rect.left + sx2 * rect.width;
    ctx.fillStyle = pal.cursorFill;
    ctx.fillRect(Math.min(x1, x2), rect.top, Math.abs(x2 - x1), rect.height);

    for (const [which, label, sx, px, unitX] of [
      ["x1", "X1", sx1, x1, cursors.x1],
      ["x2", "X2", sx2, x2, cursors.x2],
    ] as const) {
      if (sx < 0 || sx > 1) continue;
      const active = hoveredCursor?.xWhich === which;
      ctx.strokeStyle = active ? pal.cursorActive : pal.cursor;
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.setLineDash(active ? [] : [6, 4]);
      const snappedX = Math.round(px) + 0.5;
      ctx.beginPath();
      ctx.moveTo(snappedX, rect.top);
      ctx.lineTo(snappedX, rect.bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      // Top grab handle pill
      ctx.font = monoFont(10, fs, 600);
      const tag = `${label} ${formatTime(captureTimeAtUnitX(capture, scale, unitX, timeZeroUnitX))}`;
      const pillH = Math.round(15 * fs);
      const tw = ctx.measureText(tag).width + Math.round(8 * fs);
      const hx = Math.max(rect.left + 2, Math.min(rect.right - tw - 2, px - tw / 2));
      ctx.fillStyle = active ? pal.cursorActive : pal.cursor;
      ctx.beginPath();
      ctx.roundRect(hx, rect.top + 2, tw, pillH, 3);
      ctx.fill();
      ctx.fillStyle = pal.cursorText;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, hx + tw / 2, rect.top + 2 + pillH / 2 + 0.5);

      // Trace intersection markers on CH1 / CH2
      const measCap = opts.measurementCapture ?? capture;
      if (measCap) {
        const drawMarker = (
          ch: WaveformChannel | null,
          visible: boolean,
          vDiv: number,
          vOff: number,
          chView: PlotView,
          fill: string,
        ): void => {
          if (!visible || !ch) return;
          const pt = sampleChannelAtUnitX(measCap, ch, unitX, opts.useVisibleSlice, vDiv, vOff);
          if (!pt) return;
          const sy = axisToScreen(chView.y, screenByteToUnitY(pt.screenByte));
          if (sy < 0 || sy > 1) return;
          const py = rect.top + sy * rect.height;
          ctx.fillStyle = fill;
          ctx.strokeStyle = pal.markerStroke;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(px, py, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        };
        drawMarker(measCap.ch2, showCh2, scale.vPerDivCh2, scale.vOffCh2, ch2View, pal.ch2);
        drawMarker(measCap.ch1, showCh1, scale.vPerDivCh1, scale.vOffCh1, ch1View, pal.ch1);
        for (const mt of mathTraces) {
          const mpt = sampleMathAtUnitX(mt, unitX);
          if (!mpt) continue;
          const sy = axisToScreen(view.y, mpt.unitY);
          if (sy < 0 || sy > 1) continue;
          const py = rect.top + sy * rect.height;
          const mc = resolveMathTraceColor(mt.color, mt.slotIndex, theme);
          ctx.fillStyle = mc.hex;
          ctx.strokeStyle = pal.markerStroke;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(px, py, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  }

  if (cursors.yEnabled) {
    const sy1 = axisToScreen(view.y, cursors.y1);
    const sy2 = axisToScreen(view.y, cursors.y2);
    const y1 = rect.top + sy1 * rect.height;
    const y2 = rect.top + sy2 * rect.height;
    ctx.fillStyle = pal.cursorFill;
    ctx.fillRect(rect.left, Math.min(y1, y2), rect.width, Math.abs(y2 - y1));

    for (const [which, label, sy, py, unitY] of [
      ["y1", "Y1", sy1, y1, cursors.y1],
      ["y2", "Y2", sy2, y2, cursors.y2],
    ] as const) {
      if (sy < 0 || sy > 1) continue;
      const active = hoveredCursor?.yWhich === which;
      ctx.strokeStyle = active ? pal.cursorActive : pal.cursor;
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.setLineDash(active ? [] : [6, 4]);
      const snappedY = Math.round(py) + 0.5;
      ctx.beginPath();
      ctx.moveTo(rect.left, snappedY);
      ctx.lineTo(rect.right, snappedY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Left grab handle pill
      ctx.font = monoFont(10, fs, 600);
      const v = primary === 2
        ? unitYToVolts(unitY, scale.vPerDivCh2, effVOffCh2)
        : unitYToVolts(unitY, scale.vPerDivCh1, effVOffCh1);
      const tag = `${label} ${formatVolts(v)}`;
      const pillH = Math.round(15 * fs);
      const tw = ctx.measureText(tag).width + Math.round(8 * fs);
      const hy = Math.max(rect.top + 2, Math.min(rect.bottom - pillH - 2, py - pillH / 2));
      ctx.fillStyle = active ? pal.cursorActive : pal.cursor;
      ctx.beginPath();
      ctx.roundRect(rect.left + 2, hy, tw, pillH, 3);
      ctx.fill();
      ctx.fillStyle = pal.cursorText;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, rect.left + 6, hy + pillH / 2 + 0.5);
    }
  }

  // Hover probe guide & trace intersection dots (Y-T)
  let ytHoverTooltip: { anchorX: number; anchorY: number; header: string; rows: HoverProbeRow[] } | null = null;
  if (capture && opts.hoverProbe) {
    const probeSx = Math.max(0, Math.min(1, opts.hoverProbe.sx));
    const probeSy = Math.max(0, Math.min(1, opts.hoverProbe.sy));
    const unitX = axisToData(view.x, probeSx);
    if (unitX >= 0 && unitX <= 1) {
      const px = rect.left + probeSx * rect.width;
      const py = rect.top + probeSy * rect.height;
      const snappedX = Math.round(px) + 0.5;
      ctx.strokeStyle = pal.probeGuide;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(snappedX, rect.top);
      ctx.lineTo(snappedX, rect.bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      const rows: HoverProbeRow[] = [];
      const screenCodeToVolts = (
        ch: WaveformChannel,
        screenCode: number,
        vDiv: number,
        vOff: number,
      ): number => sampleCodeToVolts(ch, ch.calibration ? 255 - screenCode : screenCode, vDiv, vOff);

      const drawProbeDot = (
        label: string,
        ch: WaveformChannel | null,
        visible: boolean,
        vDiv: number,
        vOff: number,
        chView: PlotView,
        color: string,
      ): void => {
        if (!visible || !ch) return;
        const slice = density && !ytPersist ? getSlice(ch, capture, opts.useVisibleSlice) : null;
        if (
          density &&
          slice?.kind === "raw" &&
          slice.samples instanceof Uint8Array &&
          isSampleDensityEligible(slice.samples.length, chView.x, density.bins)
        ) {
          const col = sampleDensityColumnAtScreenX(
            slice.samples,
            chView.x,
            density.bins,
            probeSx,
            density.center,
          );
          if (!col) return;
          let dotScreenCode: number;
          if (density.center !== "off" && col.centerCode !== null) {
            const centerTag =
              density.center === "median"
                ? "med"
                : density.center === "average"
                  ? "avg"
                  : "mode";
            rows.push({
              label: `${label} (${centerTag})`,
              value: formatVolts(screenCodeToVolts(ch, col.centerCode, vDiv, vOff)),
              color,
            });
            dotScreenCode = col.centerCode;
          } else {
            const v1 = screenCodeToVolts(ch, col.minCode, vDiv, vOff);
            const v2 = screenCodeToVolts(ch, col.maxCode, vDiv, vOff);
            const loV = Math.min(v1, v2);
            const hiV = Math.max(v1, v2);
            rows.push({
              label,
              value:
                Math.abs(hiV - loV) > 1e-6
                  ? `${formatVolts(loV)} … ${formatVolts(hiV)}`
                  : formatVolts(loV),
              color,
            });
            dotScreenCode = (col.minCode + col.maxCode) / 2;
          }
          const sy = axisToScreen(chView.y, screenByteToUnitY(dotScreenCode));
          if (sy < 0 || sy > 1) return;
          const dotY = rect.top + sy * rect.height;
          ctx.fillStyle = color;
          ctx.strokeStyle = pal.markerStroke;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(px, dotY, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          return;
        }

        const measCap = opts.measurementCapture ?? capture;
        const measCh = label === "CH1" ? measCap.ch1 : measCap.ch2;
        const pt = sampleChannelAtUnitX(measCap, measCh, unitX, opts.useVisibleSlice, vDiv, vOff);
        if (!pt) return;
        const value =
          pt.minVolts !== undefined && pt.maxVolts !== undefined && Math.abs(pt.maxVolts - pt.minVolts) > 1e-6
            ? `${formatVolts(pt.minVolts)} … ${formatVolts(pt.maxVolts)}`
            : formatVolts(pt.volts);
        rows.push({ label, value, color });
        const sy = axisToScreen(chView.y, screenByteToUnitY(pt.screenByte));
        if (sy < 0 || sy > 1) return;
        const dotY = rect.top + sy * rect.height;
        ctx.fillStyle = color;
        ctx.strokeStyle = pal.markerStroke;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, dotY, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      };

      drawProbeDot("CH1", capture.ch1, showCh1, scale.vPerDivCh1, scale.vOffCh1, ch1View, pal.ch1);
      drawProbeDot("CH2", capture.ch2, showCh2, scale.vPerDivCh2, scale.vOffCh2, ch2View, pal.ch2);

      for (const mt of mathTraces) {
        const mpt = sampleMathAtUnitX(mt, unitX);
        if (!mpt) continue;
        const mc = resolveMathTraceColor(mt.color, mt.slotIndex, theme);
        rows.push({ label: mt.name, value: formatMathValue(mpt.value, mt.unit), color: mc.hex });
        const sy = axisToScreen(view.y, mpt.unitY);
        if (sy < 0 || sy > 1) continue;
        const dotY = rect.top + sy * rect.height;
        ctx.fillStyle = mc.hex;
        ctx.strokeStyle = pal.markerStroke;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, dotY, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      if (rows.length > 0) {
        ytHoverTooltip = {
          anchorX: px,
          anchorY: py,
          header: `t ${formatTime(captureTimeAtUnitX(capture, scale, unitX, timeZeroUnitX))}`,
          rows,
        };
      }
    }
  }

  ctx.restore();

  // Plot border
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(rect.left + 0.5, rect.top + 0.5, rect.width - 1, rect.height - 1);

  // Ground (0 V) handles on inside-left edge + Trigger level handle on inside-right edge
  const ch1OffPx =
    ro?.ch1OffsetPx ?? (capture?.ch1 ? (st?.ch1?.zeroVoltPixels ?? captureZeroOffsetPx(capture.ch1) ?? 0) + ch1ShiftPx : null);
  const ch2OffPx =
    ro?.ch2OffsetPx ?? (capture?.ch2 ? (st?.ch2?.zeroVoltPixels ?? captureZeroOffsetPx(capture.ch2) ?? 0) + ch2ShiftPx : null);
  const trigPx = (() => {
    if (ro?.trigLevelPx !== null && ro?.trigLevelPx !== undefined) {
      return ro.trigLevelPx;
    }
    if (!st) return null;
    const trigDiv = trigSrcNum === 1 ? scale.vPerDivCh2 : scale.vPerDivCh1;
    const trigOff = trigSrcNum === 1 ? effVOffCh2 : effVOffCh1;
    if (trigDiv <= 0) return null;
    return ((st.triggerLevelV - trigOff) / (VERTICAL_DIVS * trigDiv)) * SCREEN_HEIGHT_PX;
  })();

  const drawGuideLine = (y: number, color: string, label: string, alignRight: boolean): void => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.left, rect.top, rect.width, rect.height);
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 4]);
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(rect.left, Math.round(y) + 0.5);
    ctx.lineTo(rect.right, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    ctx.font = monoFont(10.5, fs, 600);
    const pillW = Math.ceil(ctx.measureText(label).width) + 10;
    const pillH = Math.round(16 * fs);
    const py = Math.max(rect.top + 3, Math.min(rect.bottom - pillH - 3, y - pillH / 2));
    const px = alignRight ? rect.right - pillW - 24 : rect.left + 24;
    ctx.fillStyle = pal.pillBg;
    ctx.fillRect(px, py, pillW, pillH);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, pillW - 1, pillH - 1);
    ctx.fillStyle = color;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, px + 5, py + pillH / 2 + 0.5);
    ctx.restore();
  };

  const drawLeftFlag = (
    y: number,
    color: string,
    text: string,
    xShift: number,
    active: boolean,
  ): void => {
    const x0 = rect.left + 1 + xShift;
    const w = 13;
    const tip = 5;
    const h = 13;
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x0, y - h / 2);
    ctx.lineTo(x0 + w, y - h / 2);
    ctx.lineTo(x0 + w + tip, y);
    ctx.lineTo(x0 + w, y + h / 2);
    ctx.lineTo(x0, y + h / 2);
    ctx.closePath();
    ctx.fill();
    if (active) {
      ctx.strokeStyle = pal.markerStroke;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.fillStyle = pal.cursorText;
    ctx.font = monoFont(9.5, Math.min(1.15, fs), 700);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x0 + w / 2, y + 0.5);
    ctx.restore();
  };

  const drawRightFlag = (y: number, color: string, text: string, active: boolean): void => {
    const x1 = rect.right - 1;
    const w = 13;
    const tip = 5;
    const h = 13;
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y - h / 2);
    ctx.lineTo(x1 - w, y - h / 2);
    ctx.lineTo(x1 - w - tip, y);
    ctx.lineTo(x1 - w, y + h / 2);
    ctx.lineTo(x1, y + h / 2);
    ctx.closePath();
    ctx.fill();
    if (active) {
      ctx.strokeStyle = pal.markerStroke;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.fillStyle = pal.cursorText;
    ctx.font = monoFont(9.5, Math.min(1.15, fs), 700);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x1 - w / 2, y + 0.5);
    ctx.restore();
  };

  const ch1ScreenY =
    showCh1 && ch1OffPx !== null ? axisToScreen(view.y, gridPxToUnitY(ch1OffPx)) : null;
  const ch2ScreenY =
    showCh2 && ch2OffPx !== null ? axisToScreen(view.y, gridPxToUnitY(ch2OffPx)) : null;
  const ch1Y =
    ch1ScreenY !== null && ch1ScreenY >= 0 && ch1ScreenY <= 1
      ? rect.top + ch1ScreenY * rect.height
      : null;
  const ch2Y =
    ch2ScreenY !== null && ch2ScreenY >= 0 && ch2ScreenY <= 1
      ? rect.top + ch2ScreenY * rect.height
      : null;
  const chOverlap = ch1Y !== null && ch2Y !== null && Math.abs(ch1Y - ch2Y) < 15;

  if (ch2Y !== null && ch2OffPx !== null) {
    const active = ro?.groundEditable && (ro.hoveredHandle === "ch2" || ro.draggingHandle === "ch2");
    const shift = chOverlap && ro?.draggingHandle !== "ch2" && ro?.hoveredHandle !== "ch2" ? 18 : 0;
    if (active) {
      const divs = ch2OffPx / PIXELS_PER_DIV;
      const localSuffix = ro?.localMode && ch2ShiftPx !== 0 ? " · local" : "";
      drawGuideLine(
        ch2Y,
        pal.ch2,
        `CH2 0V (${divs >= 0 ? "+" : ""}${divs.toFixed(2)} div${localSuffix})`,
        false,
      );
    }
    drawLeftFlag(ch2Y, pal.ch2, "2", shift, Boolean(active));
  }

  if (ch1Y !== null && ch1OffPx !== null) {
    const active = ro?.groundEditable && (ro.hoveredHandle === "ch1" || ro.draggingHandle === "ch1");
    const shift =
      chOverlap && (ro?.draggingHandle === "ch2" || ro?.hoveredHandle === "ch2") ? 18 : 0;
    if (active) {
      const divs = ch1OffPx / PIXELS_PER_DIV;
      const localSuffix = ro?.localMode && ch1ShiftPx !== 0 ? " · local" : "";
      drawGuideLine(
        ch1Y,
        pal.ch1,
        `CH1 0V (${divs >= 0 ? "+" : ""}${divs.toFixed(2)} div${localSuffix})`,
        false,
      );
    }
    drawLeftFlag(ch1Y, pal.ch1, "1", shift, Boolean(active));
  }

  if (trigPx !== null) {
    const sy = axisToScreen(view.y, gridPxToUnitY(trigPx));
    if (sy >= 0 && sy <= 1) {
      const ty = rect.top + sy * rect.height;
      const active = ro?.trigEditable && (ro.hoveredHandle === "trig" || ro.draggingHandle === "trig");
      if (active) {
        const trigDiv = trigSrcNum === 1 ? scale.vPerDivCh2 : scale.vPerDivCh1;
        const chOff = trigSrcNum === 1 ? (ch2OffPx ?? 0) : (ch1OffPx ?? 0);
        const trigV = ((trigPx - chOff) / PIXELS_PER_DIV) * trigDiv;
        drawGuideLine(ty, trigColor, `T: ${formatVolts(trigV)}`, true);
      }
      drawRightFlag(ty, trigColor, "T", Boolean(active));
    }
  }

  let trigOffscreenRightH = 0;
  if (trigScreenX !== null) {
    if (trigScreenX >= 0 && trigScreenX <= 1) {
      const tx = Math.max(rect.left + 8, Math.min(rect.right - 8, rect.left + trigScreenX * rect.width));
      const y0 = rect.top + 1;
      const w = 13;
      const h = 11;
      const tip = 5;
      ctx.save();
      ctx.fillStyle = trigColor;
      ctx.beginPath();
      ctx.moveTo(tx - w / 2, y0);
      ctx.lineTo(tx + w / 2, y0);
      ctx.lineTo(tx + w / 2, y0 + h);
      ctx.lineTo(tx, y0 + h + tip);
      ctx.lineTo(tx - w / 2, y0 + h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = pal.cursorText;
      ctx.font = monoFont(9.5, Math.min(1.15, fs), 700);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("T", tx, y0 + h / 2 + 0.5);
      ctx.restore();
    } else {
      const isLeft = trigScreenX < 0;
      const label = isLeft ? "◀ T" : "T ▶";
      const badgeFs = Math.min(1.15, fs);
      ctx.save();
      ctx.font = monoFont(9.5, badgeFs, 700);
      const pillW = Math.ceil(ctx.measureText(label).width) + 8;
      const pillH = Math.round(14 * badgeFs);
      const bx = isLeft ? rect.left + 4 : rect.right - pillW - 4;
      const by = rect.top + 4;
      ctx.fillStyle = trigColor;
      ctx.beginPath();
      ctx.roundRect(bx, by, pillW, pillH, 3);
      ctx.fill();
      ctx.fillStyle = pal.cursorText;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, bx + pillW / 2, by + pillH / 2 + 0.5);
      ctx.restore();
      if (!isLeft) trigOffscreenRightH = pillH + 4;
    }
  }

  // Optional axis scales
  if (showScales) {
    ctx.font = monoFont(11, fs);
    ctx.textBaseline = "middle";

    // CH1 Voltage labels (left)
    if (showCh1 && (!capture || capture.ch1)) {
      ctx.fillStyle = pal.ch1;
      ctx.textAlign = "right";
      for (let j = 0; j <= VERTICAL_DIVS; j += 2) {
        const sy = j / VERTICAL_DIVS;
        const unitY = axisToData(view.y, sy);
        const v = unitYToVolts(unitY, scale.vPerDivCh1, effVOffCh1);
        ctx.fillText(formatVolts(v), rect.left - 6, rect.top + sy * rect.height);
      }
    }

    // CH2 Voltage labels (right), or first Math channel scale when CH2 is hidden/absent
    const firstMath = mathTraces[0] ?? null;
    if (showCh2 && capture?.ch2) {
      ctx.fillStyle = pal.ch2;
      ctx.textAlign = "left";
      for (let j = 0; j <= VERTICAL_DIVS; j += 2) {
        const sy = j / VERTICAL_DIVS;
        const unitY = axisToData(view.y, sy);
        const v = unitYToVolts(unitY, scale.vPerDivCh2, effVOffCh2);
        ctx.fillText(formatVolts(v), rect.right + 6, rect.top + sy * rect.height);
      }
    } else if (firstMath) {
      const mc = resolveMathTraceColor(firstMath.color, firstMath.slotIndex, theme);
      ctx.fillStyle = mc.hex;
      ctx.textAlign = "left";
      for (let j = 0; j <= VERTICAL_DIVS; j += 2) {
        const sy = j / VERTICAL_DIVS;
        const unitY = axisToData(view.y, sy);
        const v = unitYToMathValue(unitY, firstMath.scalePerDiv, firstMath.offset);
        ctx.fillText(formatMathValue(v, firstMath.unit), rect.right + 6, rect.top + sy * rect.height);
      }
    }

    // Time labels (bottom)
    ctx.fillStyle = pal.timeLabel;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i <= HORIZONTAL_DIVS; i += 2) {
      const sx = i / HORIZONTAL_DIVS;
      const t = captureTimeAtUnitX(capture, scale, axisToData(view.x, sx), timeZeroUnitX);
      ctx.fillText(formatTime(t), rect.left + sx * rect.width, rect.bottom + 7);
    }
  }

  // Zoom indicator badge + Persistence badge (top-right inside plot)
  let topRightBadgeY = rect.top + 8 + trigOffscreenRightH;
  const topRightBadgeH = Math.round(20 * fs);
  if (!isUnitView(view)) {
    const parts: string[] = [];
    if (!isUnitAxis(view.x)) parts.push(`X ×${(1 / axisSpan(view.x)).toFixed(1)}`);
    if (!isUnitAxis(view.y)) parts.push(`Y ×${(1 / axisSpan(view.y)).toFixed(1)}`);
    const label = parts.join("  ");
    ctx.font = monoFont(11, fs, 600);
    const tw = ctx.measureText(label).width;
    const bx = rect.right - tw - 18;
    const by = topRightBadgeY;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.zoomBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, topRightBadgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.zoomText;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + topRightBadgeH / 2);
    topRightBadgeY += topRightBadgeH + 4;
  }

  if (ytPersist) {
    const modeTag = formatPersistenceShortLabel(ytPersist.mode);
    const label = `PERSIST ${modeTag} · ${ytPersist.frameCount} sweeps`;
    ctx.font = monoFont(11, fs, 600);
    const tw = ctx.measureText(label).width;
    const bx = rect.right - tw - 18;
    const by = topRightBadgeY;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.ch1;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, topRightBadgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.ch1;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + topRightBadgeH / 2);
    topRightBadgeY += topRightBadgeH + 4;
  }

  if (opts.eresBadge) {
    const label = opts.eresBadge;
    ctx.font = monoFont(11, fs, 600);
    const tw = ctx.measureText(label).width;
    const bx = rect.right - tw - 18;
    const by = topRightBadgeY;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.zoomBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, topRightBadgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.zoomText;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + topRightBadgeH / 2);
  }

  // Math channel legend & vertical scale badges (stacked bottom-left inside plot)
  if (mathTraces.length > 0) {
    ctx.font = monoFont(11, fs, 600);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const badgeH = Math.round(20 * fs);
    const rowStep = badgeH + 3;
    for (let idx = 0; idx < mathTraces.length; idx++) {
      const mt = mathTraces[idx]!;
      const mc = resolveMathTraceColor(mt.color, mt.slotIndex, theme);
      const scaleTag = `${formatMathValue(mt.scalePerDiv, mt.unit)}/div`;
      const syncTag = mt.scaleSyncTag ? ` (${mt.scaleSyncTag})` : "";
      const offTag =
        !mt.scaleSyncTag && Math.abs(mt.offset) >= 1e-9
          ? ` · off ${mt.offset > 0 ? "+" : ""}${formatMathValue(mt.offset, mt.unit)}`
          : "";
      const prefix = mathTraces.length === 1 ? "MATH" : mt.name;
      const label = `${prefix} ${mt.label} · ${scaleTag}${syncTag}${offTag}`;
      const tw = ctx.measureText(label).width;
      const bx = rect.left + 8;
      const by = rect.bottom - (badgeH + 8) - (mathTraces.length - 1 - idx) * rowStep;
      ctx.fillStyle = pal.pillBg;
      ctx.strokeStyle = mc.hex;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw + 12, badgeH, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = mc.hex;
      ctx.fillText(label, bx + 6, by + badgeH / 2);
    }
  }

  // Inline cursor delta pill in bottom-right inside plot (stays clear of top X1/X2 and left Y1/Y2 handles)
  if (cursors.xEnabled || cursors.yEnabled) {
    const lines: string[] = [];
    if (cursors.xEnabled) {
      const dt = Math.abs(cursors.x2 - cursors.x1) * totalTimeS;
      const freq = dt > 0 ? formatFreq(1 / dt) : "—";
      let xLine = `Δt ${formatTime(dt)} (${freq})`;
      const measCap = opts.measurementCapture ?? capture;
      if (measCap && primary) {
        const ch = primary === 1 ? measCap.ch1 : measCap.ch2;
        const vDiv = primary === 1 ? scale.vPerDivCh1 : scale.vPerDivCh2;
        const vOff = primary === 1 ? scale.vOffCh1 : scale.vOffCh2;
        const p1 = sampleChannelAtUnitX(
          measCap,
          ch,
          cursors.x1,
          opts.useVisibleSlice,
          vDiv,
          vOff,
        );
        const p2 = sampleChannelAtUnitX(
          measCap,
          ch,
          cursors.x2,
          opts.useVisibleSlice,
          vDiv,
          vOff,
        );
        if (p1 && p2) {
          xLine += ` · CH${primary} ΔV ${formatVolts(p2.volts - p1.volts)}`;
        }
      }
      for (const mt of mathTraces) {
        const mp1 = sampleMathAtUnitX(mt, cursors.x1);
        const mp2 = sampleMathAtUnitX(mt, cursors.x2);
        if (mp1 && mp2) {
          xLine += ` · ${mt.name} Δ ${formatMathValue(mp2.value - mp1.value, mt.unit)}`;
        }
      }
      lines.push(xLine);
    }
    if (cursors.yEnabled) {
      const dv1 = Math.abs(
        unitYToVolts(cursors.y2, scale.vPerDivCh1, scale.vOffCh1) -
          unitYToVolts(cursors.y1, scale.vPerDivCh1, scale.vOffCh1),
      );
      let yText = "Y";
      if (!capture?.timing || (capture.ch1 && showCh1)) yText += ` ΔV1 ${formatVolts(dv1)}`;
      if (capture?.ch2 && showCh2) {
        const dv2 = Math.abs(
          unitYToVolts(cursors.y2, scale.vPerDivCh2, scale.vOffCh2) -
            unitYToVolts(cursors.y1, scale.vPerDivCh2, scale.vOffCh2),
        );
        yText += `  ΔV2 ${formatVolts(dv2)}`;
      }
      for (const mt of mathTraces) {
        const dvm = Math.abs(
          unitYToMathValue(cursors.y2, mt.scalePerDiv, mt.offset) -
            unitYToMathValue(cursors.y1, mt.scalePerDiv, mt.offset),
        );
        yText += `  Δ${mt.name} ${formatMathValue(dvm, mt.unit)}`;
      }
      lines.push(yText);
    }
    ctx.font = monoFont(11, fs);
    const lineH = Math.round(16 * fs);
    let maxW = 0;
    for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
    const bw = maxW + 14;
    const bh = lines.length * lineH + 8;
    const bx = rect.right - bw - 8;
    const by = rect.bottom - bh - 8;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.pillBorder;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.pillText;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    lines.forEach((l, idx) => {
      ctx.fillText(l, bx + 7, by + 5 + idx * lineH);
    });
  }

  // Empty state hint card (high contrast, cleanly masking center grid ticks)
  if (!opts.suppressEmptyHint && (!capture || getSampleCount(capture) === 0)) {
    const title = "Connect a Zeeweii scope via WebUSB or drop a capture file here";
    const sub = "Supports .zwcap · .bin · .txt · .zwshot · .zwdump · .zwflsh · .fls  —  try Demo Traces or ? UI Tour";
    ctx.font = sansFont(14, fs, 600);
    const titleW = ctx.measureText(title).width;
    ctx.font = sansFont(12, fs);
    const subW = ctx.measureText(sub).width;

    const cardW = Math.min(rect.width - 24, Math.max(titleW, subW) + 36);
    const cardH = Math.round(62 * fs);
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    ctx.fillStyle = pal.emptyBg;
    ctx.strokeStyle = pal.emptyBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx - cardW / 2, cy - cardH / 2, cardW, cardH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.emptyTitle;
    ctx.font = sansFont(14, fs, 600);
    ctx.fillText(title, cx, cy - Math.round(10 * fs), cardW - 20);

    ctx.fillStyle = pal.emptySub;
    ctx.font = sansFont(12, fs);
    ctx.fillText(sub, cx, cy + Math.round(12 * fs), cardW - 20);
  }

  if (ytHoverTooltip) {
    drawHoverProbeTooltip(
      ctx,
      rect,
      ytHoverTooltip.anchorX,
      ytHoverTooltip.anchorY,
      ytHoverTooltip.header,
      ytHoverTooltip.rows,
      pal,
      fs,
    );
  }

  return rect;
}

export interface XyRenderOptions {
  capture: CaptureItem | null;
  scale: ResolvedScale;
  xyData?: XyData | null;
  swapAxes?: boolean;
  view: PlotView;
  viewMode: ViewMode;
  showScales: boolean;
  useVisibleSlice: boolean;
  timeZeroMode?: TimeZeroMode;
  cursors: CursorState;
  hoveredCursor?: HoveredCursor | null;
  hoverProbe?: HoverProbePoint | null;
  theme?: "dark" | "light";
  ch1Color?: string | null;
  ch2Color?: string | null;
  persistence?: PersistenceRenderData | null;
  fontScale?: number;
  eresBadge?: string | null;
}

/**
 * Render XY (Lissajous) mode on a square 8×8 graticule (X = CH1, Y = CH2, or swapped).
 */
export function renderXyCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: XyRenderOptions,
): PlotRect {
  const { capture, scale, view, viewMode, showScales, cursors, hoveredCursor } = opts;
  const swapAxes = opts.swapAxes ?? false;
  const theme = opts.theme ?? "dark";
  const fs = normalizeCanvasFontScale(opts.fontScale);
  const pal = getScopePalette(theme, opts.ch1Color, opts.ch2Color);
  const rect = computeXyPlotRect(width, height, showScales, fs);

  const xy =
    opts.xyData !== undefined
      ? opts.xyData
      : extractXyData(capture, scale, opts.useVisibleSlice, swapAxes);

  // Outer background + square screen background
  ctx.fillStyle = pal.outerBg;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = pal.screenBg;
  ctx.fillRect(rect.left, rect.top, rect.width, rect.height);

  // 8×8 square graticule
  ctx.lineWidth = 1;
  ctx.strokeStyle = pal.grid;
  ctx.beginPath();
  for (let i = 0; i <= VERTICAL_DIVS; i++) {
    const x = Math.round(rect.left + (i / VERTICAL_DIVS) * rect.width) + 0.5;
    ctx.moveTo(x, rect.top);
    ctx.lineTo(x, rect.bottom);
    const y = Math.round(rect.top + (i / VERTICAL_DIVS) * rect.height) + 0.5;
    ctx.moveTo(rect.left, y);
    ctx.lineTo(rect.right, y);
  }
  ctx.stroke();

  // Center axes
  const midX = Math.round(rect.left + rect.width / 2) + 0.5;
  const midY = Math.round(rect.top + rect.height / 2) + 0.5;
  ctx.strokeStyle = pal.centerAxis;
  ctx.beginPath();
  ctx.moveTo(midX, rect.top);
  ctx.lineTo(midX, rect.bottom);
  ctx.moveTo(rect.left, midY);
  ctx.lineTo(rect.right, midY);
  ctx.stroke();

  // Sub-division ticks along center axes
  ctx.strokeStyle = pal.ticks;
  ctx.beginPath();
  for (let i = 1; i < VERTICAL_DIVS * 5; i++) {
    const frac = i / (VERTICAL_DIVS * 5);
    const x = rect.left + frac * rect.width;
    ctx.moveTo(x, midY - 3);
    ctx.lineTo(x, midY + 3);
    const y = rect.top + frac * rect.height;
    ctx.moveTo(midX - 3, y);
    ctx.lineTo(midX + 3, y);
  }
  ctx.stroke();

  // Clipped interior: ADC boundary box, XY trace, cursors
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.left, rect.top, rect.width, rect.height);
  ctx.clip();

  // Orange dashed 200-px screen window boundary when zoomed out past [0, 1]
  if (view.x.lo < 0 || view.x.hi > 1 || view.y.lo < 0 || view.y.hi > 1) {
    const bx0 = rect.left + axisToScreen(view.x, 0) * rect.width;
    const bx1 = rect.left + axisToScreen(view.x, 1) * rect.width;
    const by0 = rect.top + axisToScreen(view.y, 0) * rect.height;
    const by1 = rect.top + axisToScreen(view.y, 1) * rect.height;
    ctx.strokeStyle = "#f97316";
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);
    ctx.setLineDash([]);
  }

  // Draw XY trace across all 5 view modes (or multi-frame persistence cloud when active)
  const xyPersist =
    opts.persistence &&
    opts.persistence.plotMode === "xy" &&
    opts.persistence.frameCount >= 2 &&
    opts.persistence.xy
      ? opts.persistence
      : null;

  if (xy && xy.count > 0) {
    const mapXByte = (raw: number): number =>
      rect.left + axisToScreen(view.x, screenByteToXyUnitX(raw)) * rect.width;
    const mapYByte = (raw: number): number =>
      rect.top + axisToScreen(view.y, screenByteToUnitY(raw)) * rect.height;

    const traceColor = pal.ch1;
    const traceRgb = pal.ch1Rgb;

    if (xyPersist?.xy) {
      drawPersistenceXyPlane(
        ctx,
        rect,
        xyPersist.xy,
        view,
        traceRgb,
        xyPersist.mode,
        theme,
      );
    } else if (viewMode === "phosphor") {
      const pw = Math.max(1, Math.floor(rect.width));
      const ph = Math.max(1, Math.floor(rect.height));
      const density = buildXyPhosphorDensity(xy.xBytes, xy.yBytes, view, pw, ph);
      if (density.maxCount > 0) {
        const rgba = shadePhosphorRgba(density, traceRgb);
        const off = getSharedPhosphorCanvas(pw, ph);
        const offCtx = off.getContext("2d");
        if (offCtx) {
          const img = offCtx.createImageData(pw, ph);
          img.data.set(rgba);
          offCtx.putImageData(img, 0, 0);
          ctx.drawImage(off, rect.left, rect.top, rect.width, rect.height);
        }
      }
    } else if (viewMode === "dot") {
      ctx.fillStyle = traceColor;
      const dotSize = xy.count <= 500 ? 2.6 : 1.5;
      const half = dotSize / 2;
      for (let i = 0; i < xy.count; i++) {
        const px = mapXByte(xy.xBytes[i] ?? 127);
        const py = mapYByte(xy.yBytes[i] ?? 127);
        ctx.fillRect(px - half, py - half, dotSize, dotSize);
      }
    } else if (viewMode === "sinc" && xy.count < 512) {
      const pts = Math.min(2048, Math.max(xy.count * 12, 256));
      const xs = interpolateSincCurve(xy.xBytes, 0, 1, pts, 7);
      const ys = interpolateSincCurve(xy.yBytes, 0, 1, pts, 7);
      ctx.strokeStyle = traceColor;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < pts; i++) {
        const px = mapXByte(xs[i] ?? 127);
        const py = mapYByte(ys[i] ?? 127);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      if (xy.count <= 80) {
        ctx.fillStyle = traceColor;
        for (let i = 0; i < xy.count; i++) {
          const px = mapXByte(xy.xBytes[i] ?? 127);
          const py = mapYByte(xy.yBytes[i] ?? 127);
          ctx.beginPath();
          ctx.arc(px, py, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      const xs =
        viewMode === "smooth"
          ? xy.xBytes instanceof Float32Array
            ? smoothFloatSamples(xy.xBytes, 3)
            : smoothSamples(xy.xBytes, 3)
          : xy.xBytes;
      const ys =
        viewMode === "smooth"
          ? xy.yBytes instanceof Float32Array
            ? smoothFloatSamples(xy.yBytes, 3)
            : smoothSamples(xy.yBytes, 3)
          : xy.yBytes;
      ctx.save();
      ctx.strokeStyle = traceColor;
      ctx.lineWidth = 1.4;
      if (xy.count > 4000) ctx.globalAlpha = 0.72;
      ctx.beginPath();
      for (let i = 0; i < xy.count; i++) {
        const px = mapXByte(xs[i] ?? 127);
        const py = mapYByte(ys[i] ?? 127);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // Pink interactive X (horizontal voltage) and Y (vertical voltage) cursors
  const xVDiv = swapAxes ? scale.vPerDivCh2 : scale.vPerDivCh1;
  const xVOff = swapAxes ? scale.vOffCh2 : scale.vOffCh1;
  const yVDiv = swapAxes ? scale.vPerDivCh1 : scale.vPerDivCh2;
  const yVOff = swapAxes ? scale.vOffCh1 : scale.vOffCh2;
  const xAxisName = swapAxes ? "CH2" : "CH1";
  const yAxisName = swapAxes ? "CH1" : "CH2";

  if (cursors.xEnabled) {
    const sx1 = axisToScreen(view.x, cursors.x1);
    const sx2 = axisToScreen(view.x, cursors.x2);
    const x1 = rect.left + sx1 * rect.width;
    const x2 = rect.left + sx2 * rect.width;
    ctx.fillStyle = pal.cursorFill;
    ctx.fillRect(Math.min(x1, x2), rect.top, Math.abs(x2 - x1), rect.height);

    for (const [which, label, sx, px, unitX] of [
      ["x1", "X1", sx1, x1, cursors.x1],
      ["x2", "X2", sx2, x2, cursors.x2],
    ] as const) {
      if (sx < 0 || sx > 1) continue;
      const active = hoveredCursor?.xWhich === which;
      ctx.strokeStyle = active ? pal.cursorActive : pal.cursor;
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.setLineDash(active ? [] : [6, 4]);
      const snappedX = Math.round(px) + 0.5;
      ctx.beginPath();
      ctx.moveTo(snappedX, rect.top);
      ctx.lineTo(snappedX, rect.bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = monoFont(10, fs, 600);
      const tag = `${label} ${formatVolts(xyUnitXToVolts(unitX, xVDiv, xVOff))}`;
      const pillH = Math.round(15 * fs);
      const tw = ctx.measureText(tag).width + Math.round(8 * fs);
      const hx = Math.max(rect.left + 2, Math.min(rect.right - tw - 2, px - tw / 2));
      ctx.fillStyle = active ? pal.cursorActive : pal.cursor;
      ctx.beginPath();
      ctx.roundRect(hx, rect.top + 2, tw, pillH, 3);
      ctx.fill();
      ctx.fillStyle = pal.cursorText;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, hx + tw / 2, rect.top + 2 + pillH / 2 + 0.5);
    }
  }

  if (cursors.yEnabled) {
    const sy1 = axisToScreen(view.y, cursors.y1);
    const sy2 = axisToScreen(view.y, cursors.y2);
    const y1 = rect.top + sy1 * rect.height;
    const y2 = rect.top + sy2 * rect.height;
    ctx.fillStyle = pal.cursorFill;
    ctx.fillRect(rect.left, Math.min(y1, y2), rect.width, Math.abs(y2 - y1));

    for (const [which, label, sy, py, unitY] of [
      ["y1", "Y1", sy1, y1, cursors.y1],
      ["y2", "Y2", sy2, y2, cursors.y2],
    ] as const) {
      if (sy < 0 || sy > 1) continue;
      const active = hoveredCursor?.yWhich === which;
      ctx.strokeStyle = active ? pal.cursorActive : pal.cursor;
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.setLineDash(active ? [] : [6, 4]);
      const snappedY = Math.round(py) + 0.5;
      ctx.beginPath();
      ctx.moveTo(rect.left, snappedY);
      ctx.lineTo(rect.right, snappedY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = monoFont(10, fs, 600);
      const tag = `${label} ${formatVolts(unitYToVolts(unitY, yVDiv, yVOff))}`;
      const pillH = Math.round(15 * fs);
      const tw = ctx.measureText(tag).width + Math.round(8 * fs);
      const hy = Math.max(rect.top + 2, Math.min(rect.bottom - pillH - 2, py - pillH / 2));
      ctx.fillStyle = active ? pal.cursorActive : pal.cursor;
      ctx.beginPath();
      ctx.roundRect(rect.left + 2, hy, tw, pillH, 3);
      ctx.fill();
      ctx.fillStyle = pal.cursorText;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, rect.left + 6, hy + pillH / 2 + 0.5);
    }
  }

  // Hover probe crosshair (XY)
  let xyHoverTooltip: { anchorX: number; anchorY: number; rows: HoverProbeRow[] } | null = null;
  if (capture && opts.hoverProbe) {
    const probeSx = Math.max(0, Math.min(1, opts.hoverProbe.sx));
    const probeSy = Math.max(0, Math.min(1, opts.hoverProbe.sy));
    const px = rect.left + probeSx * rect.width;
    const py = rect.top + probeSy * rect.height;
    const snappedX = Math.round(px) + 0.5;
    const snappedY = Math.round(py) + 0.5;
    ctx.strokeStyle = pal.probeGuide;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(snappedX, rect.top);
    ctx.lineTo(snappedX, rect.bottom);
    ctx.moveTo(rect.left, snappedY);
    ctx.lineTo(rect.right, snappedY);
    ctx.stroke();
    ctx.setLineDash([]);

    const unitX = axisToData(view.x, probeSx);
    const unitY = axisToData(view.y, probeSy);
    const xColor = swapAxes ? pal.ch2 : pal.ch1;
    const yColor = swapAxes ? pal.ch1 : pal.ch2;
    xyHoverTooltip = {
      anchorX: px,
      anchorY: py,
      rows: [
        { label: `${xAxisName} (X)`, value: formatVolts(xyUnitXToVolts(unitX, xVDiv, xVOff)), color: xColor },
        { label: `${yAxisName} (Y)`, value: formatVolts(unitYToVolts(unitY, yVDiv, yVOff)), color: yColor },
      ],
    };
  }

  ctx.restore();

  // Plot border
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(rect.left + 0.5, rect.top + 0.5, rect.width - 1, rect.height - 1);

  // Axis voltage labels
  if (showScales) {
    const xAxisColor = swapAxes ? pal.ch2 : pal.ch1;
    const yAxisColor = swapAxes ? pal.ch1 : pal.ch2;
    ctx.font = monoFont(11, fs);

    // Left Y-axis ticks (CH2 by default)
    ctx.fillStyle = yAxisColor;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let j = 0; j <= VERTICAL_DIVS; j += 2) {
      const sy = j / VERTICAL_DIVS;
      const unitY = axisToData(view.y, sy);
      const v = unitYToVolts(unitY, yVDiv, yVOff);
      ctx.fillText(formatVolts(v), rect.left - 6, rect.top + sy * rect.height);
    }
    ctx.font = monoFont(10, fs, 600);
    ctx.fillText(`Y:${yAxisName}`, rect.left - 6, Math.max(8, rect.top - 2));

    // Bottom X-axis ticks (CH1 by default)
    ctx.font = monoFont(11, fs);
    ctx.fillStyle = xAxisColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i <= VERTICAL_DIVS; i += 2) {
      const sx = i / VERTICAL_DIVS;
      const unitX = axisToData(view.x, sx);
      const v = xyUnitXToVolts(unitX, xVDiv, xVOff);
      ctx.fillText(formatVolts(v), rect.left + sx * rect.width, rect.bottom + 6);
    }
    ctx.font = monoFont(10, fs, 600);
    ctx.fillText(
      `X: ${xAxisName} (${formatVolts(xVDiv)}/div)  ·  Y: ${yAxisName} (${formatVolts(yVDiv)}/div)`,
      rect.left + rect.width / 2,
      rect.bottom + Math.round(21 * fs),
    );
  }

  // Zoom badge + Persistence badge (top-right inside plot)
  let topRightBadgeY = rect.top + 8;
  const topRightBadgeH = Math.round(20 * fs);
  if (!isUnitView(view)) {
    const parts: string[] = [];
    if (!isUnitAxis(view.x)) parts.push(`X ×${(1 / axisSpan(view.x)).toFixed(1)}`);
    if (!isUnitAxis(view.y)) parts.push(`Y ×${(1 / axisSpan(view.y)).toFixed(1)}`);
    const label = parts.join("  ");
    ctx.font = monoFont(11, fs, 600);
    const tw = ctx.measureText(label).width;
    const bx = rect.right - tw - 18;
    const by = topRightBadgeY;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.zoomBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, topRightBadgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.zoomText;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + topRightBadgeH / 2);
    topRightBadgeY += topRightBadgeH + 4;
  }

  if (xyPersist) {
    const modeTag = formatPersistenceShortLabel(xyPersist.mode);
    const label = `PERSIST ${modeTag} · ${xyPersist.frameCount} sweeps`;
    ctx.font = monoFont(11, fs, 600);
    const tw = ctx.measureText(label).width;
    const bx = rect.right - tw - 18;
    const by = topRightBadgeY;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.ch1;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, topRightBadgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.ch1;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + topRightBadgeH / 2);
    topRightBadgeY += topRightBadgeH + 4;
  }

  if (opts.eresBadge) {
    const label = opts.eresBadge;
    ctx.font = monoFont(11, fs, 600);
    const tw = ctx.measureText(label).width;
    const bx = rect.right - tw - 18;
    const by = topRightBadgeY;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.zoomBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, topRightBadgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.zoomText;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + topRightBadgeH / 2);
  }

  // Compact XY phase/correlation badge (bottom-left inside plot)
  if (xy) {
    const phasePart = Number.isFinite(xy.phaseDeg)
      ? ` · φ ≈ ${xy.phaseDeg.toFixed(1)}° · r ${xy.correlation >= 0 ? "+" : ""}${xy.correlation.toFixed(2)}`
      : "";
    const label = `XY ${xy.xLabel} vs ${xy.yLabel}${phasePart}`;
    ctx.font = monoFont(11, fs, 600);
    const badgeH = Math.round(20 * fs);
    const tw = ctx.measureText(label).width;
    const bx = rect.left + 8;
    const by = rect.bottom - (badgeH + 8);
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.ch1;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, badgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.ch1;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + badgeH / 2);
  }

  // Cursor delta pill (bottom-right inside plot)
  if (cursors.xEnabled || cursors.yEnabled) {
    const dvX = Math.abs(
      xyUnitXToVolts(cursors.x2, xVDiv, xVOff) - xyUnitXToVolts(cursors.x1, xVDiv, xVOff),
    );
    const dvY = Math.abs(
      unitYToVolts(cursors.y2, yVDiv, yVOff) - unitYToVolts(cursors.y1, yVDiv, yVOff),
    );
    const lines: string[] = [];
    if (cursors.xEnabled) lines.push(`ΔX (${xAxisName}) ${formatVolts(dvX)}`);
    if (cursors.yEnabled) lines.push(`ΔY (${yAxisName}) ${formatVolts(dvY)}`);
    if (cursors.xEnabled && cursors.yEnabled && dvX > 1e-12) {
      lines.push(`ΔY/ΔX ${(dvY / dvX).toPrecision(3)} V/V`);
    }
    ctx.font = monoFont(11, fs);
    const lineH = Math.round(16 * fs);
    let maxW = 0;
    for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
    const bw = maxW + 14;
    const bh = lines.length * lineH + 8;
    const bx = rect.right - bw - 8;
    const by = rect.bottom - bh - 8;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.pillBorder;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.pillText;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    lines.forEach((l, idx) => {
      ctx.fillText(l, bx + 7, by + 5 + idx * lineH);
    });
  }

  // Empty / missing CH2 hint card
  if (!xy) {
    const title = !capture
      ? "Connect a Zeeweii scope or load a dual-channel capture for XY Mode"
      : "XY (Lissajous) Mode requires both CH1 and CH2";
    const sub = "Switch back to Y-T mode, capture 2 channels, or load Demo: XY Lissajous in Tools";
    ctx.font = "600 13px system-ui, -apple-system, Segoe UI, sans-serif";
    const titleW = ctx.measureText(title).width;
    ctx.font = "11.5px system-ui, -apple-system, Segoe UI, sans-serif";
    const subW = ctx.measureText(sub).width;
    const cardW = Math.min(width - 24, Math.max(titleW, subW) + 32);
    const cardH = 58;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    ctx.fillStyle = pal.emptyBg;
    ctx.strokeStyle = pal.emptyBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx - cardW / 2, cy - cardH / 2, cardW, cardH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.emptyTitle;
    ctx.font = "600 13px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(title, cx, cy - 10, cardW - 18);

    ctx.fillStyle = pal.emptySub;
    ctx.font = "11.5px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(sub, cx, cy + 11, cardW - 18);
  }

  if (xyHoverTooltip) {
    drawHoverProbeTooltip(
      ctx,
      rect,
      xyHoverTooltip.anchorX,
      xyHoverTooltip.anchorY,
      null,
      xyHoverTooltip.rows,
      pal,
      fs,
    );
  }

  return rect;
}

export interface FftRenderOptions {
  capture: CaptureItem | null;
  scale: ResolvedScale;
  fftConfig: FftConfig;
  fftResult?: FftResult | null;
  view: PlotView;
  showCh1: boolean;
  showCh2: boolean;
  showScales: boolean;
  useVisibleSlice: boolean;
  timeZeroMode?: TimeZeroMode;
  cursors: CursorState;
  hoveredCursor?: HoveredCursor | null;
  hoverProbe?: HoverProbePoint | null;
  theme?: "dark" | "light";
  ch1Color?: string | null;
  ch2Color?: string | null;
  fontScale?: number;
}

const FFT_LINEAR_DIVS = 10;

function drawFftSpectrumTrace(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  spec: FftChannelSpectrum,
  result: FftResult,
  view: PlotView,
  color: string,
  rgb: readonly [number, number, number],
  isPrimary: boolean,
): void {
  const binCount = spec.binCount;
  if (binCount < 2) return;

  const isLog = result.config.freqScale === "log";
  const fVisLo = fftUnitXToFreq(view.x.lo, result);
  const fVisHi = fftUnitXToFreq(view.x.hi, result);
  const binStart = Math.max(0, Math.floor(fVisLo / spec.binWidthHz) - 1);
  const binEnd = Math.min(binCount - 1, Math.ceil(fVisHi / spec.binWidthHz) + 1);
  const visibleBins = binEnd - binStart + 1;
  if (visibleBins <= 0) return;

  const mapX = (freqHz: number): number =>
    rect.left + axisToScreen(view.x, fftFreqToUnitX(freqHz, result)) * rect.width;
  const mapY = (val: number): number =>
    rect.top + axisToScreen(view.y, fftValueToUnitY(val, result)) * rect.height;

  const [r, g, b] = rgb;
  const plotCols = Math.max(2, Math.floor(rect.width));

  let xs: Float32Array;
  let ys: Float32Array;
  let ptCount = 0;

  // When fewer bins than pixels, plot exact bins; otherwise peak-preserve per pixel column
  if (visibleBins <= plotCols) {
    const startK = isLog ? Math.max(1, binStart) : binStart;
    const count = Math.max(0, binEnd - startK + 1);
    if (count === 0) return;
    xs = new Float32Array(count);
    ys = new Float32Array(count);
    for (let k = startK; k <= binEnd; k++) {
      xs[ptCount] = mapX(k * spec.binWidthHz);
      ys[ptCount] = mapY(spec.values[k]!);
      ptCount++;
    }
  } else {
    xs = new Float32Array(plotCols);
    ys = new Float32Array(plotCols);
    const minBinAllowed = isLog ? 1 : 0;
    for (let c = 0; c < plotCols; c++) {
      const u0 = axisToData(view.x, c / plotCols);
      const u1 = axisToData(view.x, (c + 1) / plotCols);
      const f0 = fftUnitXToFreq(u0, result);
      const f1 = fftUnitXToFreq(u1, result);
      const b0 = Math.max(minBinAllowed, Math.floor(f0 / spec.binWidthHz));
      const b1 = Math.min(binCount - 1, Math.max(b0, Math.ceil(f1 / spec.binWidthHz)));
      let maxV = Number.NEGATIVE_INFINITY;
      for (let k = b0; k <= b1; k++) {
        const v = spec.values[k]!;
        if (v > maxV) maxV = v;
      }
      if (!Number.isFinite(maxV)) continue;
      xs[ptCount] = rect.left + c + 0.5;
      ys[ptCount] = mapY(maxV);
      ptCount++;
    }
  }

  if (ptCount < 2) return;

  // Translucent area silhouette under the spectrum trace
  ctx.save();
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${isPrimary ? 0.14 : 0.08})`;
  ctx.beginPath();
  ctx.moveTo(xs[0]!, rect.bottom);
  for (let i = 0; i < ptCount; i++) {
    ctx.lineTo(xs[i]!, ys[i]!);
  }
  ctx.lineTo(xs[ptCount - 1]!, rect.bottom);
  ctx.closePath();
  ctx.fill();

  // Crisp peak-preserving polyline
  ctx.strokeStyle = color;
  ctx.lineWidth = isPrimary ? 1.55 : 1.25;
  ctx.globalAlpha = isPrimary ? 1 : 0.85;
  ctx.beginPath();
  for (let i = 0; i < ptCount; i++) {
    if (i === 0) ctx.moveTo(xs[i]!, ys[i]!);
    else ctx.lineTo(xs[i]!, ys[i]!);
  }
  ctx.stroke();

  // Show individual FFT bin markers when zoomed deeply into a narrow band
  if (visibleBins <= 90) {
    ctx.fillStyle = color;
    for (let i = 0; i < ptCount; i++) {
      ctx.beginPath();
      ctx.arc(xs[i]!, ys[i]!, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * Render the FFT Spectrum Analyzer view (Linear or Log Hz, dBV / dBm / Vrms,
 * peak markers, harmonic annotations, noise floor guide, and interactive cursors).
 */
export function renderFftCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: FftRenderOptions,
): PlotRect {
  const { capture, scale, fftConfig, view, showCh1, showCh2, showScales, cursors, hoveredCursor } =
    opts;
  const theme = opts.theme ?? "dark";
  const fs = normalizeCanvasFontScale(opts.fontScale);
  const pal = getScopePalette(theme, opts.ch1Color, opts.ch2Color);
  const rect = computeFftPlotRect(width, height, showScales, fs);

  const fft =
    opts.fftResult !== undefined
      ? opts.fftResult
      : computeCaptureFft(capture, scale, fftConfig, opts.useVisibleSlice, showCh1, showCh2);

  // Outer background + plot screen background
  ctx.fillStyle = pal.outerBg;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = pal.screenBg;
  ctx.fillRect(rect.left, rect.top, rect.width, rect.height);

  // Graticule: 8 horizontal amplitude divisions + Linear (10-div) or Logarithmic decade vertical lines
  ctx.lineWidth = 1;
  ctx.strokeStyle = pal.grid;
  ctx.beginPath();

  // Horizontal amplitude lines
  for (let j = 0; j <= VERTICAL_DIVS; j++) {
    const y = Math.round(rect.top + (j / VERTICAL_DIVS) * rect.height) + 0.5;
    ctx.moveTo(rect.left, y);
    ctx.lineTo(rect.right, y);
  }

  const logMajorTicks: { freqHz: number; sx: number }[] = [];
  if (fft && fftConfig.freqScale === "log") {
    const fVisLo = fftUnitXToFreq(view.x.lo, fft);
    const fVisHi = fftUnitXToFreq(view.x.hi, fft);
    const minExp = Math.floor(Math.log10(Math.max(1e-3, fVisLo)));
    const maxExp = Math.ceil(Math.log10(Math.max(1, fVisHi)));
    for (let exp = minExp; exp <= maxExp; exp++) {
      const dec = Math.pow(10, exp);
      for (const mult of [1, 2, 3, 5]) {
        const f = dec * mult;
        if (f < fVisLo || f > fVisHi) continue;
        const sx = axisToScreen(view.x, fftFreqToUnitX(f, fft));
        if (sx < 0 || sx > 1) continue;
        const x = Math.round(rect.left + sx * rect.width) + 0.5;
        ctx.moveTo(x, rect.top);
        ctx.lineTo(x, rect.bottom);
        if (mult === 1 || (maxExp - minExp <= 2 && (mult === 2 || mult === 5))) {
          logMajorTicks.push({ freqHz: f, sx });
        }
      }
    }
  } else {
    for (let i = 0; i <= FFT_LINEAR_DIVS; i++) {
      const x = Math.round(rect.left + (i / FFT_LINEAR_DIVS) * rect.width) + 0.5;
      ctx.moveTo(x, rect.top);
      ctx.lineTo(x, rect.bottom);
    }
  }
  ctx.stroke();

  // Subtle highlight on 0 dB line (in dBV / dBm modes)
  if (fft && fftConfig.unit !== "vrms") {
    const zeroSy = axisToScreen(view.y, fftValueToUnitY(0, fft));
    if (zeroSy > 0.01 && zeroSy < 0.99) {
      const zy = Math.round(rect.top + zeroSy * rect.height) + 0.5;
      ctx.strokeStyle = pal.centerAxis;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rect.left, zy);
      ctx.lineTo(rect.right, zy);
      ctx.stroke();
    }
  }

  // Clipped interior: noise floor guide, traces, peak/harmonic markers, cursors
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.left, rect.top, rect.width, rect.height);
  ctx.clip();

  if (fft && fft.primary) {
    // Median noise floor dashed guide
    if (fftConfig.unit !== "vrms") {
      const nfSy = axisToScreen(view.y, fftValueToUnitY(fft.primary.noiseFloor, fft));
      if (nfSy >= 0 && nfSy <= 1) {
        const ny = Math.round(rect.top + nfSy * rect.height) + 0.5;
        ctx.save();
        ctx.strokeStyle = pal.ticks;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(rect.left, ny);
        ctx.lineTo(rect.right, ny);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = monoFont(10, fs);
        ctx.fillStyle = pal.timeLabel;
        ctx.textAlign = "right";
        ctx.textBaseline = "bottom";
        ctx.fillText(
          `NF ${formatFftValue(fft.primary.noiseFloor, fftConfig.unit)}`,
          rect.right - 6,
          ny - 2,
        );
        ctx.restore();
      }
    }

    // Draw secondary channel underneath primary channel
    const primaryIsCh2 = fft.primary.channel === "ch2";
    if (!primaryIsCh2) {
      if (showCh2 && fft.ch2) {
        drawFftSpectrumTrace(ctx, rect, fft.ch2, fft, view, pal.ch2, pal.ch2Rgb, false);
      }
      if (showCh1 && fft.ch1) {
        drawFftSpectrumTrace(ctx, rect, fft.ch1, fft, view, pal.ch1, pal.ch1Rgb, true);
      }
    } else {
      if (showCh1 && fft.ch1) {
        drawFftSpectrumTrace(ctx, rect, fft.ch1, fft, view, pal.ch1, pal.ch1Rgb, false);
      }
      if (showCh2 && fft.ch2) {
        drawFftSpectrumTrace(ctx, rect, fft.ch2, fft, view, pal.ch2, pal.ch2Rgb, true);
      }
    }

    // Peak frequency markers & harmonic annotations
    const primaryColor = primaryIsCh2 ? pal.ch2 : pal.ch1;
    const harmonicColor = theme === "light" ? "#7c3aed" : "#c084fc";

    interface MarkerItem {
      freqHz: number;
      value: number;
      tag: string;
      detail: string;
      isHarmonic: boolean;
      isFundamental: boolean;
      priority: number;
    }

    const markers: MarkerItem[] = [];
    const seenBins = new Set<number>();

    if (fftConfig.showHarmonics && fft.primary.harmonics) {
      for (const h of fft.primary.harmonics.harmonics) {
        if (!h.aboveFloor && h.order > 1) continue;
        seenBins.add(h.bin);
        markers.push({
          freqHz: h.freqHz,
          value: h.value,
          tag: h.order === 1 ? "H1" : `H${h.order}`,
          detail:
            h.order === 1
              ? `H1 ${formatFreq(h.freqHz)} · ${formatFftValue(h.value, fftConfig.unit)}`
              : `H${h.order} ${formatFreq(h.freqHz)} (${h.dbc.toFixed(1)}dBc)`,
          isHarmonic: true,
          isFundamental: h.order === 1,
          priority: h.order === 1 ? 1000 : 500 - h.order,
        });
      }
    }

    if (fftConfig.showPeaks) {
      const topPeaks = fft.primary.peaks.slice(0, fftConfig.maxPeaks);
      for (const pk of topPeaks) {
        if (seenBins.has(pk.bin)) continue;
        seenBins.add(pk.bin);
        markers.push({
          freqHz: pk.freqHz,
          value: pk.value,
          tag: `P${pk.rank}`,
          detail: `P${pk.rank} ${formatFreq(pk.freqHz)} · ${formatFftValue(pk.value, fftConfig.unit)}`,
          isHarmonic: false,
          isFundamental: pk.rank === 1,
          priority: 400 - pk.rank,
        });
      }
    }

    markers.sort((a, b) => b.priority - a.priority);
    const placedBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const cursorTopGuard = cursors.xEnabled ? rect.top + Math.round(22 * fs) : rect.top + 4;

    ctx.font = monoFont(10, fs, 600);
    for (const m of markers) {
      const sx = axisToScreen(view.x, fftFreqToUnitX(m.freqHz, fft));
      const sy = axisToScreen(view.y, fftValueToUnitY(m.value, fft));
      if (sx < 0 || sx > 1 || sy < -0.05 || sy > 1.05) continue;
      const px = rect.left + sx * rect.width;
      const py = Math.max(rect.top + 4, Math.min(rect.bottom - 4, rect.top + sy * rect.height));
      const accent = m.isFundamental
        ? primaryColor
        : m.isHarmonic
          ? harmonicColor
          : pal.zoomText;

      // Subtle vertical drop line for harmonics
      if (m.isHarmonic && !m.isFundamental) {
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.25;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.round(px) + 0.5, py + 4);
        ctx.lineTo(Math.round(px) + 0.5, rect.bottom);
        ctx.stroke();
        ctx.restore();
      }

      // Inverted triangle / diamond peak pin
      ctx.fillStyle = accent;
      ctx.strokeStyle = pal.markerStroke;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(px, py - 1);
      ctx.lineTo(px - 4.5, py - 8);
      ctx.lineTo(px + 4.5, py - 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Try placing full callout pill above pin, falling back to compact tag if crowded
      const tryLabels = [m.detail, m.tag];
      const th = Math.round(15 * fs);
      for (const text of tryLabels) {
        const tw = ctx.measureText(text).width + Math.round(8 * fs);
        const bx = Math.max(rect.left + 4, Math.min(rect.right - tw - 4, px - tw / 2));
        const by = Math.max(cursorTopGuard, py - th - 11);
        const box = { x0: bx - 2, y0: by - 2, x1: bx + tw + 2, y1: by + th + 2 };
        const overlaps = placedBoxes.some(
          (p) => !(box.x1 < p.x0 || box.x0 > p.x1 || box.y1 < p.y0 || box.y0 > p.y1),
        );
        if (!overlaps) {
          placedBoxes.push(box);
          ctx.fillStyle = pal.pillBg;
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(bx, by, tw, th, 3);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = accent;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(text, bx + tw / 2, by + th / 2 + 0.5);
          break;
        }
      }
    }
  }

  // Pink interactive X (Frequency) and Y (Magnitude) cursors
  if (fft && cursors.xEnabled) {
    const sx1 = axisToScreen(view.x, cursors.x1);
    const sx2 = axisToScreen(view.x, cursors.x2);
    const x1 = rect.left + sx1 * rect.width;
    const x2 = rect.left + sx2 * rect.width;
    ctx.fillStyle = pal.cursorFill;
    ctx.fillRect(Math.min(x1, x2), rect.top, Math.abs(x2 - x1), rect.height);

    for (const [which, label, sx, px, unitX] of [
      ["x1", "X1", sx1, x1, cursors.x1],
      ["x2", "X2", sx2, x2, cursors.x2],
    ] as const) {
      if (sx < 0 || sx > 1) continue;
      const active = hoveredCursor?.xWhich === which;
      ctx.strokeStyle = active ? pal.cursorActive : pal.cursor;
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.setLineDash(active ? [] : [6, 4]);
      const snappedX = Math.round(px) + 0.5;
      ctx.beginPath();
      ctx.moveTo(snappedX, rect.top);
      ctx.lineTo(snappedX, rect.bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = monoFont(10, fs, 600);
      const fHz = fftUnitXToFreq(unitX, fft);
      const tag = `${label} ${formatFreq(fHz)}`;
      const pillH = Math.round(15 * fs);
      const tw = ctx.measureText(tag).width + Math.round(8 * fs);
      const hx = Math.max(rect.left + 2, Math.min(rect.right - tw - 2, px - tw / 2));
      ctx.fillStyle = active ? pal.cursorActive : pal.cursor;
      ctx.beginPath();
      ctx.roundRect(hx, rect.top + 2, tw, pillH, 3);
      ctx.fill();
      ctx.fillStyle = pal.cursorText;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, hx + tw / 2, rect.top + 2 + pillH / 2 + 0.5);

      // Intersection dots on CH1 / CH2 spectrum traces
      const drawDot = (spec: FftChannelSpectrum | null, vis: boolean, fill: string): void => {
        if (!vis || !spec) return;
        const pt = sampleFftAtUnitX(spec, unitX, fft);
        if (!pt) return;
        const sy = axisToScreen(view.y, fftValueToUnitY(pt.value, fft));
        if (sy < 0 || sy > 1) return;
        const py = rect.top + sy * rect.height;
        ctx.fillStyle = fill;
        ctx.strokeStyle = pal.markerStroke;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      };
      drawDot(fft.ch2, showCh2, pal.ch2);
      drawDot(fft.ch1, showCh1, pal.ch1);
    }
  }

  if (fft && cursors.yEnabled) {
    const sy1 = axisToScreen(view.y, cursors.y1);
    const sy2 = axisToScreen(view.y, cursors.y2);
    const y1 = rect.top + sy1 * rect.height;
    const y2 = rect.top + sy2 * rect.height;
    ctx.fillStyle = pal.cursorFill;
    ctx.fillRect(rect.left, Math.min(y1, y2), rect.width, Math.abs(y2 - y1));

    for (const [which, label, sy, py, unitY] of [
      ["y1", "Y1", sy1, y1, cursors.y1],
      ["y2", "Y2", sy2, y2, cursors.y2],
    ] as const) {
      if (sy < 0 || sy > 1) continue;
      const active = hoveredCursor?.yWhich === which;
      ctx.strokeStyle = active ? pal.cursorActive : pal.cursor;
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.setLineDash(active ? [] : [6, 4]);
      const snappedY = Math.round(py) + 0.5;
      ctx.beginPath();
      ctx.moveTo(rect.left, snappedY);
      ctx.lineTo(rect.right, snappedY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = monoFont(10, fs, 600);
      const val = fftUnitYToValue(unitY, fft);
      const tag = `${label} ${formatFftValue(val, fftConfig.unit)}`;
      const pillH = Math.round(15 * fs);
      const tw = ctx.measureText(tag).width + Math.round(8 * fs);
      const hy = Math.max(rect.top + 2, Math.min(rect.bottom - pillH - 2, py - pillH / 2));
      ctx.fillStyle = active ? pal.cursorActive : pal.cursor;
      ctx.beginPath();
      ctx.roundRect(rect.left + 2, hy, tw, pillH, 3);
      ctx.fill();
      ctx.fillStyle = pal.cursorText;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, rect.left + 6, hy + pillH / 2 + 0.5);
    }
  }

  // Hover probe guide & trace intersection dots (FFT)
  let fftHoverTooltip: { anchorX: number; anchorY: number; header: string; rows: HoverProbeRow[] } | null = null;
  if (fft && opts.hoverProbe) {
    const probeSx = Math.max(0, Math.min(1, opts.hoverProbe.sx));
    const probeSy = Math.max(0, Math.min(1, opts.hoverProbe.sy));
    const unitX = axisToData(view.x, probeSx);
    if (unitX >= 0 && unitX <= 1) {
      const px = rect.left + probeSx * rect.width;
      const py = rect.top + probeSy * rect.height;
      const snappedX = Math.round(px) + 0.5;
      ctx.strokeStyle = pal.probeGuide;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(snappedX, rect.top);
      ctx.lineTo(snappedX, rect.bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      const rows: HoverProbeRow[] = [];
      const plotCols = Math.max(2, Math.floor(rect.width));
      const drawFftProbeDot = (
        label: string,
        spec: FftChannelSpectrum | null,
        vis: boolean,
        color: string,
      ): void => {
        if (!vis || !spec) return;
        const pt = sampleFftAtScreenX(spec, fft, view.x, plotCols, probeSx);
        if (!pt) return;
        rows.push({ label, value: formatFftValue(pt.value, fftConfig.unit), color });
        const sy = axisToScreen(view.y, fftValueToUnitY(pt.value, fft));
        if (sy < 0 || sy > 1) return;
        const dotY = rect.top + sy * rect.height;
        ctx.fillStyle = color;
        ctx.strokeStyle = pal.markerStroke;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, dotY, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      };
      drawFftProbeDot("CH1", fft.ch1, showCh1, pal.ch1);
      drawFftProbeDot("CH2", fft.ch2, showCh2, pal.ch2);

      if (rows.length > 0) {
        fftHoverTooltip = {
          anchorX: px,
          anchorY: py,
          header: `f ${formatFreq(fftUnitXToFreq(unitX, fft))}`,
          rows,
        };
      }
    }
  }

  ctx.restore();

  // Plot border
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(rect.left + 0.5, rect.top + 0.5, rect.width - 1, rect.height - 1);

  // Axis scales
  if (showScales && fft) {
    ctx.font = monoFont(11, fs);

    // Left amplitude ticks (dBV / dBm / Vrms)
    const primaryColor = fft.primary?.channel === "ch2" ? pal.ch2 : pal.ch1;
    ctx.fillStyle = primaryColor;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let j = 0; j <= VERTICAL_DIVS; j += 2) {
      const sy = j / VERTICAL_DIVS;
      const unitY = axisToData(view.y, sy);
      const val = fftUnitYToValue(unitY, fft);
      ctx.fillText(formatFftAxisTick(val, fftConfig.unit), rect.left - 6, rect.top + sy * rect.height);
    }
    ctx.font = monoFont(10, fs, 600);
    const unitCap =
      fftConfig.unit === "dbm" ? `dBm(${fftConfig.impedanceOhm}Ω)` : fft.unitLabel;
    ctx.fillText(unitCap, rect.left - 6, Math.max(8, rect.top - 2));

    // Bottom frequency ticks
    ctx.font = monoFont(11, fs);
    ctx.fillStyle = pal.timeLabel;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    if (fftConfig.freqScale === "log") {
      let lastTickPx = -100;
      const minTickGap = Math.round(52 * fs);
      for (const tick of logMajorTicks) {
        const px = rect.left + tick.sx * rect.width;
        if (px - lastTickPx < minTickGap) continue;
        lastTickPx = px;
        ctx.fillText(formatFreq(tick.freqHz), px, rect.bottom + 6);
      }
    } else {
      for (let i = 0; i <= FFT_LINEAR_DIVS; i += 2) {
        const sx = i / FFT_LINEAR_DIVS;
        const unitX = axisToData(view.x, sx);
        const fHz = fftUnitXToFreq(unitX, fft);
        ctx.fillText(formatFreq(fHz), rect.left + sx * rect.width, rect.bottom + 6);
      }
    }

    // Subtle bottom axis caption (Span & RBW)
    const fLo = fftUnitXToFreq(view.x.lo, fft);
    const fHi = fftUnitXToFreq(view.x.hi, fft);
    const rbw = fft.primary ? formatFreq(fft.primary.rbwHz) : "—";
    const winMeta = FFT_WINDOWS.find((w) => w.kind === fftConfig.window);
    ctx.font = monoFont(10, fs);
    ctx.fillText(
      `Span ${formatFreq(fLo)}..${formatFreq(fHi)} (${fftConfig.freqScale === "log" ? "Log" : "Lin"})  ·  ${winMeta?.shortLabel ?? fftConfig.window}  ·  RBW ${rbw}`,
      rect.left + rect.width / 2,
      rect.bottom + Math.round(21 * fs),
    );
  }

  // Zoom badge (top-right inside plot)
  if (!isUnitView(view)) {
    const parts: string[] = [];
    if (!isUnitAxis(view.x)) parts.push(`F ×${(1 / axisSpan(view.x)).toFixed(1)}`);
    if (!isUnitAxis(view.y)) parts.push(`Y ×${(1 / axisSpan(view.y)).toFixed(1)}`);
    const label = parts.join("  ");
    ctx.font = monoFont(11, fs, 600);
    const badgeH = Math.round(20 * fs);
    const tw = ctx.measureText(label).width;
    const bx = rect.right - tw - 18;
    const by = rect.top + 8;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.zoomBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, badgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.zoomText;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + badgeH / 2);
  }

  // Compact FFT summary badge (bottom-left inside plot)
  if (fft && fft.primary) {
    const p = fft.primary;
    const primaryColor = p.channel === "ch2" ? pal.ch2 : pal.ch1;
    const winMeta = FFT_WINDOWS.find((w) => w.kind === fftConfig.window);
    const thdPart =
      p.harmonics && Number.isFinite(p.harmonics.thdPct)
        ? ` · THD ${p.harmonics.thdPct.toFixed(2)}%`
        : p.peaks[0]
          ? ` · Peak ${formatFreq(p.peaks[0].freqHz)}`
          : "";
    const label = `FFT ${p.channel.toUpperCase()} · ${winMeta?.shortLabel ?? fftConfig.window} · ${p.fftSize}pt${thdPart}`;
    ctx.font = monoFont(11, fs, 600);
    const badgeH = Math.round(20 * fs);
    const tw = ctx.measureText(label).width;
    const bx = rect.left + 8;
    const by = rect.bottom - (badgeH + 8);
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, badgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = primaryColor;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + badgeH / 2);
  }

  // Cursor delta pill (bottom-right inside plot)
  if (fft && (cursors.xEnabled || cursors.yEnabled)) {
    const lines: string[] = [];
    if (cursors.xEnabled) {
      const f1 = fftUnitXToFreq(cursors.x1, fft);
      const f2 = fftUnitXToFreq(cursors.x2, fft);
      const df = Math.abs(f2 - f1);
      let xLine = `Δf ${formatFreq(df)}`;
      if (fft.ch1 && showCh1) {
        const s1 = sampleFftAtUnitX(fft.ch1, cursors.x1, fft);
        const s2 = sampleFftAtUnitX(fft.ch1, cursors.x2, fft);
        if (s1 && s2) {
          xLine += ` · CH1 Δ ${formatFftDelta(s2.value - s1.value, fftConfig.unit)}`;
        }
      }
      if (fft.ch2 && showCh2) {
        const s1 = sampleFftAtUnitX(fft.ch2, cursors.x1, fft);
        const s2 = sampleFftAtUnitX(fft.ch2, cursors.x2, fft);
        if (s1 && s2) {
          xLine += ` · CH2 Δ ${formatFftDelta(s2.value - s1.value, fftConfig.unit)}`;
        }
      }
      lines.push(xLine);
    }
    if (cursors.yEnabled) {
      const v1 = fftUnitYToValue(cursors.y1, fft);
      const v2 = fftUnitYToValue(cursors.y2, fft);
      lines.push(`Y Δ ${formatFftDelta(Math.abs(v2 - v1), fftConfig.unit)}`);
    }
    ctx.font = monoFont(11, fs);
    const lineH = Math.round(16 * fs);
    let maxW = 0;
    for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
    const bw = maxW + 14;
    const bh = lines.length * lineH + 8;
    const bx = rect.right - bw - 8;
    const by = rect.bottom - bh - 8;
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.pillBorder;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.pillText;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    lines.forEach((l, idx) => {
      ctx.fillText(l, bx + 7, by + 5 + idx * lineH);
    });
  }

  // Empty state card
  if (!fft) {
    const title = "Connect a Zeeweii scope or load a waveform capture for FFT Spectrum";
    const sub = "Try Demo: FFT Spectrum & Harmonics in Tools or drop a .zwcap / .zwdump file";
    ctx.font = "600 13px system-ui, -apple-system, Segoe UI, sans-serif";
    const titleW = ctx.measureText(title).width;
    ctx.font = "11.5px system-ui, -apple-system, Segoe UI, sans-serif";
    const subW = ctx.measureText(sub).width;
    const cardW = Math.min(width - 24, Math.max(titleW, subW) + 32);
    const cardH = 58;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    ctx.fillStyle = pal.emptyBg;
    ctx.strokeStyle = pal.emptyBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx - cardW / 2, cy - cardH / 2, cardW, cardH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.emptyTitle;
    ctx.font = "600 13px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(title, cx, cy - 10, cardW - 18);

    ctx.fillStyle = pal.emptySub;
    ctx.font = "11.5px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(sub, cx, cy + 11, cardW - 18);
  }

  if (fftHoverTooltip) {
    drawHoverProbeTooltip(
      ctx,
      rect,
      fftHoverTooltip.anchorX,
      fftHoverTooltip.anchorY,
      fftHoverTooltip.header,
      fftHoverTooltip.rows,
      pal,
      fs,
    );
  }

  return rect;
}

/**
 * Render an LCD screenshot or waveform capture (Y-T, XY, or FFT) to a crisp PNG Blob.
 */
export async function renderCapturePngBlob(
  capture: CaptureItem,
  opts: Omit<ScopeRenderOptions, "capture" | "view"> & {
    view?: PlotView;
    plotMode?: PlotMode;
    xySwapAxes?: boolean;
    xyData?: XyData | null;
    fftConfig?: FftConfig;
    fftResult?: FftResult | null;
  },
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  if (capture.kind === "lcd-screenshot" && capture.lcd) {
    canvas.width = capture.lcd.width;
    canvas.height = capture.lcd.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    const img = ctx.createImageData(capture.lcd.width, capture.lcd.height);
    img.data.set(capture.lcd.rgba);
    ctx.putImageData(img, 0, 0);
  } else if (opts.plotMode === "xy") {
    canvas.width = 860;
    canvas.height = 760;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    renderXyCanvas(ctx, 860, 760, {
      capture,
      scale: opts.scale,
      xyData: opts.xyData,
      swapAxes: opts.xySwapAxes,
      view: opts.view ?? { x: { lo: 0, hi: 1 }, y: { lo: 0, hi: 1 } },
      viewMode: opts.viewMode,
      showScales: opts.showScales,
      useVisibleSlice: opts.useVisibleSlice,
      cursors: opts.cursors,
      theme: opts.theme,
      ch1Color: opts.ch1Color,
      ch2Color: opts.ch2Color,
      persistence: opts.persistence,
      fontScale: opts.fontScale,
      eresBadge: opts.eresBadge,
    });
  } else if (opts.plotMode === "fft") {
    canvas.width = 1200;
    canvas.height = 600;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    renderFftCanvas(ctx, 1200, 600, {
      capture,
      scale: opts.scale,
      fftConfig: opts.fftConfig ?? DEFAULT_FFT_CONFIG,
      fftResult: opts.fftResult,
      view: opts.view ?? { x: { lo: 0, hi: 1 }, y: { lo: 0, hi: 1 } },
      showCh1: opts.showCh1,
      showCh2: opts.showCh2,
      showScales: opts.showScales,
      useVisibleSlice: opts.useVisibleSlice,
      cursors: opts.cursors,
      theme: opts.theme,
      ch1Color: opts.ch1Color,
      ch2Color: opts.ch2Color,
      fontScale: opts.fontScale,
    });
  } else {
    canvas.width = 1200;
    canvas.height = 600;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    renderScopeCanvas(ctx, 1200, 600, {
      ...opts,
      capture,
      view: opts.view ?? { x: { lo: 0, hi: 1 }, y: { lo: 0, hi: 1 } },
    });
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("canvas.toBlob returned null"));
    }, "image/png");
  });
}
