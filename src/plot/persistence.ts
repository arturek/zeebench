/**
 * Multi-frame digital-phosphor persistence accumulator for Y-T and XY live captures.
 *
 * Accumulates consecutive sweeps into canonical data-space Float32 density grids
 * (600×256 for Y-T; 256×256 for XY) so window resizes, zoom/pan, theme switches,
 * custom trace color changes, and high-resolution PNG exports all preserve the
 * accumulated phosphor image without losing frames or clipping off-screen headroom.
 */

import { extractXyData, type XyData } from "../dsp/xy.ts";
import {
  getSampleCount,
  toScreenChannel,
  resolveCaptureScale,
  type CaptureItem,
  type ManualScale,
  type ResolvedScale,
  type WaveformChannel,
} from "../model/capture.ts";
import { ADC_VALUE_MAX } from "../parsers/units.ts";

export type PersistenceMode = "off" | "1s" | "3s" | "10s" | "infinite";

export interface PersistenceModeOption {
  readonly mode: PersistenceMode;
  readonly label: string;
  readonly shortLabel: string;
  readonly tauSec: number | null; // null => infinite or off
}

export const PERSISTENCE_MODE_OPTIONS: readonly PersistenceModeOption[] = [
  { mode: "off", label: "Persist: Off", shortLabel: "Off", tauSec: null },
  { mode: "1s", label: "Persist: 1 s", shortLabel: "1s", tauSec: 1.0 },
  { mode: "3s", label: "Persist: 3 s", shortLabel: "3s", tauSec: 3.0 },
  { mode: "10s", label: "Persist: 10 s", shortLabel: "10s", tauSec: 10.0 },
  { mode: "infinite", label: "Persist: ∞", shortLabel: "∞", tauSec: null },
];

export const PERSIST_YT_WIDTH = 600;
export const PERSIST_YT_HEIGHT = 256; // Exact 0..255 raw screen-byte vertical resolution
export const PERSIST_XY_SIZE = 256; // Exact 0..255 × 0..255 screen-byte XY resolution

const DECAY_FLOOR = 0.004;
const MAX_DENSITY = 1e6;

export function normalizePersistenceMode(raw: unknown): PersistenceMode {
  if (raw === "1s" || raw === "3s" || raw === "10s" || raw === "infinite" || raw === "off") {
    return raw;
  }
  return "off";
}

export function getPersistenceTauSec(mode: PersistenceMode): number | null {
  switch (mode) {
    case "1s":
      return 1.0;
    case "3s":
      return 3.0;
    case "10s":
      return 10.0;
    default:
      return null;
  }
}

export function formatPersistenceShortLabel(mode: PersistenceMode): string {
  switch (mode) {
    case "1s":
      return "1s";
    case "3s":
      return "3s";
    case "10s":
      return "10s";
    case "infinite":
      return "∞";
    default:
      return "Off";
  }
}

export interface PersistencePlane {
  readonly width: number;
  readonly height: number;
  readonly counts: Float32Array;
  maxCount: number;
}

export interface PersistenceRenderData {
  readonly mode: PersistenceMode;
  readonly plotMode: "yt" | "xy";
  readonly frameCount: number;
  readonly ch1: PersistencePlane | null;
  readonly ch2: PersistencePlane | null;
  readonly xy: PersistencePlane | null;
}

export interface PersistenceCaptureOptions {
  readonly plotMode: "yt" | "xy";
  readonly mode: PersistenceMode;
  readonly manualScale: ManualScale;
  readonly useVisibleSlice: boolean;
  readonly xySwapAxes: boolean;
}

function createPlane(width: number, height: number): PersistencePlane {
  return {
    width,
    height,
    counts: new Float32Array(width * height),
    maxCount: 0,
  };
}

function clearPlane(plane: PersistencePlane): void {
  plane.counts.fill(0);
  plane.maxCount = 0;
}

function decayPlane(plane: PersistencePlane, factor: number): void {
  if (plane.maxCount === 0) return;
  const counts = plane.counts;
  let nextMax = 0;
  for (let i = 0; i < counts.length; i++) {
    const v = counts[i]!;
    if (v === 0) continue;
    const decayed = v * factor;
    if (decayed < DECAY_FLOOR) {
      counts[i] = 0;
    } else {
      counts[i] = decayed;
      if (decayed > nextMax) nextMax = decayed;
    }
  }
  plane.maxCount = nextMax;
}

function clampByte(v: number): number {
  const r = Math.round(v);
  if (r < 0) return 0;
  if (r > ADC_VALUE_MAX) return ADC_VALUE_MAX;
  return r;
}

function getEffectiveChannelSlice(
  capture: CaptureItem,
  ch: WaveformChannel,
  useVisibleSlice: boolean,
): WaveformChannel {
  ch = toScreenChannel(ch);
  if (ch.kind === "envelope") return ch;
  if (!useVisibleSlice || !capture.visibleRange) return ch;
  const start = Math.max(0, Math.min(ch.samples.length, capture.visibleRange.start));
  const end = Math.max(start, Math.min(ch.samples.length, capture.visibleRange.end));
  return { kind: "raw", samples: ch.samples.subarray(start, end) };
}

/**
 * Build a stable geometry signature so persistence automatically resets whenever
 * plot mode, timebase, vertical scale/offset, XY axis swap, or full-buffer view changes.
 */
export function buildPersistenceGeometryKey(
  plotMode: "yt" | "xy",
  scale: ResolvedScale,
  xySwapAxes: boolean,
  fullBufferActive: boolean,
): string {
  const fmt = (n: number): string => (Number.isFinite(n) ? n.toPrecision(6) : "NaN");
  if (plotMode === "xy") {
    return [
      "xy",
      xySwapAxes ? "swap" : "norm",
      fmt(scale.vPerDivCh1),
      fmt(scale.vOffCh1),
      fmt(scale.vPerDivCh2),
      fmt(scale.vOffCh2),
      fullBufferActive ? "full" : "win",
    ].join("|");
  }
  return [
    "yt",
    fmt(scale.tPerDivMs),
    fmt(scale.vPerDivCh1),
    fmt(scale.vOffCh1),
    fmt(scale.vPerDivCh2),
    fmt(scale.vOffCh2),
    fullBufferActive ? "full" : "win",
  ].join("|");
}

function stampLineSegment(
  scratch: Uint16Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  maxStep: number,
  maxRef: { value: number },
): void {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const steps = Math.max(dx, dy);
  if (steps <= 1) {
    if (x1 >= 0 && x1 < w && y1 >= 0 && y1 < h) {
      const idx = y1 * w + x1;
      const next = Math.min(65535, (scratch[idx] ?? 0) + 1);
      scratch[idx] = next;
      if (next > maxRef.value) maxRef.value = next;
    }
    return;
  }
  const clampedSteps = Math.min(steps, maxStep);
  for (let s = 1; s <= clampedSteps; s++) {
    const t = s / clampedSteps;
    const px = Math.round(x0 + (x1 - x0) * t);
    const py = Math.round(y0 + (y1 - y0) * t);
    if (px < 0 || px >= w || py < 0 || py >= h) continue;
    const idx = py * w + px;
    const next = Math.min(65535, (scratch[idx] ?? 0) + 1);
    scratch[idx] = next;
    if (next > maxRef.value) maxRef.value = next;
  }
}

function mergeNormalizedScratch(
  plane: PersistencePlane,
  scratch: Uint16Array,
  frameMax: number,
): void {
  if (frameMax <= 0) return;
  const counts = plane.counts;
  const invLogMax = 1 / Math.log1p(frameMax);
  let nextMax = plane.maxCount;
  for (let i = 0; i < scratch.length; i++) {
    const fc = scratch[i]!;
    if (fc === 0) continue;
    // Normalize every sweep to (0, 1] so 300-col ZWENV envelopes and 60k FPGA dumps
    // accumulate on the exact same intensity scale while preserving intra-frame density.
    const delta = fc === frameMax ? 1.0 : Math.log1p(fc) * invLogMax;
    const updated = Math.min(MAX_DENSITY, counts[i]! + delta);
    counts[i] = updated;
    if (updated > nextMax) nextMax = updated;
  }
  plane.maxCount = nextMax;
}

function stampYtChannelIntoScratch(
  channel: WaveformChannel,
  scratch: Uint16Array,
  w: number,
  h: number,
): number {
  scratch.fill(0);
  const maxRef = { value: 0 };

  const hit = (px: number, py: number): void => {
    if (px < 0 || px >= w || py < 0 || py >= h) return;
    const idx = py * w + px;
    const next = Math.min(65535, (scratch[idx] ?? 0) + 1);
    scratch[idx] = next;
    if (next > maxRef.value) maxRef.value = next;
  };

  if (channel.kind === "envelope") {
    const n = Math.min(channel.min.length, channel.max.length);
    if (n === 0) return 0;
    const denom = Math.max(1, n - 1);

    let prevGx = -1;
    let prevLo = 0;
    let prevHi = 0;
    let prevMid = 0;

    for (let i = 0; i < n; i++) {
      const gx = Math.round((i / denom) * (w - 1));
      const a = clampByte(channel.min[i] ?? 127);
      const b = clampByte(channel.max[i] ?? 127);
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const mid = Math.round((lo + hi) / 2);

      // Stamp the vertical min..max envelope bar at gx
      for (let y = lo; y <= hi; y++) {
        hit(gx, y);
      }

      // Bridge horizontally and vertically from previous column so steep edges stay continuous
      if (prevGx >= 0) {
        const dx = gx - prevGx;
        if (dx > 1) {
          for (let x = prevGx + 1; x < gx; x++) {
            const t = (x - prevGx) / dx;
            const bLo = Math.round(prevLo + (lo - prevLo) * t);
            const bHi = Math.round(prevHi + (hi - prevHi) * t);
            for (let y = bLo; y <= bHi; y++) {
              hit(x, y);
            }
          }
        }
        // If adjacent envelopes do not vertically overlap, bridge the edge cleanly
        if (prevHi < lo) {
          stampLineSegment(scratch, w, h, prevGx, prevHi, gx, lo, h, maxRef);
        } else if (hi < prevLo) {
          stampLineSegment(scratch, w, h, prevGx, prevLo, gx, hi, h, maxRef);
        } else if (dx > 0) {
          // Ensure midpoint trace continuity across neighboring columns
          stampLineSegment(scratch, w, h, prevGx, prevMid, gx, mid, h, maxRef);
        }
      }

      prevGx = gx;
      prevLo = lo;
      prevHi = hi;
      prevMid = mid;
    }

    // Clamp envelope per-frame hits to 1 so bridged overlap pixels don't double-weight
    for (let i = 0; i < scratch.length; i++) {
      if (scratch[i]! > 1) scratch[i] = 1;
    }
    return maxRef.value > 0 ? 1 : 0;
  }

  const samples = channel.samples;
  const n = samples.length;
  if (n === 0) return 0;
  const denom = Math.max(1, n - 1);
  const maxStep = n > 4 * w ? Math.min(h, 64) : h;

  let prevX = -1;
  let prevY = -1;
  for (let i = 0; i < n; i++) {
    const px = Math.round((i / denom) * (w - 1));
    const py = clampByte(samples[i] ?? 127);
    if (prevX >= 0) {
      stampLineSegment(scratch, w, h, prevX, prevY, px, py, maxStep, maxRef);
    } else {
      hit(px, py);
    }
    prevX = px;
    prevY = py;
  }

  return maxRef.value;
}

function stampXyIntoScratch(
  xBytes: ArrayLike<number>,
  yBytes: ArrayLike<number>,
  scratch: Uint16Array,
  size: number,
): number {
  scratch.fill(0);
  const n = Math.min(xBytes.length, yBytes.length);
  if (n === 0) return 0;
  const maxRef = { value: 0 };

  let prevX = -1;
  let prevY = -1;
  for (let i = 0; i < n; i++) {
    // Flip X byte so gx=0 is most-negative (left) and gx=255 is most-positive (right),
    // matching screenByteToXyUnitX(b) = 1 - screenByteToUnitY(b).
    const px = ADC_VALUE_MAX - clampByte(xBytes[i] ?? 127);
    const py = clampByte(yBytes[i] ?? 127);
    if (prevX >= 0) {
      stampLineSegment(scratch, size, size, prevX, prevY, px, py, size, maxRef);
    } else {
      const idx = py * size + px;
      scratch[idx] = 1;
      maxRef.value = 1;
    }
    prevX = px;
    prevY = py;
  }

  return maxRef.value;
}

/**
 * Stateful multi-frame phosphor accumulator reusable across live frames with zero GC churn.
 */
export class PhosphorPersistenceAccumulator {
  private readonly ch1Plane = createPlane(PERSIST_YT_WIDTH, PERSIST_YT_HEIGHT);
  private readonly ch2Plane = createPlane(PERSIST_YT_WIDTH, PERSIST_YT_HEIGHT);
  private readonly xyPlane = createPlane(PERSIST_XY_SIZE, PERSIST_XY_SIZE);
  private readonly ytScratch = new Uint16Array(PERSIST_YT_WIDTH * PERSIST_YT_HEIGHT);
  private readonly xyScratch = new Uint16Array(PERSIST_XY_SIZE * PERSIST_XY_SIZE);

  private activePlotMode: "yt" | "xy" = "yt";
  private geometryKey: string | null = null;
  private lastTimestampMs: number | null = null;
  private frames = 0;

  get frameCount(): number {
    return this.frames;
  }

  get plotMode(): "yt" | "xy" {
    return this.activePlotMode;
  }

  clear(): void {
    clearPlane(this.ch1Plane);
    clearPlane(this.ch2Plane);
    clearPlane(this.xyPlane);
    this.geometryKey = null;
    this.lastTimestampMs = null;
    this.frames = 0;
  }

  accumulateCapture(
    capture: CaptureItem,
    options: PersistenceCaptureOptions,
    timestampMs: number,
  ): number {
    const { plotMode, mode, manualScale, useVisibleSlice, xySwapAxes } = options;
    const scale = resolveCaptureScale(capture, manualScale);
    if (plotMode === "yt") {
      return this.accumulateYt(capture, scale, useVisibleSlice, mode, timestampMs);
    }

    const xy = extractXyData(capture, scale, useVisibleSlice, xySwapAxes);
    const range = capture.visibleRange;
    const fullBufferActive =
      !useVisibleSlice && range !== null && (range.start > 0 || range.end < getSampleCount(capture));
    return this.accumulateXy(xy, scale, xySwapAxes, fullBufferActive, mode, timestampMs);
  }

  /**
   * Accumulate one Y-T sweep into CH1/CH2 persistence planes.
   * Returns the updated accumulated frame count.
   */
  accumulateYt(
    capture: CaptureItem,
    scale: ResolvedScale,
    useVisibleSlice: boolean,
    mode: PersistenceMode,
    nowMs: number,
  ): number {
    if (mode === "off") {
      if (this.frames > 0) this.clear();
      return 0;
    }

    const totalPts =
      capture.ch1?.kind === "raw"
        ? capture.ch1.samples.length
        : capture.ch2?.kind === "raw"
          ? capture.ch2.samples.length
          : 0;
    const hasFullRange = Boolean(
      capture.visibleRange &&
        (capture.visibleRange.start > 0 || capture.visibleRange.end < totalPts),
    );
    const fullBufferActive = !useVisibleSlice && hasFullRange;
    const nextKey = buildPersistenceGeometryKey("yt", scale, false, fullBufferActive);

    if (this.activePlotMode !== "yt" || this.geometryKey !== nextKey) {
      this.clear();
      this.activePlotMode = "yt";
      this.geometryKey = nextKey;
    }

    this.applyDecay(mode, nowMs);

    let stamped = false;
    if (capture.ch1) {
      const slice1 = getEffectiveChannelSlice(capture, capture.ch1, useVisibleSlice);
      const fmax1 = stampYtChannelIntoScratch(
        slice1,
        this.ytScratch,
        PERSIST_YT_WIDTH,
        PERSIST_YT_HEIGHT,
      );
      if (fmax1 > 0) {
        mergeNormalizedScratch(this.ch1Plane, this.ytScratch, fmax1);
        stamped = true;
      }
    }
    if (capture.ch2) {
      const slice2 = getEffectiveChannelSlice(capture, capture.ch2, useVisibleSlice);
      const fmax2 = stampYtChannelIntoScratch(
        slice2,
        this.ytScratch,
        PERSIST_YT_WIDTH,
        PERSIST_YT_HEIGHT,
      );
      if (fmax2 > 0) {
        mergeNormalizedScratch(this.ch2Plane, this.ytScratch, fmax2);
        stamped = true;
      }
    } else if (this.ch2Plane.maxCount > 0) {
      clearPlane(this.ch2Plane);
    }

    this.lastTimestampMs = nowMs;
    if (stamped) {
      this.frames++;
    }
    return this.frames;
  }

  /**
   * Accumulate one XY (Lissajous) sweep into the XY persistence plane.
   * Returns the updated accumulated frame count.
   */
  accumulateXy(
    xy: XyData | null,
    scale: ResolvedScale,
    xySwapAxes: boolean,
    fullBufferActive: boolean,
    mode: PersistenceMode,
    nowMs: number,
  ): number {
    if (mode === "off" || !xy || xy.count === 0) {
      if (mode === "off" && this.frames > 0) this.clear();
      return this.frames;
    }

    const nextKey = buildPersistenceGeometryKey("xy", scale, xySwapAxes, fullBufferActive);
    if (this.activePlotMode !== "xy" || this.geometryKey !== nextKey) {
      this.clear();
      this.activePlotMode = "xy";
      this.geometryKey = nextKey;
    }

    this.applyDecay(mode, nowMs);

    const fmax = stampXyIntoScratch(xy.xBytes, xy.yBytes, this.xyScratch, PERSIST_XY_SIZE);
    if (fmax > 0) {
      mergeNormalizedScratch(this.xyPlane, this.xyScratch, fmax);
      this.frames++;
    }

    this.lastTimestampMs = nowMs;
    return this.frames;
  }

  /**
   * Build a lightweight read-only snapshot view for canvas rendering & PNG export.
   * Returns null when persistence is off or fewer than 2 sweeps have accumulated
   * (so single captures keep sample-exact rendering).
   */
  getRenderData(
    plotMode: "yt" | "xy",
    mode: PersistenceMode,
  ): PersistenceRenderData | null {
    if (mode === "off" || this.frames < 2 || this.activePlotMode !== plotMode) {
      return null;
    }
    return {
      mode,
      plotMode,
      frameCount: this.frames,
      ch1: plotMode === "yt" && this.ch1Plane.maxCount > 0 ? this.ch1Plane : null,
      ch2: plotMode === "yt" && this.ch2Plane.maxCount > 0 ? this.ch2Plane : null,
      xy: plotMode === "xy" && this.xyPlane.maxCount > 0 ? this.xyPlane : null,
    };
  }

  private applyDecay(mode: PersistenceMode, nowMs: number): void {
    const tau = getPersistenceTauSec(mode);
    if (tau === null || this.lastTimestampMs === null || this.frames === 0) {
      return;
    }
    const dtSec = Math.max(0, (nowMs - this.lastTimestampMs) / 1000);
    if (dtSec <= 0) return;
    // Clamp large pauses (e.g. tab switch) to avoid NaN/underflow issues while still decaying
    const factor = Math.exp(-Math.min(dtSec, tau * 12) / tau);
    if (this.activePlotMode === "yt") {
      decayPlane(this.ch1Plane, factor);
      decayPlane(this.ch2Plane, factor);
    } else {
      decayPlane(this.xyPlane, factor);
    }
  }
}

/** Replay an oldest-first history window as it appeared at its last capture. */
export async function replayWaveformPersistence(
  frames: readonly CaptureItem[],
  options: PersistenceCaptureOptions,
  signal: AbortSignal,
): Promise<PersistenceRenderData | null> {
  if (options.mode === "off" || frames.length < 2) return null;

  const accumulator = new PhosphorPersistenceAccumulator();
  let sliceStart = performance.now();
  for (const [index, frame] of frames.entries()) {
    if (signal.aborted) return null;
    accumulator.accumulateCapture(frame, options, Date.parse(frame.createdAt));

    // Yield between batches of full captures so the slider and live polling stay responsive.
    if (index < frames.length - 1 && performance.now() - sliceStart >= 8) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      sliceStart = performance.now();
    }
  }

  return accumulator.getRenderData(options.plotMode, options.mode);
}

/**
 * Shade a floating-point PersistencePlane into an RGBA pixel buffer with DPO-style
 * log-compressed intensity grading.
 *
 * - Dark theme: brightens dense overlapping cores toward a hot phosphor glow.
 * - Light theme: deepens dense overlapping cores for crisp contrast on white paper.
 * - Decay modes: values below 1.0 smoothly fade in alpha as trails age out.
 */
export function shadePersistenceRgba(
  plane: PersistencePlane,
  baseRgb: readonly [number, number, number],
  mode: PersistenceMode,
  theme: "dark" | "light" = "dark",
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(plane.width * plane.height * 4);
  if (plane.maxCount <= 0) return rgba;

  // Floor denominator at 1.0 so decayed values (< 1.0) genuinely fade instead of re-normalizing up
  const normMax = Math.max(1.0, plane.maxCount);
  const logMax = Math.log1p(normMax);
  const isDecay = mode !== "infinite" && mode !== "off";
  const [br, bg, bb] = baseRgb;

  for (let i = 0; i < plane.counts.length; i++) {
    const c = plane.counts[i]!;
    if (c < DECAY_FLOOR) continue;

    const norm = Math.min(1, Math.log1p(c) / logMax);
    const gamma = Math.pow(norm, 0.62);
    const decayAlphaScale = isDecay && c < 1.0 ? Math.min(1, Math.pow(c, 0.7)) : 1.0;

    const p = i * 4;
    if (theme === "light") {
      // On light canvas, deepen dense cores slightly while keeping low hits translucent
      const deep = Math.max(0, (gamma - 0.5) / 0.5) * 0.28;
      const mul = 1 - deep;
      rgba[p] = Math.max(0, Math.min(255, Math.round(br * mul)));
      rgba[p + 1] = Math.max(0, Math.min(255, Math.round(bg * mul)));
      rgba[p + 2] = Math.max(0, Math.min(255, Math.round(bb * mul)));
      rgba[p + 3] = Math.min(255, Math.round((0.26 + 0.74 * gamma) * decayAlphaScale * 255));
    } else {
      // Classic dark DPO phosphor glow with hot-core desaturation
      const hot = Math.max(0, (gamma - 0.62) / 0.38) * 0.58;
      rgba[p] = Math.min(255, Math.round(br * (0.45 + 0.55 * gamma) + (255 - br) * hot));
      rgba[p + 1] = Math.min(255, Math.round(bg * (0.45 + 0.55 * gamma) + (255 - bg) * hot));
      rgba[p + 2] = Math.min(255, Math.round(bb * (0.45 + 0.55 * gamma) + (255 - bb) * hot));
      rgba[p + 3] = Math.min(255, Math.round((0.30 + 0.70 * gamma) * decayAlphaScale * 255));
    }
  }

  return rgba;
}
