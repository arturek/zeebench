/**
 * Metric registry, formatting, and client-side fallback computation
 * for the big-readout measurement HUD and Auto-Measurements table.
 */

import { screenByteToVolts, type WaveformChannel } from "./capture.ts";
import type { ChannelMeasurements } from "../parsers/screenshot.ts";
import {
  SCREEN_CENTER_ADC,
  formatDuty,
  formatFreq,
  formatTime,
  formatVolts,
} from "../parsers/units.ts";

export type MetricKey =
  | "freq"
  | "period"
  | "pkPk"
  | "amplitude"
  | "max"
  | "min"
  | "top"
  | "base"
  | "avg"
  | "rms"
  | "posWidth"
  | "negWidth"
  | "posDuty"
  | "negDuty";

export interface MetricDef {
  key: MetricKey;
  label: string;
  shortLabel: string;
}

export const ALL_METRICS: readonly MetricDef[] = [
  { key: "freq", label: "Freq", shortLabel: "FREQ" },
  { key: "period", label: "Period", shortLabel: "PERIOD" },
  { key: "pkPk", label: "PkPk", shortLabel: "PK-PK" },
  { key: "amplitude", label: "Amp", shortLabel: "AMP" },
  { key: "max", label: "Max", shortLabel: "MAX" },
  { key: "min", label: "Min", shortLabel: "MIN" },
  { key: "top", label: "Top", shortLabel: "TOP" },
  { key: "base", label: "Base", shortLabel: "BASE" },
  { key: "avg", label: "Avg", shortLabel: "AVG" },
  { key: "rms", label: "RMS", shortLabel: "RMS" },
  { key: "posWidth", label: "+Width", shortLabel: "+WIDTH" },
  { key: "negWidth", label: "-Width", shortLabel: "-WIDTH" },
  { key: "posDuty", label: "+Duty", shortLabel: "+DUTY" },
  { key: "negDuty", label: "-Duty", shortLabel: "-DUTY" },
];

export const DEFAULT_PINNED_METRICS: readonly MetricKey[] = [
  "freq",
  "pkPk",
  "rms",
  "avg",
  "posDuty",
];

export function formatMetricValue(key: MetricKey, m: ChannelMeasurements | null): string {
  if (!m) return "—";
  switch (key) {
    case "freq":
      return formatFreq(m.freqHz);
    case "period":
      return formatTime(m.periodS);
    case "pkPk":
      return formatVolts(m.pkPkV);
    case "amplitude":
      return formatVolts(m.amplitudeV);
    case "max":
      return formatVolts(m.maxV);
    case "min":
      return formatVolts(m.minV);
    case "top":
      return formatVolts(m.topV);
    case "base":
      return formatVolts(m.baseV);
    case "avg":
      return formatVolts(m.avgV);
    case "rms":
      return formatVolts(m.rmsV);
    case "posWidth":
      return formatTime(m.posWidthS);
    case "negWidth":
      return formatTime(m.negWidthS);
    case "posDuty":
      return formatDuty(m.posDutyPct);
    case "negDuty":
      return formatDuty(m.negDutyPct);
  }
}

/**
 * Compute voltage stats (PkPk, Max, Min, Avg, RMS) directly from waveform samples
 * when device firmware auto-measurements are unavailable (e.g. ASCII dumps, demos).
 */
export function computeFallbackMeasurements(
  ch: WaveformChannel | null,
  vPerDiv: number,
  vOffset: number,
): ChannelMeasurements | null {
  if (!ch) return null;

  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  let sumV = 0;
  let sumSqV = 0;
  let count = 0;

  if (ch.kind === "raw") {
    count = ch.samples.length;
    if (count === 0) return null;
    for (let i = 0; i < count; i++) {
      const v = screenByteToVolts(ch.samples[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      sumV += v;
      sumSqV += v * v;
    }
  } else {
    count = Math.min(ch.min.length, ch.max.length);
    if (count === 0) return null;
    for (let i = 0; i < count; i++) {
      const v1 = screenByteToVolts(ch.min[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
      const v2 = screenByteToVolts(ch.max[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
      const lo = Math.min(v1, v2);
      const hi = Math.max(v1, v2);
      const mid = (v1 + v2) / 2;
      if (lo < minV) minV = lo;
      if (hi > maxV) maxV = hi;
      sumV += mid;
      sumSqV += mid * mid;
    }
  }

  return {
    freqHz: Number.NaN,
    periodS: Number.NaN,
    pkPkV: maxV - minV,
    amplitudeV: Number.NaN,
    maxV,
    minV,
    topV: Number.NaN,
    baseV: Number.NaN,
    avgV: sumV / count,
    rmsV: Math.sqrt(sumSqV / count),
    posWidthS: Number.NaN,
    negWidthS: Number.NaN,
    posDutyPct: Number.NaN,
    negDutyPct: Number.NaN,
  };
}
