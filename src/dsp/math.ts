/**
 * Software-computed Math Channels & zero-phase digital filters for zeebench.
 *
 * Supports multiple independent Math waveforms (M1..M6), calibrated physical-unit
 * operations (CH1 − CH2, CH1 + CH2, CH1 × CH2, filtered CH1/CH2), zero-phase
 * Moving-Average / IIR Low-Pass filtering, and Auto / Match-CH1 / Match-CH2 / Manual
 * vertical scaling so filtered or derived traces can overlay 1:1 with source signals.
 */

import {
  captureTimeAtUnitX,
  captureTimeSpanS,
  captureTriggerUnitX,
  getSampleCount,
  sampleCodeToVolts,
  type CaptureItem,
  type ResolvedScale,
  type WaveformChannel,
} from "../model/capture.ts";
import { compileFormula, getFormulaError } from "./formula.ts";
import { SCREEN_CENTER_ADC, VERTICAL_DIVS, formatFreq, formatVolts } from "../parsers/units.ts";

export type MathOp = "sub" | "add" | "mul" | "ch1" | "ch2" | "func";
export type MathFilter = "none" | "moving-avg" | "lowpass";
export type MathUnit = "V" | "V²";
export type MathScaleMode = "auto" | "match-ch1" | "match-ch2" | "manual";

export const MAX_MATH_CHANNELS = 6;

export const MATH_FORMULA_DEFAULT = "sin(tau*f*t)";
export const DEFAULT_MATH_FREQ_HZ = 1000;

/** Variables available to a formula Math Channel (value order matches evaluation env). */
export const MATH_FORMULA_VARS: readonly string[] = [
  "t",
  "x",
  "i",
  "n",
  "dt",
  "f",
  "ch1",
  "ch2",
  ...Array.from({ length: MAX_MATH_CHANNELS }, (_, k) => `m${k + 1}`),
];

export interface MathFormulaExample {
  readonly label: string;
  readonly expr: string;
}

export const MATH_FORMULA_EXAMPLES: readonly MathFormulaExample[] = [
  { label: "Sine", expr: "sin(tau*f*t)" },
  { label: "Square", expr: "pulse(f*t, 0.5)" },
  { label: "Triangle", expr: "2/pi*asin(sin(tau*f*t))" },
  { label: "Sawtooth", expr: "2*(f*t - floor(f*t)) - 1" },
  { label: "3.3V PWM 25%", expr: "1.65 + 1.65*pulse(f*t, 0.25)" },
  { label: "Damped sine", expr: "exp(-abs(t)*f/2)*sin(tau*f*t)" },
  { label: "CH1 − M1 error", expr: "ch1 - m1" },
];

/** Returns null when `formula` is valid for a Math Channel, otherwise a readable error. */
export function getMathFormulaError(formula: string): string | null {
  return getFormulaError(formula, MATH_FORMULA_VARS);
}

export interface MathChannelConfig {
  id: string;
  name: string;
  enabled: boolean;
  op: MathOp;
  filter: MathFilter;
  /** Moving-average window size or low-pass smoothing taps (integer >= 3). */
  filterWindow: number;
  scaleMode: MathScaleMode;
  /** Manual vertical scale per division (V/div or V²/div) when scaleMode === "manual". */
  scalePerDiv: number;
  /** Manual vertical center offset (V or V²) when scaleMode === "manual". */
  offset: number;
  /** Custom hex trace color, or null to use the channel slot's theme default. */
  color: string | null;
  /** Expression used when op === "func" (variables: t, x, i, n, dt, f, ch1, ch2, m1..m6). */
  formula: string;
  /** Value of the `f` variable in formula channels. */
  freqHz: number;
}

/** Legacy single-channel config shape kept for transparent localStorage migration. */
export interface LegacyMathConfig {
  enabled?: boolean;
  op?: MathOp;
  filter?: MathFilter;
  filterWindow?: number;
  autoScale?: boolean;
  scaleMode?: MathScaleMode;
  scalePerDiv?: number;
  offset?: number;
}

export const MATH_PALETTE_DARK: readonly string[] = [
  "#c084fc", // M1: Violet
  "#fb923c", // M2: Orange
  "#34d399", // M3: Emerald
  "#f87171", // M4: Coral Red
  "#60a5fa", // M5: Sky Blue
  "#a3e635", // M6: Lime
];

export const MATH_PALETTE_LIGHT: readonly string[] = [
  "#7c3aed", // M1: Deep Violet
  "#ea580c", // M2: Deep Orange
  "#059669", // M3: Deep Emerald
  "#dc2626", // M4: Crimson
  "#2563eb", // M5: Royal Blue
  "#65a30d", // M6: Olive Lime
];

export function getDefaultMathColor(slotIndex: number, theme: "dark" | "light"): string {
  const list = theme === "light" ? MATH_PALETTE_LIGHT : MATH_PALETTE_DARK;
  const idx = ((slotIndex % list.length) + list.length) % list.length;
  return list[idx]!;
}

export function createMathChannelConfig(
  slotNumber: number,
  overrides: Partial<MathChannelConfig> = {},
): MathChannelConfig {
  const num = Math.max(1, Math.floor(slotNumber));
  return {
    id: `m${num}`,
    name: `M${num}`,
    enabled: false,
    op: "sub",
    filter: "none",
    filterWindow: 17,
    scaleMode: "auto",
    scalePerDiv: 1.0,
    offset: 0.0,
    color: null,
    formula: MATH_FORMULA_DEFAULT,
    freqHz: DEFAULT_MATH_FREQ_HZ,
    ...overrides,
  };
}

export const DEFAULT_MATH_CONFIG: MathChannelConfig = createMathChannelConfig(1);

export const DEFAULT_MATH_CHANNELS: readonly MathChannelConfig[] = [DEFAULT_MATH_CONFIG];

/** Allocate a new Math channel config with the next unused M1..M6 name and sensible defaults. */
export function createNextMathChannel(
  existing: readonly MathChannelConfig[],
  hasCh2 = true,
): MathChannelConfig {
  const usedIds = new Set(existing.map((c) => c.id));
  let num = 1;
  while (usedIds.has(`m${num}`)) num++;

  const usedOps = new Set(existing.map((c) => c.op));
  let op: MathOp;
  let filter: MathFilter = "none";
  let scaleMode: MathScaleMode = "auto";

  if (!hasCh2) {
    op = "ch1";
    filter = "lowpass";
    scaleMode = "match-ch1";
  } else if (!usedOps.has("ch1")) {
    op = "ch1";
    filter = "lowpass";
    scaleMode = "match-ch1";
  } else if (!usedOps.has("ch2")) {
    op = "ch2";
    filter = "lowpass";
    scaleMode = "match-ch2";
  } else if (!usedOps.has("sub")) {
    op = "sub";
  } else if (!usedOps.has("add")) {
    op = "add";
  } else if (!usedOps.has("mul")) {
    op = "mul";
  } else {
    op = "ch1";
    filter = "moving-avg";
    scaleMode = "match-ch1";
  }

  return createMathChannelConfig(num, {
    enabled: true,
    op,
    filter,
    scaleMode,
  });
}

export function normalizeMathChannel(
  raw: Partial<MathChannelConfig> & { autoScale?: boolean },
  index: number,
): MathChannelConfig {
  const fallback = createMathChannelConfig(index + 1);
  const op: MathOp =
    raw.op === "sub" ||
    raw.op === "add" ||
    raw.op === "mul" ||
    raw.op === "ch1" ||
    raw.op === "ch2" ||
    raw.op === "func"
      ? raw.op
      : fallback.op;
  const filter: MathFilter =
    raw.filter === "none" || raw.filter === "moving-avg" || raw.filter === "lowpass"
      ? raw.filter
      : fallback.filter;
  let scaleMode: MathScaleMode;
  if (
    raw.scaleMode === "auto" ||
    raw.scaleMode === "match-ch1" ||
    raw.scaleMode === "match-ch2" ||
    raw.scaleMode === "manual"
  ) {
    scaleMode = raw.scaleMode;
  } else if (typeof raw.autoScale === "boolean") {
    scaleMode = raw.autoScale ? "auto" : "manual";
  } else {
    scaleMode = fallback.scaleMode;
  }
  // Product (V²) cannot sync with voltage V/div scales
  if (op === "mul" && (scaleMode === "match-ch1" || scaleMode === "match-ch2")) {
    scaleMode = "auto";
  }
  return {
    id: typeof raw.id === "string" && raw.id.length > 0 ? raw.id : fallback.id,
    name: typeof raw.name === "string" && raw.name.length > 0 ? raw.name : fallback.name,
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : fallback.enabled,
    op,
    filter,
    filterWindow:
      typeof raw.filterWindow === "number" && Number.isFinite(raw.filterWindow)
        ? Math.max(3, Math.floor(raw.filterWindow))
        : fallback.filterWindow,
    scaleMode,
    scalePerDiv:
      typeof raw.scalePerDiv === "number" && Number.isFinite(raw.scalePerDiv) && raw.scalePerDiv > 0
        ? raw.scalePerDiv
        : fallback.scalePerDiv,
    offset:
      typeof raw.offset === "number" && Number.isFinite(raw.offset) ? raw.offset : fallback.offset,
    color: typeof raw.color === "string" && raw.color.length > 0 ? raw.color : null,
    formula:
      typeof raw.formula === "string" && raw.formula.trim().length > 0
        ? raw.formula.slice(0, 512)
        : fallback.formula,
    freqHz:
      typeof raw.freqHz === "number" && Number.isFinite(raw.freqHz) && raw.freqHz > 0
        ? raw.freqHz
        : fallback.freqHz,
  };
}

export interface MathOpDef {
  op: MathOp;
  label: string;
  shortLabel: string;
  unit: MathUnit;
  needsCh1: boolean;
  needsCh2: boolean;
  csvSuffix: string;
}

export const MATH_OPS: readonly MathOpDef[] = [
  {
    op: "sub",
    label: "CH1 − CH2 (Diff)",
    shortLabel: "CH1−CH2",
    unit: "V",
    needsCh1: true,
    needsCh2: true,
    csvSuffix: "ch1_minus_ch2_V",
  },
  {
    op: "add",
    label: "CH1 + CH2 (Sum)",
    shortLabel: "CH1+CH2",
    unit: "V",
    needsCh1: true,
    needsCh2: true,
    csvSuffix: "ch1_plus_ch2_V",
  },
  {
    op: "mul",
    label: "CH1 × CH2 (Power)",
    shortLabel: "CH1×CH2",
    unit: "V²",
    needsCh1: true,
    needsCh2: true,
    csvSuffix: "ch1_mul_ch2_V2",
  },
  {
    op: "ch1",
    label: "CH1 (Filtered)",
    shortLabel: "CH1",
    unit: "V",
    needsCh1: true,
    needsCh2: false,
    csvSuffix: "ch1_filtered_V",
  },
  {
    op: "ch2",
    label: "CH2 (Filtered)",
    shortLabel: "CH2",
    unit: "V",
    needsCh1: false,
    needsCh2: true,
    csvSuffix: "ch2_filtered_V",
  },
  {
    op: "func",
    label: "Formula f(t, ch1, ch2, m1…)",
    shortLabel: "f(t)",
    unit: "V",
    needsCh1: false,
    needsCh2: false,
    csvSuffix: "formula_V",
  },
];

export interface MathFilterDef {
  filter: MathFilter;
  label: string;
  shortLabel: string;
}

export const MATH_FILTERS: readonly MathFilterDef[] = [
  { filter: "none", label: "None (Raw)", shortLabel: "" },
  { filter: "moving-avg", label: "Moving Average", shortLabel: "MA" },
  { filter: "lowpass", label: "Low-Pass (IIR)", shortLabel: "LPF" },
];

export const MATH_FILTER_WINDOWS: readonly number[] = [3, 5, 9, 17, 33, 65, 129, 257, 501];

export interface MathStats {
  count: number;
  min: number;
  max: number;
  pkPk: number;
  avg: number;
  rms: number;
}

export interface ComputedMathTrace {
  id: string;
  name: string;
  slotIndex: number;
  color: string | null;
  op: MathOp;
  filter: MathFilter;
  filterWindow: number;
  label: string;
  shortLabel: string;
  unit: MathUnit;
  csvColumn: string;
  samples: Float32Array;
  scaleMode: MathScaleMode;
  scaleSyncTag: string | null;
  scalePerDiv: number;
  offset: number;
  stats: MathStats;
  cutoffHz: number | null;
}

export interface MathSampleReadout {
  index: number;
  value: number;
  unitY: number;
}

export function getMathOpDef(op: MathOp): MathOpDef {
  return MATH_OPS.find((d) => d.op === op) ?? MATH_OPS[0]!;
}

export function formatMathValue(value: number, unit: MathUnit): string {
  if (unit === "V") return formatVolts(value);
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs === 0) return "0.00V²";
  if (abs < 0.99995e-3) return `${(value * 1e6).toFixed(1)}µV²`;
  if (abs < 0.99995) return `${(value * 1e3).toFixed(1)}mV²`;
  if (abs < 10) return `${value.toFixed(2)}V²`;
  if (abs < 100) return `${value.toFixed(1)}V²`;
  if (abs < 1000) return `${value.toFixed(0)}V²`;
  return `${(value / 1e3).toFixed(2)}kV²`;
}

/** Convert a physical Math value (V or V²) to unit Y (0 = top grid, 0.5 = center, 1 = bottom grid). */
export function mathValueToUnitY(value: number, scalePerDiv: number, offset: number): number {
  if (!Number.isFinite(scalePerDiv) || scalePerDiv <= 0) return 0.5;
  return 0.5 - (value - offset) / (VERTICAL_DIVS * scalePerDiv);
}

/** Convert unit Y (0 = top grid, 1 = bottom grid) to a physical Math value. */
export function unitYToMathValue(unitY: number, scalePerDiv: number, offset: number): number {
  return offset + (0.5 - unitY) * VERTICAL_DIVS * scalePerDiv;
}

/**
 * Centered moving average (zero-phase boxcar filter) computed via Float64 prefix sums
 * for O(N) performance and zero accumulated rounding drift on 60k-sample captures.
 */
export function applyMovingAverage(samples: Float32Array, windowSize: number): Float32Array {
  const n = samples.length;
  const w = Math.max(1, Math.floor(windowSize));
  if (n === 0 || w <= 1) return samples.slice();

  const radius = Math.floor(w / 2);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i]! + samples[i]!;
  }

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n - 1, i + radius);
    out[i] = (prefix[hi + 1]! - prefix[lo]!) / (hi - lo + 1);
  }
  return out;
}

/**
 * Zero-phase forward-backward 1-pole IIR low-pass filter (filtfilt-style EMA).
 * Preserves DC gain and keeps edges time-aligned with raw CH1/CH2 traces.
 */
export function applyZeroPhaseLowPass(samples: Float32Array, windowSize: number): Float32Array {
  const n = samples.length;
  const w = Math.max(1, Math.floor(windowSize));
  if (n === 0 || w <= 1) return samples.slice();

  const alpha = Math.min(1, Math.max(1e-4, 2 / (w + 1)));
  const fwd = new Float64Array(n);
  fwd[0] = samples[0]!;
  for (let i = 1; i < n; i++) {
    fwd[i] = fwd[i - 1]! + alpha * (samples[i]! - fwd[i - 1]!);
  }

  const out = new Float32Array(n);
  let prev = fwd[n - 1]!;
  out[n - 1] = prev;
  for (let i = n - 2; i >= 0; i--) {
    prev = prev + alpha * (fwd[i]! - prev);
    out[i] = prev;
  }
  return out;
}

/**
 * Estimate the -3 dB cutoff frequency of the selected filter for a known sample rate.
 */
export function estimateFilterCutoffHz(
  filter: MathFilter,
  windowSize: number,
  sampleRateHz: number,
): number | null {
  const w = Math.max(1, Math.floor(windowSize));
  if (filter === "none" || w <= 1 || !Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return null;
  }
  if (filter === "moving-avg") {
    const effLen = 2 * Math.floor(w / 2) + 1;
    if (effLen <= 1) return null;
    return (0.442946 / Math.sqrt(effLen * effLen - 1)) * sampleRateHz;
  }
  const alpha = Math.min(1, Math.max(1e-4, 2 / (w + 1)));
  if (alpha >= 1) return null;
  const cosWc = 1 - ((Math.SQRT2 - 1) * alpha * alpha) / (2 * (1 - alpha));
  if (cosWc <= -1 || cosWc >= 1) return null;
  return (Math.acos(cosWc) / (2 * Math.PI)) * sampleRateHz;
}

/** Round `value` up to the next standard 1-2-5 oscilloscope step (1, 2, 5 × 10^k). */
export function next125Step(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const exp = Math.floor(Math.log10(value));
  const pow10 = Math.pow(10, exp);
  const norm = value / pow10;
  let mult: number;
  if (norm <= 1.0001) mult = 1;
  else if (norm <= 2.0001) mult = 2;
  else if (norm <= 5.0001) mult = 5;
  else mult = 10;
  const step = mult * pow10;
  return Number(step.toPrecision(4));
}

/**
 * Choose a clean 1-2-5 vertical scale/div and offset for a Math channel so it
 * comfortably fills ~6 of the 8 vertical divisions without clipping.
 */
export function chooseAutoMathScale(
  min: number,
  max: number,
): { scalePerDiv: number; offset: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { scalePerDiv: 1, offset: 0 };
  }
  const span = max - min;
  const mid = (min + max) / 2;

  if (span < 1e-9) {
    const absMid = Math.abs(mid);
    if (absMid < 1e-9) return { scalePerDiv: 1, offset: 0 };
    return { scalePerDiv: next125Step(absMid / 2), offset: 0 };
  }

  const maxAbs = Math.max(Math.abs(min), Math.abs(max));
  const zeroScale = next125Step(maxAbs / 3.5);
  const midScale = next125Step(span / 6);

  if (zeroScale <= midScale * 2.01) {
    return { scalePerDiv: zeroScale, offset: 0 };
  }

  const halfStep = midScale * 0.5;
  const snappedOffset = Number((Math.round(mid / halfStep) * halfStep).toPrecision(5));
  return { scalePerDiv: midScale, offset: snappedOffset };
}

function extractVolts(
  capture: CaptureItem,
  ch: WaveformChannel,
  vPerDiv: number,
  vOffset: number,
  useVisibleSlice: boolean,
): Float32Array {
  if (ch.kind === "envelope") {
    const n = Math.min(ch.min.length, ch.max.length);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const mid = ((ch.min[i] ?? SCREEN_CENTER_ADC) + (ch.max[i] ?? SCREEN_CENTER_ADC)) / 2;
      out[i] = sampleCodeToVolts(ch, mid, vPerDiv, vOffset);
    }
    return out;
  }

  const slice =
    useVisibleSlice && capture.visibleRange
      ? ch.samples.subarray(capture.visibleRange.start, capture.visibleRange.end)
      : ch.samples;
  const n = slice.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = sampleCodeToVolts(ch, slice[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
  }
  return out;
}

export function computeFloatStats(samples: Float32Array): MathStats | null {
  const n = samples.length;
  if (n === 0) return null;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    sumSq += v * v;
  }
  return {
    count: n,
    min,
    max,
    pkPk: max - min,
    avg: sum / n,
    rms: Math.sqrt(sumSq / n),
  };
}

export interface MathComputeContext {
  /** Time-zero position in unit X; undefined falls back to the trigger position. */
  timeZeroUnitX?: number | null;
  /** Already computed Math channel samples keyed by lower-cased channel id. */
  refs?: ReadonlyMap<string, Float32Array>;
}

function computeFormulaSamples(
  capture: CaptureItem,
  scale: ResolvedScale,
  config: MathChannelConfig,
  useVisibleSlice: boolean,
  ctx: MathComputeContext,
): Float32Array | null {
  let compiled;
  try {
    compiled = compileFormula(config.formula, MATH_FORMULA_VARS);
  } catch {
    return null;
  }
  const n =
    useVisibleSlice && capture.visibleRange
      ? capture.visibleRange.end - capture.visibleRange.start
      : getSampleCount(capture);
  if (n <= 0) return null;

  const used = compiled.usedVars;
  const sources: { slot: number; data: Float32Array }[] = [];
  for (const [name, ch, vDiv, vOff] of [
    ["ch1", capture.ch1, scale.vPerDivCh1, scale.vOffCh1],
    ["ch2", capture.ch2, scale.vPerDivCh2, scale.vOffCh2],
  ] as const) {
    if (!used.has(name)) continue;
    if (!ch) return null;
    const data = extractVolts(capture, ch, vDiv, vOff, useVisibleSlice);
    if (data.length !== n) return null;
    sources.push({ slot: MATH_FORMULA_VARS.indexOf(name), data });
  }
  for (let k = 1; k <= MAX_MATH_CHANNELS; k++) {
    const name = `m${k}`;
    if (!used.has(name)) continue;
    const data = ctx.refs?.get(name);
    if (!data || data.length !== n) return null;
    sources.push({ slot: MATH_FORMULA_VARS.indexOf(name), data });
  }

  const tz =
    ctx.timeZeroUnitX !== undefined
      ? ctx.timeZeroUnitX
      : captureTriggerUnitX(capture, scale, useVisibleSlice);
  const spanS = captureTimeSpanS(capture, scale);
  const dt = n > 1 ? spanS / (n - 1) : 0;
  const env = new Float64Array(MATH_FORMULA_VARS.length);
  env[3] = n;
  env[4] = dt;
  env[5] = config.freqHz;
  const out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const ux = n > 1 ? k / (n - 1) : 0;
    env[0] = captureTimeAtUnitX(capture, scale, ux, tz);
    env[1] = ux;
    env[2] = k;
    for (const s of sources) env[s.slot] = s.data[k]!;
    const v = compiled.evaluate(env);
    out[k] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

/**
 * Evaluate a single Math Channel configuration for `capture`.
 * Returns `null` if disabled, capture is an LCD screenshot, or required channel(s) are absent.
 */
export function computeMathTrace(
  capture: CaptureItem | null,
  scale: ResolvedScale,
  config: MathChannelConfig,
  useVisibleSlice: boolean,
  slotIndex = 0,
  ctx: MathComputeContext = {},
): ComputedMathTrace | null {
  if (!config.enabled || !capture || capture.kind === "lcd-screenshot") {
    return null;
  }
  if (capture.timing && (capture.ch1?.kind === "envelope" || capture.ch2?.kind === "envelope")) return null;

  const opDef = getMathOpDef(config.op);
  if (opDef.needsCh1 && !capture.ch1) return null;
  if (opDef.needsCh2 && !capture.ch2) return null;

  let rawOut: Float32Array;
  if (config.op === "func") {
    const f = computeFormulaSamples(capture, scale, config, useVisibleSlice, ctx);
    if (!f) return null;
    rawOut = f;
  } else if (config.op === "ch1") {
    rawOut = extractVolts(capture, capture.ch1!, scale.vPerDivCh1, scale.vOffCh1, useVisibleSlice);
  } else if (config.op === "ch2") {
    rawOut = extractVolts(capture, capture.ch2!, scale.vPerDivCh2, scale.vOffCh2, useVisibleSlice);
  } else {
    const v1 = extractVolts(
      capture,
      capture.ch1!,
      scale.vPerDivCh1,
      scale.vOffCh1,
      useVisibleSlice,
    );
    const v2 = extractVolts(
      capture,
      capture.ch2!,
      scale.vPerDivCh2,
      scale.vOffCh2,
      useVisibleSlice,
    );
    const n = Math.min(v1.length, v2.length);
    if (n === 0) return null;
    rawOut = new Float32Array(n);
    if (config.op === "sub") {
      for (let i = 0; i < n; i++) rawOut[i] = v1[i]! - v2[i]!;
    } else if (config.op === "add") {
      for (let i = 0; i < n; i++) rawOut[i] = v1[i]! + v2[i]!;
    } else {
      for (let i = 0; i < n; i++) rawOut[i] = v1[i]! * v2[i]!;
    }
  }

  if (rawOut.length === 0) return null;

  const filterWindow = Math.max(3, Math.floor(config.filterWindow || 17));
  let samples: Float32Array;
  if (config.filter === "moving-avg") {
    samples = applyMovingAverage(rawOut, filterWindow);
  } else if (config.filter === "lowpass") {
    samples = applyZeroPhaseLowPass(rawOut, filterWindow);
  } else {
    samples = rawOut;
  }

  const stats = computeFloatStats(samples);
  if (!stats) return null;

  // Resolve vertical scale & offset according to scaleMode
  let effectiveMode: MathScaleMode = config.scaleMode;
  if (opDef.unit !== "V" && (effectiveMode === "match-ch1" || effectiveMode === "match-ch2")) {
    effectiveMode = "auto";
  }

  let scalePerDiv: number;
  let offset: number;
  let scaleSyncTag: string | null = null;

  if (effectiveMode === "match-ch1") {
    scalePerDiv = scale.vPerDivCh1 > 0 ? scale.vPerDivCh1 : 1;
    offset = scale.vOffCh1;
    scaleSyncTag = "=CH1";
  } else if (effectiveMode === "match-ch2") {
    scalePerDiv = scale.vPerDivCh2 > 0 ? scale.vPerDivCh2 : 1;
    offset = scale.vOffCh2;
    scaleSyncTag = "=CH2";
  } else if (
    effectiveMode === "manual" &&
    Number.isFinite(config.scalePerDiv) &&
    config.scalePerDiv > 0
  ) {
    scalePerDiv = config.scalePerDiv;
    offset = Number.isFinite(config.offset) ? config.offset : 0;
  } else {
    const auto = chooseAutoMathScale(stats.min, stats.max);
    scalePerDiv = auto.scalePerDiv;
    offset = auto.offset;
  }

  const sampleRateHz = capture.timing ? 1 / capture.timing.stepS : capture.scopeState?.sampleRateHz ?? 0;
  const cutoffHz = estimateFilterCutoffHz(config.filter, filterWindow, sampleRateHz);

  const filterTag =
    config.filter === "moving-avg"
      ? `MA(${filterWindow})`
      : config.filter === "lowpass"
        ? cutoffHz
          ? `LPF ${formatFreq(cutoffHz)}`
          : `LPF(${filterWindow})`
        : "";

  const baseLabel =
    config.op === "func"
      ? `f(t)= ${config.formula.length > 28 ? `${config.formula.slice(0, 27)}…` : config.formula}`
      : opDef.shortLabel;
  const label = filterTag ? `${baseLabel} · ${filterTag}` : baseLabel;

  return {
    id: config.id,
    name: config.name,
    slotIndex,
    color: config.color,
    op: config.op,
    filter: config.filter,
    filterWindow,
    label,
    shortLabel: config.op === "func" ? config.name : opDef.shortLabel,
    unit: opDef.unit,
    csvColumn: `${config.id}_${opDef.csvSuffix}`,
    samples,
    scaleMode: effectiveMode,
    scaleSyncTag,
    scalePerDiv,
    offset,
    stats,
    cutoffHz,
  };
}

/**
 * Compute all enabled Math channels for `capture` in slot order.
 */
export function computeMathTraces(
  capture: CaptureItem | null,
  scale: ResolvedScale,
  configs: readonly MathChannelConfig[],
  useVisibleSlice: boolean,
  timeZeroUnitX?: number | null,
): ComputedMathTrace[] {
  const results: (ComputedMathTrace | null)[] = configs.map(() => null);
  const refs = new Map<string, Float32Array>();
  const ctx: MathComputeContext = { refs };
  if (timeZeroUnitX !== undefined) ctx.timeZeroUnitX = timeZeroUnitX;

  // Multi-pass so formula channels can reference later-listed channels (m1..m6).
  let progress = true;
  while (progress) {
    progress = false;
    for (let i = 0; i < configs.length; i++) {
      const cfg = configs[i];
      if (!cfg || results[i]) continue;
      const trace = computeMathTrace(capture, scale, cfg, useVisibleSlice, i, ctx);
      if (trace) {
        results[i] = trace;
        refs.set(cfg.id.toLowerCase(), trace.samples);
        progress = true;
      }
    }
  }
  return results.filter((t): t is ComputedMathTrace => t !== null);
}

/** Sample a computed Math trace at unit horizontal coordinate `unitX` in [0, 1]. */
export function sampleMathAtUnitX(
  mathTrace: ComputedMathTrace | null,
  unitX: number,
): MathSampleReadout | null {
  if (!mathTrace || mathTrace.samples.length === 0) return null;
  const clamped = Math.max(0, Math.min(1, unitX));
  const idx = Math.round(clamped * (mathTrace.samples.length - 1));
  const value = mathTrace.samples[idx] ?? 0;
  return {
    index: idx,
    value,
    unitY: mathValueToUnitY(value, mathTrace.scalePerDiv, mathTrace.offset),
  };
}
