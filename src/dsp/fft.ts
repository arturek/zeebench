/**
 * Clean-room Radix-2 Cooley-Tukey FFT Spectrum Analyzer for zeebench.
 *
 * Features:
 *  - Hann, Blackman, ISO 18431-2 Flat-top, and Rectangular window functions
 *    with exact coherent-gain amplitude calibration and ENBW reporting
 *  - dBV, dBm (50 / 75 / 600 Ohm), and linear Vrms magnitude scales
 *  - Linear & Logarithmic frequency axis mapping
 *  - Sub-bin parabolic peak detection with non-maximum suppression
 *  - Fundamental tracking, H1..H10 harmonic table, THD (% and dB), and SFDR (dBc)
 *  - Calibrated FFT CSV export
 */

import {
  sampleCodeToVolts,
  type CaptureItem,
  type ResolvedScale,
  type WaveformChannel,
} from "../model/capture.ts";
import {
  HORIZONTAL_DIVS,
  SCREEN_CENTER_ADC,
  formatVolts,
} from "../parsers/units.ts";
import { axisToData, type AxisView } from "../plot/decimate.ts";

export type FftWindowKind = "hann" | "blackman" | "flattop" | "rectangular";
export type FftUnit = "dbv" | "dbm" | "vrms";
export type FftFreqScale = "linear" | "log";
export type FftSizeOption = 0 | 1024 | 2048 | 4096 | 8192 | 16384 | 32768 | 65536;
export type FftDbPerDiv = 5 | 10 | 15 | 20;
export type FftImpedanceOhm = 50 | 75 | 600;
export type FftSourceChannel = "ch1" | "ch2";

export interface FftConfig {
  window: FftWindowKind;
  unit: FftUnit;
  impedanceOhm: FftImpedanceOhm;
  freqScale: FftFreqScale;
  /** 0 = Auto (next power of 2 covering capture, clamped to [64, 65536]). */
  fftSize: FftSizeOption;
  dbPerDiv: FftDbPerDiv;
  removeDc: boolean;
  showPeaks: boolean;
  maxPeaks: number;
  showHarmonics: boolean;
  analysisChannel: FftSourceChannel;
}

export const DEFAULT_FFT_CONFIG: FftConfig = {
  window: "hann",
  unit: "dbv",
  impedanceOhm: 50,
  freqScale: "linear",
  fftSize: 0,
  dbPerDiv: 15,
  removeDc: true,
  showPeaks: true,
  maxPeaks: 5,
  showHarmonics: true,
  analysisChannel: "ch1",
};

export interface FftWindowMeta {
  readonly kind: FftWindowKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly mainLobeHalfBins: number;
  readonly description: string;
}

export const FFT_WINDOWS: readonly FftWindowMeta[] = [
  {
    kind: "hann",
    label: "Hann",
    shortLabel: "Hann",
    mainLobeHalfBins: 2,
    description: "General-purpose balance of frequency resolution and -31.5 dB sidelobes",
  },
  {
    kind: "blackman",
    label: "Blackman",
    shortLabel: "Blackman",
    mainLobeHalfBins: 3,
    description: "Low -58 dB sidelobes for harmonic, THD, and small-spur inspection",
  },
  {
    kind: "flattop",
    label: "Flat-top",
    shortLabel: "Flat-top",
    mainLobeHalfBins: 5,
    description: "Ultra-flat passband (<0.01 dB scalloping error) for precise peak amplitude",
  },
  {
    kind: "rectangular",
    label: "Rectangular (None)",
    shortLabel: "Rect",
    mainLobeHalfBins: 1,
    description: "Narrowest main lobe for coherent / exact-cycle captures (high leakage)",
  },
];

export const FFT_SIZES: readonly { value: FftSizeOption; label: string }[] = [
  { value: 0, label: "Auto" },
  { value: 1024, label: "1,024" },
  { value: 2048, label: "2,048" },
  { value: 4096, label: "4,096" },
  { value: 8192, label: "8,192" },
  { value: 16384, label: "16,384" },
  { value: 32768, label: "32,768" },
  { value: 65536, label: "65,536" },
];

export const FFT_DB_PER_DIV_OPTIONS: readonly FftDbPerDiv[] = [5, 10, 15, 20];
export const FFT_IMPEDANCE_OPTIONS: readonly FftImpedanceOhm[] = [50, 75, 600];

const MIN_VRMS = 1e-9; // -180 dBV floor
const VERTICAL_DIVS = 8;
const MAX_HARMONIC_ORDER = 10;

export function normalizeFftConfig(raw: Partial<FftConfig> | null | undefined): FftConfig {
  if (!raw) return { ...DEFAULT_FFT_CONFIG };
  const window: FftWindowKind =
    raw.window === "hann" ||
    raw.window === "blackman" ||
    raw.window === "flattop" ||
    raw.window === "rectangular"
      ? raw.window
      : DEFAULT_FFT_CONFIG.window;
  const unit: FftUnit =
    raw.unit === "dbv" || raw.unit === "dbm" || raw.unit === "vrms"
      ? raw.unit
      : DEFAULT_FFT_CONFIG.unit;
  const impedanceOhm: FftImpedanceOhm =
    raw.impedanceOhm === 50 || raw.impedanceOhm === 75 || raw.impedanceOhm === 600
      ? raw.impedanceOhm
      : DEFAULT_FFT_CONFIG.impedanceOhm;
  const freqScale: FftFreqScale = raw.freqScale === "log" ? "log" : "linear";
  const validSizes: readonly number[] = [0, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
  const fftSize: FftSizeOption = validSizes.includes(raw.fftSize ?? -1)
    ? (raw.fftSize as FftSizeOption)
    : DEFAULT_FFT_CONFIG.fftSize;
  const dbPerDiv: FftDbPerDiv =
    raw.dbPerDiv === 5 || raw.dbPerDiv === 10 || raw.dbPerDiv === 15 || raw.dbPerDiv === 20
      ? raw.dbPerDiv
      : DEFAULT_FFT_CONFIG.dbPerDiv;
  const maxPeaks =
    typeof raw.maxPeaks === "number" && Number.isFinite(raw.maxPeaks)
      ? Math.max(1, Math.min(10, Math.round(raw.maxPeaks)))
      : DEFAULT_FFT_CONFIG.maxPeaks;
  const analysisChannel: FftSourceChannel = raw.analysisChannel === "ch2" ? "ch2" : "ch1";

  return {
    window,
    unit,
    impedanceOhm,
    freqScale,
    fftSize,
    dbPerDiv,
    removeDc: typeof raw.removeDc === "boolean" ? raw.removeDc : DEFAULT_FFT_CONFIG.removeDc,
    showPeaks: typeof raw.showPeaks === "boolean" ? raw.showPeaks : DEFAULT_FFT_CONFIG.showPeaks,
    maxPeaks,
    showHarmonics:
      typeof raw.showHarmonics === "boolean"
        ? raw.showHarmonics
        : DEFAULT_FFT_CONFIG.showHarmonics,
    analysisChannel,
  };
}

export interface FftPeak {
  rank: number;
  bin: number;
  freqHz: number;
  vRms: number;
  dbv: number;
  value: number;
  harmonicOrder: number | null;
}

export interface FftHarmonic {
  order: number;
  bin: number;
  freqHz: number;
  expectedFreqHz: number;
  vRms: number;
  dbv: number;
  value: number;
  dbc: number;
  aboveFloor: boolean;
}

export interface FftHarmonicAnalysis {
  fundamental: FftHarmonic;
  harmonics: FftHarmonic[];
  thdPct: number;
  thdDb: number;
  sfdrDbc: number;
  sfdrSpurFreqHz: number;
}

export interface FftChannelSpectrum {
  channel: FftSourceChannel;
  sampleCount: number;
  fftSize: number;
  binCount: number;
  sampleRateHz: number;
  nyquistHz: number;
  binWidthHz: number;
  rbwHz: number;
  enbwBins: number;
  dcOffsetV: number;
  vRms: Float32Array;
  dbv: Float32Array;
  values: Float32Array;
  noiseFloor: number;
  noiseFloorDbv: number;
  peakValue: number;
  peakDbv: number;
  peaks: FftPeak[];
  harmonics: FftHarmonicAnalysis | null;
  fromEnvelope: boolean;
}

export interface FftResult {
  config: FftConfig;
  ch1: FftChannelSpectrum | null;
  ch2: FftChannelSpectrum | null;
  primary: FftChannelSpectrum | null;
  sampleRateHz: number;
  nyquistHz: number;
  logMinFreqHz: number;
  yTop: number;
  yBottom: number;
  unitLabel: string;
  fromEnvelope: boolean;
  exactSampleRate: boolean;
}

export interface FftSampleReadout {
  freqHz: number;
  bin: number;
  value: number;
  dbv: number;
  vRms: number;
}

// ── Cached radix-2 twiddle tables ──────────────────────────────────────────

interface TwiddleTable {
  cos: Float64Array;
  sin: Float64Array;
}

const twiddleCache = new Map<number, TwiddleTable>();

function getTwiddles(n: number): TwiddleTable {
  const cached = twiddleCache.get(n);
  if (cached) return cached;
  const half = n >> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  const step = (-2 * Math.PI) / n;
  for (let i = 0; i < half; i++) {
    const angle = step * i;
    cos[i] = Math.cos(angle);
    sin[i] = Math.sin(angle);
  }
  const table = { cos, sin };
  twiddleCache.set(n, table);
  return table;
}

/**
 * In-place iterative radix-2 Cooley-Tukey FFT.
 * `re` and `im` must have identical power-of-2 length >= 2.
 */
export function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n < 2 || (n & (n - 1)) !== 0 || im.length !== n) {
    throw new Error(`FFT length must be a power of 2 >= 2 (got ${n})`);
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }

  const { cos, sin } = getTwiddles(n);

  // Butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const stride = n / len;
    for (let start = 0; start < n; start += len) {
      for (let j = 0; j < halfLen; j++) {
        const twIdx = j * stride;
        const wr = cos[twIdx]!;
        const wi = sin[twIdx]!;
        const idxA = start + j;
        const idxB = idxA + halfLen;
        const br = re[idxB]!;
        const bi = im[idxB]!;
        const tr = wr * br - wi * bi;
        const ti = wr * bi + wi * br;
        const ar = re[idxA]!;
        const ai = im[idxA]!;
        re[idxA] = ar + tr;
        im[idxA] = ai + ti;
        re[idxB] = ar - tr;
        im[idxB] = ai - ti;
      }
    }
  }
}

// ── Window functions ───────────────────────────────────────────────────────

export interface WindowData {
  weights: Float64Array;
  coherentGainSum: number;
  powerSum: number;
  enbwBins: number;
  mainLobeHalfBins: number;
}

export function buildWindow(kind: FftWindowKind, length: number): WindowData {
  const weights = new Float64Array(length);
  if (length <= 0) {
    return { weights, coherentGainSum: 0, powerSum: 0, enbwBins: 1, mainLobeHalfBins: 1 };
  }

  const twoPiOverM = (2 * Math.PI) / length;
  let s1 = 0;
  let s2 = 0;

  if (kind === "rectangular") {
    weights.fill(1);
    s1 = length;
    s2 = length;
  } else if (kind === "hann") {
    for (let n = 0; n < length; n++) {
      const w = 0.5 - 0.5 * Math.cos(twoPiOverM * n);
      weights[n] = w;
      s1 += w;
      s2 += w * w;
    }
  } else if (kind === "blackman") {
    for (let n = 0; n < length; n++) {
      const a = twoPiOverM * n;
      const w = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a);
      weights[n] = w;
      s1 += w;
      s2 += w * w;
    }
  } else {
    // ISO 18431-2 / Heinzel 5-term Flat-top window (minimum scalloping loss)
    for (let n = 0; n < length; n++) {
      const a = twoPiOverM * n;
      const w =
        0.21557895 -
        0.41663158 * Math.cos(a) +
        0.277263158 * Math.cos(2 * a) -
        0.083578947 * Math.cos(3 * a) +
        0.006947368 * Math.cos(4 * a);
      weights[n] = w;
      s1 += w;
      s2 += w * w;
    }
  }

  const enbwBins = s1 > 0 ? (length * s2) / (s1 * s1) : 1;
  const meta = FFT_WINDOWS.find((w) => w.kind === kind) ?? FFT_WINDOWS[0]!;
  return {
    weights,
    coherentGainSum: s1,
    powerSum: s2,
    enbwBins,
    mainLobeHalfBins: meta.mainLobeHalfBins,
  };
}

// ── Unit conversion & formatting ───────────────────────────────────────────

export function dbvToDbmOffset(impedanceOhm: FftImpedanceOhm): number {
  return 10 * Math.log10(1000 / impedanceOhm);
}

export function vRmsToDbv(vRms: number): number {
  return 20 * Math.log10(Math.max(vRms, MIN_VRMS));
}

export function dbvToUnitValue(
  dbv: number,
  vRms: number,
  unit: FftUnit,
  impedanceOhm: FftImpedanceOhm,
): number {
  if (unit === "vrms") return vRms;
  if (unit === "dbm") return dbv + dbvToDbmOffset(impedanceOhm);
  return dbv;
}

export function getFftUnitLabel(unit: FftUnit): string {
  if (unit === "dbm") return "dBm";
  if (unit === "vrms") return "Vrms";
  return "dBV";
}

export function formatFftValue(value: number, unit: FftUnit): string {
  if (!Number.isFinite(value)) return "—";
  if (unit === "vrms") return `${formatVolts(value)}rms`;
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)} ${unit === "dbm" ? "dBm" : "dBV"}`;
}

export function formatFftAxisTick(value: number, unit: FftUnit): string {
  if (!Number.isFinite(value)) return "—";
  if (unit === "vrms") return formatVolts(value);
  const rounded = Math.abs(value - Math.round(value)) < 0.05 ? value.toFixed(0) : value.toFixed(1);
  return `${rounded} dB`;
}

export function formatFftDelta(delta: number, unit: FftUnit): string {
  if (!Number.isFinite(delta)) return "—";
  if (unit === "vrms") return `${formatVolts(delta)}rms`;
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta.toFixed(1)} dB`;
}

// ── Sizing & Statistics Helpers ────────────────────────────────────────────

function resolveFftSize(sampleCount: number, configured: FftSizeOption): { fftSize: number; usedSamples: number } {
  if (configured > 0) {
    return {
      fftSize: configured,
      usedSamples: Math.min(sampleCount, configured),
    };
  }
  // Auto: smallest power of 2 >= sampleCount, clamped to [64, 65536]
  let n = 64;
  while (n < sampleCount && n < 65536) {
    n <<= 1;
  }
  return {
    fftSize: n,
    usedSamples: Math.min(sampleCount, n),
  };
}

function estimateMedianNoiseFloor(dbv: Float32Array, startBin: number): number {
  const end = dbv.length;
  if (startBin >= end) return -120;
  const count = end - startBin;
  // Subsample if huge so median sort stays <0.3 ms even at 32k bins
  const step = Math.max(1, Math.floor(count / 2048));
  const sample: number[] = [];
  for (let i = startBin; i < end; i += step) {
    sample.push(dbv[i]!);
  }
  sample.sort((a, b) => a - b);
  return sample[sample.length >> 1] ?? -120;
}

function refinePeakParabolic(
  dbv: Float32Array,
  bin: number,
  binWidthHz: number,
  window: FftWindowKind,
): { freqHz: number; dbv: number; vRms: number } {
  const y0 = dbv[bin]!;
  if (bin <= 0 || bin >= dbv.length - 1) {
    return { freqHz: bin * binWidthHz, dbv: y0, vRms: Math.pow(10, y0 / 20) };
  }
  const ym = dbv[bin - 1]!;
  const yp = dbv[bin + 1]!;
  const denom = ym - 2 * y0 + yp;
  let delta = 0;
  if (Number.isFinite(denom) && Math.abs(denom) > 1e-12 && denom < 0) {
    delta = Math.max(-0.5, Math.min(0.5, (0.5 * (ym - yp)) / denom));
  }
  const freqHz = (bin + delta) * binWidthHz;
  // Flat-top window has an intentionally flat passband: keep exact bin amplitude without parabolic overshoot
  const refinedDbv =
    window === "flattop" ? y0 : y0 - 0.25 * (ym - yp) * delta;
  return {
    freqHz,
    dbv: refinedDbv,
    vRms: Math.pow(10, refinedDbv / 20),
  };
}

function niceLinearTop(maxVrms: number): number {
  if (!Number.isFinite(maxVrms) || maxVrms <= 1e-9) return 1.0;
  const target = maxVrms * 1.12;
  const exp = Math.floor(Math.log10(target));
  const base = Math.pow(10, exp);
  const norm = target / base;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return step * base;
}

// ── Core per-channel FFT Computation ───────────────────────────────────────

export function computeChannelFft(
  volts: Float32Array,
  sampleRateHz: number,
  channel: FftSourceChannel,
  config: FftConfig,
  fromEnvelope = false,
): FftChannelSpectrum | null {
  if (volts.length < 8 || !Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return null;
  }

  const { fftSize, usedSamples } = resolveFftSize(volts.length, config.fftSize);
  // Center-slice if the user chose a smaller FFT size than the capture length
  const startIdx = volts.length > usedSamples ? Math.floor((volts.length - usedSamples) / 2) : 0;

  let sum = 0;
  for (let i = 0; i < usedSamples; i++) {
    sum += volts[startIdx + i]!;
  }
  const dcOffsetV = sum / usedSamples;

  const win = buildWindow(config.window, usedSamples);
  let dcSub = 0;
  if (config.removeDc && win.coherentGainSum > 0) {
    let wSum = 0;
    for (let i = 0; i < usedSamples; i++) {
      wSum += volts[startIdx + i]! * win.weights[i]!;
    }
    dcSub = wSum / win.coherentGainSum;
  }

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  for (let i = 0; i < usedSamples; i++) {
    re[i] = (volts[startIdx + i]! - dcSub) * win.weights[i]!;
  }

  fftRadix2(re, im);

  const binCount = (fftSize >> 1) + 1;
  const vRms = new Float32Array(binCount);
  const dbv = new Float32Array(binCount);
  const values = new Float32Array(binCount);

  const invS1 = win.coherentGainSum > 0 ? 1 / win.coherentGainSum : 0;
  const acScale = Math.SQRT2 * invS1;
  const dbmOffset = config.unit === "dbm" ? dbvToDbmOffset(config.impedanceOhm) : 0;

  for (let k = 0; k < binCount; k++) {
    const mag = Math.hypot(re[k]!, im[k]!);
    const rms = k === 0 || k === binCount - 1 ? mag * invS1 : mag * acScale;
    const d = vRmsToDbv(rms);
    vRms[k] = rms;
    dbv[k] = d;
    values[k] = config.unit === "vrms" ? rms : config.unit === "dbm" ? d + dbmOffset : d;
  }

  const binWidthHz = sampleRateHz / fftSize;
  const nyquistHz = sampleRateHz / 2;
  const rbwHz = win.enbwBins * (sampleRateHz / usedSamples);

  const zeroPadRatio = fftSize / usedSamples;
  const lobeHalfBins = Math.max(2, Math.ceil(win.mainLobeHalfBins * zeroPadRatio));
  const dcSkipBins = Math.min(binCount - 2, Math.max(1, lobeHalfBins));

  const noiseFloorDbv = estimateMedianNoiseFloor(dbv, dcSkipBins);
  const noiseFloor = dbvToUnitValue(
    noiseFloorDbv,
    Math.pow(10, noiseFloorDbv / 20),
    config.unit,
    config.impedanceOhm,
  );

  // Find overall peak (excluding DC lobe when removeDc is enabled)
  const peakStartBin = config.removeDc ? dcSkipBins : 0;
  let peakDbv = Number.NEGATIVE_INFINITY;
  let peakVrms = 0;
  for (let k = peakStartBin; k < binCount; k++) {
    if (dbv[k]! > peakDbv) {
      peakDbv = dbv[k]!;
      peakVrms = vRms[k]!;
    }
  }
  if (!Number.isFinite(peakDbv)) {
    peakDbv = -120;
    peakVrms = 1e-6;
  }
  const peakValue = dbvToUnitValue(peakDbv, peakVrms, config.unit, config.impedanceOhm);

  // Peak detection (local maxima >= noiseFloor + 6 dB, non-maximum suppressed by main lobe width)
  const minPeakDbv = noiseFloorDbv + 6;
  const candidates: { bin: number; dbv: number }[] = [];
  for (let k = Math.max(1, dcSkipBins); k < binCount - 1; k++) {
    const v = dbv[k]!;
    if (v < minPeakDbv) continue;
    if (v >= dbv[k - 1]! && v >= dbv[k + 1]! && (v > dbv[k - 1]! || v > dbv[k + 1]!)) {
      candidates.push({ bin: k, dbv: v });
    }
  }
  candidates.sort((a, b) => b.dbv - a.dbv);

  const minSepBins = Math.max(3, lobeHalfBins * 2);
  const selectedBins: number[] = [];
  for (const c of candidates) {
    let tooClose = false;
    for (const prev of selectedBins) {
      if (Math.abs(c.bin - prev) < minSepBins) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      selectedBins.push(c.bin);
      if (selectedBins.length >= 20) break;
    }
  }

  const allPeaks: FftPeak[] = selectedBins.map((bin, idx) => {
    const refined = refinePeakParabolic(dbv, bin, binWidthHz, config.window);
    return {
      rank: idx + 1,
      bin,
      freqHz: refined.freqHz,
      vRms: refined.vRms,
      dbv: refined.dbv,
      value: dbvToUnitValue(refined.dbv, refined.vRms, config.unit, config.impedanceOhm),
      harmonicOrder: null,
    };
  });

  // Harmonic & THD analysis around the strongest tone (if >= 10 dB above noise floor)
  let harmonics: FftHarmonicAnalysis | null = null;
  const fundPeak = allPeaks[0];
  if (fundPeak && fundPeak.dbv >= noiseFloorDbv + 10 && fundPeak.freqHz > 0) {
    const f1 = fundPeak.freqHz;
    const fundHarmonic: FftHarmonic = {
      order: 1,
      bin: fundPeak.bin,
      freqHz: f1,
      expectedFreqHz: f1,
      vRms: fundPeak.vRms,
      dbv: fundPeak.dbv,
      value: fundPeak.value,
      dbc: 0,
      aboveFloor: true,
    };
    fundPeak.harmonicOrder = 1;

    const harmonicList: FftHarmonic[] = [fundHarmonic];
    let harmonicPowerSum = 0;

    for (let order = 2; order <= MAX_HARMONIC_ORDER; order++) {
      const expectedHz = f1 * order;
      if (expectedHz >= nyquistHz - binWidthHz) break;
      const expectedBin = Math.round(expectedHz / binWidthHz);
      if (expectedBin <= dcSkipBins || expectedBin >= binCount - 1) break;

      const maxSafeRadius = Math.max(1, Math.floor((0.35 * f1) / binWidthHz));
      const searchRadius = Math.min(
        maxSafeRadius,
        Math.max(2, Math.ceil(0.5 * order * zeroPadRatio) + 1),
      );

      const lo = Math.max(dcSkipBins, expectedBin - searchRadius);
      const hi = Math.min(binCount - 2, expectedBin + searchRadius);

      let bestBin = expectedBin;
      let bestDb = dbv[expectedBin]!;
      for (let b = lo; b <= hi; b++) {
        if (dbv[b]! > bestDb) {
          bestDb = dbv[b]!;
          bestBin = b;
        }
      }

      const isLocalPeak =
        bestDb >= dbv[bestBin - 1]! &&
        bestDb >= dbv[bestBin + 1]! &&
        bestDb >= noiseFloorDbv + 3;
      const refined = isLocalPeak
        ? refinePeakParabolic(dbv, bestBin, binWidthHz, config.window)
        : {
            freqHz: bestBin * binWidthHz,
            dbv: bestDb,
            vRms: vRms[bestBin]!,
          };

      const hEntry: FftHarmonic = {
        order,
        bin: bestBin,
        freqHz: refined.freqHz,
        expectedFreqHz: expectedHz,
        vRms: refined.vRms,
        dbv: refined.dbv,
        value: dbvToUnitValue(refined.dbv, refined.vRms, config.unit, config.impedanceOhm),
        dbc: refined.dbv - fundHarmonic.dbv,
        aboveFloor: isLocalPeak,
      };
      harmonicList.push(hEntry);
      harmonicPowerSum += refined.vRms * refined.vRms;

      // Tag matching detected peak with its harmonic order
      for (const pk of allPeaks) {
        if (pk.harmonicOrder === null && Math.abs(pk.bin - bestBin) <= lobeHalfBins) {
          pk.harmonicOrder = order;
          break;
        }
      }
    }

    const thdRatio =
      fundHarmonic.vRms > MIN_VRMS ? Math.sqrt(harmonicPowerSum) / fundHarmonic.vRms : Number.NaN;
    const thdPct = Number.isFinite(thdRatio) ? thdRatio * 100 : Number.NaN;
    const thdDb =
      Number.isFinite(thdRatio) && thdRatio > 0 ? 20 * Math.log10(thdRatio) : Number.NEGATIVE_INFINITY;

    // SFDR: difference between fundamental and highest non-fundamental peak outside DC & fundamental lobe
    let maxSpurDbv = noiseFloorDbv;
    let maxSpurFreqHz = Number.NaN;
    const fundGuard = Math.max(minSepBins, lobeHalfBins * 2);
    for (let k = dcSkipBins; k < binCount; k++) {
      if (Math.abs(k - fundPeak.bin) <= fundGuard) continue;
      if (dbv[k]! > maxSpurDbv) {
        maxSpurDbv = dbv[k]!;
        maxSpurFreqHz = k * binWidthHz;
      }
    }
    const sfdrDbc = Number.isFinite(maxSpurFreqHz) ? Math.max(0, fundHarmonic.dbv - maxSpurDbv) : Number.NaN;

    harmonics = {
      fundamental: fundHarmonic,
      harmonics: harmonicList,
      thdPct,
      thdDb,
      sfdrDbc,
      sfdrSpurFreqHz: maxSpurFreqHz,
    };
  }

  return {
    channel,
    sampleCount: usedSamples,
    fftSize,
    binCount,
    sampleRateHz,
    nyquistHz,
    binWidthHz,
    rbwHz,
    enbwBins: win.enbwBins,
    dcOffsetV,
    vRms,
    dbv,
    values,
    noiseFloor,
    noiseFloorDbv,
    peakValue,
    peakDbv,
    peaks: allPeaks.slice(0, 10),
    harmonics,
    fromEnvelope,
  };
}

// ── Capture Extraction ─────────────────────────────────────────────────────

function extractVolts(
  capture: CaptureItem,
  ch: WaveformChannel,
  vPerDiv: number,
  vOffset: number,
  useVisibleSlice: boolean,
): { volts: Float32Array; fromEnvelope: boolean } {
  if (ch.kind === "envelope") {
    const n = Math.min(ch.min.length, ch.max.length);
    const volts = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const mid = ((ch.min[i] ?? SCREEN_CENTER_ADC) + (ch.max[i] ?? SCREEN_CENTER_ADC)) / 2;
      volts[i] = sampleCodeToVolts(ch, mid, vPerDiv, vOffset);
    }
    return { volts, fromEnvelope: true };
  }

  const slice =
    useVisibleSlice && capture.visibleRange
      ? ch.samples.subarray(capture.visibleRange.start, capture.visibleRange.end)
      : ch.samples;
  const volts = new Float32Array(slice.length);
  for (let i = 0; i < slice.length; i++) {
    volts[i] = sampleCodeToVolts(ch, slice[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
  }
  return { volts, fromEnvelope: false };
}

function resolveCaptureSampleRate(
  capture: CaptureItem,
  scale: ResolvedScale,
  sampleCount: number,
  fromEnvelope: boolean,
): { sampleRateHz: number; exact: boolean } {
  if (!fromEnvelope && capture.timing) {
    return { sampleRateHz: 1 / capture.timing.stepS, exact: true };
  }
  if (!fromEnvelope && capture.scopeState && capture.scopeState.sampleRateHz > 0) {
    return { sampleRateHz: capture.scopeState.sampleRateHz, exact: true };
  }
  const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;
  if (totalTimeS > 0 && sampleCount > 1) {
    return { sampleRateHz: sampleCount / totalTimeS, exact: false };
  }
  return { sampleRateHz: 1_000_000, exact: false };
}

/**
 * Compute single- or dual-channel FFT spectrum for the active capture.
 */
export function computeCaptureFft(
  capture: CaptureItem | null,
  scale: ResolvedScale,
  config: FftConfig,
  useVisibleSlice: boolean,
  showCh1 = true,
  showCh2 = true,
): FftResult | null {
  if (!capture || capture.kind === "lcd-screenshot" || (!capture.ch1 && !capture.ch2)) {
    return null;
  }
  if (capture.timing && (capture.ch1?.kind === "envelope" || capture.ch2?.kind === "envelope")) return null;

  let ch1: FftChannelSpectrum | null = null;
  let ch2: FftChannelSpectrum | null = null;
  let exactSampleRate = false;
  let fromEnvelope = false;

  if (capture.ch1 && (showCh1 || !capture.ch2)) {
    const ext = extractVolts(capture, capture.ch1, scale.vPerDivCh1, scale.vOffCh1, useVisibleSlice);
    const sr = resolveCaptureSampleRate(capture, scale, ext.volts.length, ext.fromEnvelope);
    exactSampleRate = sr.exact;
    fromEnvelope = ext.fromEnvelope;
    ch1 = computeChannelFft(ext.volts, sr.sampleRateHz, "ch1", config, ext.fromEnvelope);
  }

  if (capture.ch2 && showCh2) {
    const ext = extractVolts(capture, capture.ch2, scale.vPerDivCh2, scale.vOffCh2, useVisibleSlice);
    const sr = resolveCaptureSampleRate(capture, scale, ext.volts.length, ext.fromEnvelope);
    if (!ch1) {
      exactSampleRate = sr.exact;
      fromEnvelope = ext.fromEnvelope;
    }
    ch2 = computeChannelFft(ext.volts, sr.sampleRateHz, "ch2", config, ext.fromEnvelope);
  }

  const primary =
    config.analysisChannel === "ch2" ? (ch2 ?? ch1) : (ch1 ?? ch2);
  if (!primary) return null;

  const sampleRateHz = primary.sampleRateHz;
  const nyquistHz = primary.nyquistHz;
  const logMinFreqHz = Math.max(primary.binWidthHz, nyquistHz / 10_000);

  // Determine vertical axis range across visible channels
  let maxVal = Number.NEGATIVE_INFINITY;
  for (const spec of [ch1, ch2]) {
    if (!spec) continue;
    if (spec.peakValue > maxVal) maxVal = spec.peakValue;
  }
  if (!Number.isFinite(maxVal)) {
    maxVal = config.unit === "vrms" ? 1 : 0;
  }

  let yTop: number;
  let yBottom: number;
  if (config.unit === "vrms") {
    yTop = niceLinearTop(maxVal);
    yBottom = 0;
  } else {
    // Snap top ref level to a clean 10 dB step above the highest visible peak
    const spanDb = config.dbPerDiv * VERTICAL_DIVS;
    yTop = Math.ceil((maxVal + 5) / 10) * 10;
    // Keep reasonable bounds for silent/flat captures
    yTop = Math.max(-40, Math.min(80, yTop));
    yBottom = yTop - spanDb;
  }

  return {
    config,
    ch1,
    ch2,
    primary,
    sampleRateHz,
    nyquistHz,
    logMinFreqHz,
    yTop,
    yBottom,
    unitLabel: getFftUnitLabel(config.unit),
    fromEnvelope,
    exactSampleRate,
  };
}

// ── Frequency / Level Axis Mapping Helpers ─────────────────────────────────

export function fftUnitXToFreq(unitX: number, result: FftResult): number {
  const u = Math.max(0, Math.min(1, unitX));
  if (result.config.freqScale === "log") {
    const fMin = Math.max(1e-6, result.logMinFreqHz);
    const fMax = Math.max(fMin * 1.01, result.nyquistHz);
    return fMin * Math.pow(fMax / fMin, u);
  }
  return u * result.nyquistHz;
}

export function fftFreqToUnitX(freqHz: number, result: FftResult): number {
  if (result.config.freqScale === "log") {
    const fMin = Math.max(1e-6, result.logMinFreqHz);
    const fMax = Math.max(fMin * 1.01, result.nyquistHz);
    if (freqHz <= fMin) return 0;
    if (freqHz >= fMax) return 1;
    return Math.log(freqHz / fMin) / Math.log(fMax / fMin);
  }
  return result.nyquistHz > 0 ? Math.max(0, Math.min(1, freqHz / result.nyquistHz)) : 0;
}

export function fftUnitYToValue(unitY: number, result: FftResult): number {
  // unitY = 0 -> yTop, unitY = 1 -> yBottom
  return result.yTop - unitY * (result.yTop - result.yBottom);
}

export function fftValueToUnitY(value: number, result: FftResult): number {
  const span = result.yTop - result.yBottom;
  if (Math.abs(span) < 1e-12) return 0.5;
  return (result.yTop - value) / span;
}

export function sampleFftAtUnitX(
  spec: FftChannelSpectrum | null,
  unitX: number,
  result: FftResult,
): FftSampleReadout | null {
  if (!spec || spec.binCount === 0) return null;
  const freqHz = fftUnitXToFreq(unitX, result);
  const bin = Math.max(0, Math.min(spec.binCount - 1, Math.round(freqHz / spec.binWidthHz)));
  return {
    freqHz: bin * spec.binWidthHz,
    bin,
    value: spec.values[bin]!,
    dbv: spec.dbv[bin]!,
    vRms: spec.vRms[bin]!,
  };
}

/**
 * Sample an FFT spectrum at normalized screen X `screenX` in [0, 1],
 * matching `drawFftSpectrumTrace`'s peak-preserving column decimation when
 * more bins are visible than pixel columns.
 */
export function sampleFftAtScreenX(
  spec: FftChannelSpectrum | null,
  result: FftResult,
  xView: AxisView,
  plotCols: number,
  screenX: number,
): FftSampleReadout | null {
  if (!spec || spec.binCount === 0) return null;
  const clampedX = Math.max(0, Math.min(1, screenX));
  const isLog = result.config.freqScale === "log";
  const fVisLo = fftUnitXToFreq(xView.lo, result);
  const fVisHi = fftUnitXToFreq(xView.hi, result);
  const binStart = Math.max(0, Math.floor(fVisLo / spec.binWidthHz) - 1);
  const binEnd = Math.min(spec.binCount - 1, Math.ceil(fVisHi / spec.binWidthHz) + 1);
  const visibleBins = binEnd - binStart + 1;
  const cols = Math.max(2, Math.floor(plotCols));

  if (visibleBins <= cols) {
    return sampleFftAtUnitX(spec, axisToData(xView, clampedX), result);
  }

  const c = Math.max(0, Math.min(cols - 1, Math.floor(clampedX * cols)));
  const u0 = axisToData(xView, c / cols);
  const u1 = axisToData(xView, (c + 1) / cols);
  const f0 = fftUnitXToFreq(u0, result);
  const f1 = fftUnitXToFreq(u1, result);
  const minBinAllowed = isLog ? 1 : 0;
  const b0 = Math.max(minBinAllowed, Math.floor(f0 / spec.binWidthHz));
  const b1 = Math.min(spec.binCount - 1, Math.max(b0, Math.ceil(f1 / spec.binWidthHz)));

  let bestBin = b0;
  let bestVal = spec.values[b0]!;
  for (let k = b0 + 1; k <= b1; k++) {
    const v = spec.values[k]!;
    if (v > bestVal) {
      bestVal = v;
      bestBin = k;
    }
  }

  return {
    freqHz: bestBin * spec.binWidthHz,
    bin: bestBin,
    value: spec.values[bestBin]!,
    dbv: spec.dbv[bestBin]!,
    vRms: spec.vRms[bestBin]!,
  };
}

/**
 * Export computed FFT spectrum bins as a calibrated CSV file.
 */
export function exportFftCsv(result: FftResult): string {
  const primary = result.primary;
  if (!primary) return "";
  const hasCh1 = result.ch1 !== null;
  const hasCh2 = result.ch2 !== null;
  const unitTag = result.config.unit === "dbm" ? `dBm_${result.config.impedanceOhm}ohm` : result.unitLabel;

  const cols = ["bin", "freq_Hz"];
  if (hasCh1) cols.push(`ch1_${unitTag}`, "ch1_Vrms");
  if (hasCh2) cols.push(`ch2_${unitTag}`, "ch2_Vrms");

  const lines: string[] = [cols.join(",")];
  const n = primary.binCount;
  for (let k = 0; k < n; k++) {
    const f = (k * primary.binWidthHz).toFixed(3);
    const parts: string[] = [String(k), f];
    if (hasCh1 && result.ch1) {
      parts.push((result.ch1.values[k] ?? 0).toFixed(4), (result.ch1.vRms[k] ?? 0).toExponential(5));
    }
    if (hasCh2 && result.ch2) {
      parts.push((result.ch2.values[k] ?? 0).toFixed(4), (result.ch2.vRms[k] ?? 0).toExponential(5));
    }
    lines.push(parts.join(","));
  }
  return lines.join("\n") + "\n";
}
