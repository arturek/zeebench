/**
 * Per-channel Resolution Enhancement (ERES) — zero-phase low-pass smoothing
 * in the style of bench oscilloscopes (Hi-Res / ERES).
 *
 * Non-destructive: raw capture samples are never mutated; filtered traces use
 * Float32Array samples so sub-LSB smoothing preserves vertical resolution.
 */

import {
  getSampleCount,
  type CaptureItem,
  type ResolvedScale,
  type WaveformChannel,
} from "../model/capture.ts";
import { HORIZONTAL_DIVS, formatFreq } from "../parsers/units.ts";
import { applyZeroPhaseLowPass, estimateFilterCutoffHz } from "./math.ts";

export type EresBits = 0 | 0.5 | 1 | 1.5 | 2;

export interface EresConfig {
  ch1Bits: EresBits;
  ch2Bits: EresBits;
  /** When true, cursors, auto-measurements, XY, FFT, Math, and Decode follow the filtered waveform. */
  applyToMeasurements: boolean;
  /** When true, render the unfiltered raw trace faintly behind the filtered trace. */
  showRawGhost: boolean;
}

export const DEFAULT_ERES_CONFIG: EresConfig = {
  ch1Bits: 0,
  ch2Bits: 0,
  applyToMeasurements: true,
  showRawGhost: false,
};

export interface EresLevelDef {
  bits: EresBits;
  label: string;
  shortLabel: string;
  windowSize: number;
}

export const ERES_LEVELS: readonly EresLevelDef[] = [
  { bits: 0, label: "Off (Raw)", shortLabel: "Off", windowSize: 1 },
  { bits: 0.5, label: "+0.5 bit (3 taps)", shortLabel: "+0.5b", windowSize: 3 },
  { bits: 1, label: "+1.0 bit (7 taps)", shortLabel: "+1b", windowSize: 7 },
  { bits: 1.5, label: "+1.5 bit (15 taps)", shortLabel: "+1.5b", windowSize: 15 },
  { bits: 2, label: "+2.0 bit (31 taps)", shortLabel: "+2b", windowSize: 31 },
];

export function normalizeEresBits(value: unknown): EresBits {
  return value === 0.5 || value === 1 || value === 1.5 || value === 2 ? value : 0;
}

export function normalizeEresConfig(raw: unknown): EresConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_ERES_CONFIG };
  }
  const obj = raw as Partial<EresConfig>;
  return {
    ch1Bits: normalizeEresBits(obj.ch1Bits),
    ch2Bits: normalizeEresBits(obj.ch2Bits),
    applyToMeasurements: obj.applyToMeasurements ?? DEFAULT_ERES_CONFIG.applyToMeasurements,
    showRawGhost: obj.showRawGhost ?? DEFAULT_ERES_CONFIG.showRawGhost,
  };
}

export function getEresLevel(bits: EresBits): EresLevelDef {
  return ERES_LEVELS.find((l) => l.bits === bits) ?? ERES_LEVELS[0]!;
}

export function getEresWindowSize(bits: EresBits): number {
  return getEresLevel(bits).windowSize;
}

export function isEresActive(config: EresConfig): boolean {
  return config.ch1Bits > 0 || config.ch2Bits > 0;
}

/**
 * Resolve the effective capture sample rate in Hz for ERES -3 dB cutoff estimation.
 */
export function resolveCaptureSampleRateHz(
  capture: CaptureItem | null,
  scale: ResolvedScale,
): number | null {
  if (!capture || capture.kind === "lcd-screenshot") return null;
  if (capture.timing && Number.isFinite(capture.timing.stepS) && capture.timing.stepS > 0) {
    return 1 / capture.timing.stepS;
  }
  if (capture.scopeState && capture.scopeState.sampleRateHz > 0) {
    return capture.scopeState.sampleRateHz;
  }
  const count = getSampleCount(capture);
  const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;
  if (count > 1 && Number.isFinite(totalTimeS) && totalTimeS > 0) {
    return count / totalTimeS;
  }
  return null;
}

/**
 * Estimate the -3 dB low-pass cutoff frequency in Hz for an ERES level at `sampleRateHz`.
 */
export function estimateEresCutoffHz(
  bits: EresBits,
  sampleRateHz: number | null,
): number | null {
  if (bits === 0 || sampleRateHz === null) return null;
  return estimateFilterCutoffHz("lowpass", getEresWindowSize(bits), sampleRateHz);
}

/**
 * Apply zero-phase low-pass ERES smoothing to a raw WaveformChannel.
 * Returns the original channel reference when ERES is off or the channel is an envelope.
 */
export function applyEresToChannel(
  ch: WaveformChannel | null,
  bits: EresBits,
): WaveformChannel | null {
  if (!ch || bits === 0 || ch.kind !== "raw" || ch.samples.length === 0) {
    return ch;
  }
  const w = getEresWindowSize(bits);
  if (w <= 1) return ch;
  const floatIn = ch.samples instanceof Float32Array ? ch.samples : new Float32Array(ch.samples);
  const filtered = applyZeroPhaseLowPass(floatIn, w);
  return {
    ...ch,
    kind: "raw",
    samples: filtered,
  };
}

/**
 * Return a CaptureItem with ERES applied to CH1/CH2, preserving referential identity
 * when no channel is filtered.
 */
export function applyEresToCapture(
  capture: CaptureItem | null,
  config: EresConfig,
): CaptureItem | null {
  if (!capture || !isEresActive(config) || capture.kind === "lcd-screenshot") {
    return capture;
  }
  const nextCh1 = applyEresToChannel(capture.ch1, config.ch1Bits);
  const nextCh2 = applyEresToChannel(capture.ch2, config.ch2Bits);
  if (nextCh1 === capture.ch1 && nextCh2 === capture.ch2) {
    return capture;
  }
  return {
    ...capture,
    ch1: nextCh1,
    ch2: nextCh2,
  };
}

/**
 * Format a concise on-canvas badge describing active ERES filtering, or null if none applies.
 */
export function formatEresBadge(
  config: EresConfig,
  capture: CaptureItem | null,
  scale: ResolvedScale,
  showCh1: boolean,
  showCh2: boolean,
): string | null {
  if (!capture || capture.kind === "lcd-screenshot") return null;
  const ch1Active = showCh1 && capture.ch1?.kind === "raw" && config.ch1Bits > 0;
  const ch2Active = showCh2 && capture.ch2?.kind === "raw" && config.ch2Bits > 0;
  if (!ch1Active && !ch2Active) return null;

  const sampleRateHz = resolveCaptureSampleRateHz(capture, scale);
  const modeSuffix = config.applyToMeasurements ? "" : " · Display";

  if (ch1Active && ch2Active) {
    if (config.ch1Bits === config.ch2Bits) {
      const cutoff = estimateEresCutoffHz(config.ch1Bits, sampleRateHz);
      const fcTag = cutoff !== null ? ` · ${formatFreq(cutoff)}` : "";
      return `ERES ${getEresLevel(config.ch1Bits).shortLabel}${fcTag}${modeSuffix}`;
    }
    return `ERES CH1 ${getEresLevel(config.ch1Bits).shortLabel} / CH2 ${getEresLevel(config.ch2Bits).shortLabel}${modeSuffix}`;
  }

  const bits = ch1Active ? config.ch1Bits : config.ch2Bits;
  const chLabel = ch1Active ? "CH1" : "CH2";
  const cutoff = estimateEresCutoffHz(bits, sampleRateHz);
  const fcTag = cutoff !== null ? ` · ${formatFreq(cutoff)}` : "";
  return `${chLabel} ERES ${getEresLevel(bits).shortLabel}${fcTag}${modeSuffix}`;
}
