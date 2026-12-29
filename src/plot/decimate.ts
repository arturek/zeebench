/**
 * Renderer-neutral waveform decimation and dual-axis zoom/pan view math.
 *
 * Spike-preserving column min/max decimation & detent zoom model inspired by
 * wm-tools (`gui/src/plot.rs`).
 */

import { ADC_VALUE_MAX, SCREEN_HEIGHT_PX, SCREEN_TOP_ADC } from "../parsers/units.ts";

export interface ColumnSpan {
  start: number;
  end: number;
  min: number;
  max: number;
  /** True when the column's first sample <= last sample. */
  rising: boolean;
}

/**
 * Split `samples` into `columns` consecutive non-empty groups and return the
 * min/max span of each so single-sample spikes are never dropped.
 */
export function columnSpans(samples: ArrayLike<number>, columns: number): ColumnSpan[] {
  const n = samples.length;
  if (n === 0 || columns <= 0) return [];
  const cols = Math.min(Math.floor(columns), n);
  const out: ColumnSpan[] = new Array(cols);

  for (let c = 0; c < cols; c++) {
    const start = Math.floor((c * n) / cols);
    const end = Math.min(n, Math.max(start + 1, Math.floor(((c + 1) * n) / cols)));
    let lo = 255;
    let hi = 0;
    for (let i = start; i < end; i++) {
      const v = samples[i] ?? 0;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const first = samples[start] ?? 0;
    const last = samples[end - 1] ?? 0;
    out[c] = { start, end, min: lo, max: hi, rising: first <= last };
  }
  return out;
}

/**
 * Float32 variant of `columnSpans` for high-precision software Math channels.
 */
export function columnSpansFloat(samples: Float32Array, columns: number): ColumnSpan[] {
  const n = samples.length;
  if (n === 0 || columns <= 0) return [];
  const cols = Math.min(Math.floor(columns), n);
  const out: ColumnSpan[] = new Array(cols);

  for (let c = 0; c < cols; c++) {
    const start = Math.floor((c * n) / cols);
    const end = Math.min(n, Math.max(start + 1, Math.floor(((c + 1) * n) / cols)));
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let i = start; i < end; i++) {
      const v = samples[i] ?? 0;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const first = samples[start] ?? 0;
    const last = samples[end - 1] ?? 0;
    out[c] = { start, end, min: lo, max: hi, rising: first <= last };
  }
  return out;
}

/**
 * Simple centered moving average on Float32 samples for Smooth view mode.
 */
export function smoothFloatSamples(samples: Float32Array, windowRadius = 3): Float32Array {
  const n = samples.length;
  if (n === 0 || windowRadius <= 0) return samples.slice();
  const out = new Float32Array(n);
  let sum = 0;
  let count = 0;

  const initEnd = Math.min(n - 1, windowRadius);
  for (let i = 0; i <= initEnd; i++) {
    sum += samples[i] ?? 0;
    count++;
  }
  out[0] = sum / count;

  for (let i = 1; i < n; i++) {
    const addIdx = i + windowRadius;
    if (addIdx < n) {
      sum += samples[addIdx] ?? 0;
      count++;
    }
    const remIdx = i - windowRadius - 1;
    if (remIdx >= 0) {
      sum -= samples[remIdx] ?? 0;
      count--;
    }
    out[i] = sum / count;
  }
  return out;
}

/**
 * Return distinct sample values inside `samples[start..end]` in ascending order.
 */
export function distinctValues(samples: Uint8Array, start: number, end: number): number[] {
  const seen = new Uint8Array(256);
  for (let i = start; i < end; i++) {
    seen[samples[i] ?? 0] = 1;
  }
  const out: number[] = [];
  for (let v = 0; v < 256; v++) {
    if (seen[v] === 1) out.push(v);
  }
  return out;
}

/**
 * Simple centered moving average for Smooth view mode.
 */
export function smoothSamples(samples: Uint8Array, windowRadius = 3): Uint8Array {
  const n = samples.length;
  if (n === 0 || windowRadius <= 0) return samples.slice();
  const out = new Uint8Array(n);
  let sum = 0;
  let count = 0;

  // Initialize first window [0..min(n-1, r)]
  const initEnd = Math.min(n - 1, windowRadius);
  for (let i = 0; i <= initEnd; i++) {
    sum += samples[i] ?? 0;
    count++;
  }
  out[0] = Math.round(sum / count);

  for (let i = 1; i < n; i++) {
    const addIdx = i + windowRadius;
    if (addIdx < n) {
      sum += samples[addIdx] ?? 0;
      count++;
    }
    const remIdx = i - windowRadius - 1;
    if (remIdx >= 0) {
      sum -= samples[remIdx] ?? 0;
      count--;
    }
    out[i] = Math.round(sum / count);
  }
  return out;
}

export interface AxisLimits {
  readonly lo: number;
  readonly hi: number;
}

/** Time axis stays strictly inside [0, 1] of the capture. */
export const X_LIMITS: AxisLimits = { lo: 0, hi: 1 };

/**
 * Voltage axis may zoom out past the 200-px device screen [0, 1] to reveal the
 * full 0..255 ADC range.
 */
export const Y_LIMITS: AxisLimits = {
  lo: -SCREEN_TOP_ADC / SCREEN_HEIGHT_PX,
  hi: (ADC_VALUE_MAX - SCREEN_TOP_ADC) / SCREEN_HEIGHT_PX,
};

export interface AxisView {
  readonly lo: number;
  readonly hi: number;
}

export interface PlotView {
  readonly x: AxisView;
  readonly y: AxisView;
}

export const UNIT_AXIS: AxisView = { lo: 0, hi: 1 };
export const UNIT_VIEW: PlotView = { x: UNIT_AXIS, y: UNIT_AXIS };

const MIN_SPAN_FLOOR = 1e-6;

export function axisSpan(view: AxisView): number {
  return view.hi - view.lo;
}

export function isUnitAxis(view: AxisView): boolean {
  return Math.abs(view.lo) < 1e-9 && Math.abs(view.hi - 1) < 1e-9;
}

export function isUnitView(view: PlotView): boolean {
  return isUnitAxis(view.x) && isUnitAxis(view.y);
}

export function axisToScreen(view: AxisView, data: number): number {
  return (data - view.lo) / axisSpan(view);
}

export function axisToData(view: AxisView, screen: number): number {
  return view.lo + screen * axisSpan(view);
}

function clampWithin(lo: number, span: number, limits: AxisLimits): AxisView {
  const maxSpan = limits.hi - limits.lo;
  if (span >= maxSpan) {
    return { lo: limits.lo, hi: limits.hi };
  }
  const clampedLo = Math.max(limits.lo, Math.min(limits.hi - span, lo));
  return { lo: clampedLo, hi: clampedLo + span };
}

/**
 * Zoom an axis by `factor` (< 1 zooms in) around window fraction `anchor` in [0, 1].
 * Crossings through span = 1.0 snap cleanly to `UNIT_AXIS` (detent).
 */
export function zoomAxisAt(
  view: AxisView,
  anchor: number,
  factor: number,
  minSpan: number,
  limits: AxisLimits,
): AxisView {
  const clampedAnchor = Math.max(0, Math.min(1, anchor));
  const pivot = axisToData(view, clampedAnchor);
  const maxSpan = limits.hi - limits.lo;
  const effMin = Math.max(MIN_SPAN_FLOOR, Math.min(maxSpan, minSpan));
  const oldSpan = axisSpan(view);
  const nextSpan = Math.max(effMin, Math.min(maxSpan, oldSpan * factor));

  const unitAllowed = limits.lo <= 0 && limits.hi >= 1;
  if (unitAllowed && ((oldSpan < 1 && nextSpan >= 1) || (oldSpan > 1 && nextSpan <= 1))) {
    return UNIT_AXIS;
  }
  return clampWithin(pivot - clampedAnchor * nextSpan, nextSpan, limits);
}

export function panAxis(view: AxisView, delta: number, limits: AxisLimits): AxisView {
  return clampWithin(view.lo + delta, axisSpan(view), limits);
}

/**
 * Resize an axis window by moving either its `lo` (left/top) or `hi` (right/bottom)
 * edge to `target`, enforcing `minSpan` and `limits` while holding the opposite edge fixed.
 */
export function resizeAxisEdge(
  view: AxisView,
  edge: "lo" | "hi",
  target: number,
  minSpan: number,
  limits: AxisLimits,
): AxisView {
  const maxSpan = limits.hi - limits.lo;
  const effMin = Math.max(MIN_SPAN_FLOOR, Math.min(maxSpan, minSpan));
  if (edge === "lo") {
    const clampedLo = Math.max(limits.lo, Math.min(view.hi - effMin, target));
    return { lo: clampedLo, hi: view.hi };
  }
  const clampedHi = Math.min(limits.hi, Math.max(view.lo + effMin, target));
  return { lo: view.lo, hi: clampedHi };
}

/**
 * Map an axis span to a logarithmic slider position `t` in `[0, 1]`,
 * where `0` = zoomed fully out (`maxSpan`) and `1` = zoomed fully in (`minSpan`).
 */
export function axisSpanToSlider(span: number, minSpan: number, maxSpan: number): number {
  if (!(maxSpan > minSpan) || !(minSpan > 0) || !Number.isFinite(span)) return 0;
  const clamped = Math.max(minSpan, Math.min(maxSpan, span));
  return Math.max(0, Math.min(1, Math.log(maxSpan / clamped) / Math.log(maxSpan / minSpan)));
}

/**
 * Inverse of `axisSpanToSlider`: map a slider position `t` in `[0, 1]` to an axis span.
 */
export function sliderToAxisSpan(t: number, minSpan: number, maxSpan: number): number {
  if (!(maxSpan > minSpan) || !(minSpan > 0) || !Number.isFinite(t)) return maxSpan;
  const clampedT = Math.max(0, Math.min(1, t));
  return maxSpan * Math.pow(minSpan / maxSpan, clampedT);
}

/**
 * Set an axis span while keeping its center fixed (clamped to `limits`),
 * snapping cleanly to `UNIT_AXIS` when within `unitSnapTolerance` of `1.0`.
 */
export function setAxisSpanCentered(
  view: AxisView,
  nextSpan: number,
  minSpan: number,
  limits: AxisLimits,
  unitSnapTolerance = 0.03,
): AxisView {
  const maxSpan = limits.hi - limits.lo;
  const effMin = Math.max(MIN_SPAN_FLOOR, Math.min(maxSpan, minSpan));
  const clampedSpan = Math.max(effMin, Math.min(maxSpan, nextSpan));
  const unitAllowed = limits.lo <= 0 && limits.hi >= 1;
  if (unitAllowed && Math.abs(clampedSpan - 1) <= unitSnapTolerance) {
    return UNIT_AXIS;
  }
  const center = (view.lo + view.hi) / 2;
  return clampWithin(center - clampedSpan / 2, clampedSpan, limits);
}

/** Convert a screen-coordinate ADC byte (0..255) to unit Y (0 = top grid, 1 = bottom grid). */
export function screenByteToUnitY(screenByte: number): number {
  return (screenByte - SCREEN_TOP_ADC) / SCREEN_HEIGHT_PX;
}

/** Convert a unit Y coordinate (0 = top grid, 1 = bottom grid) to voltage. */
export function unitYToVolts(unitY: number, vPerDiv: number, vOffset: number): number {
  // unitY = 0 -> +4 div; unitY = 0.5 -> 0 div; unitY = 1 -> -4 div
  return vOffset + (0.5 - unitY) * 8 * vPerDiv;
}
