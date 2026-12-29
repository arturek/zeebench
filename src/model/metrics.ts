/**
 * Metric registry, formatting, and client-side fallback computation
 * for the big-readout measurement HUD and Auto-Measurements table.
 */

import { computeCursorGatedMeasurements } from "../dsp/gated.ts";
import { computeChannelStats, type CaptureItem, type WaveformChannel } from "./capture.ts";
import type { ChannelMeasurements } from "../parsers/screenshot.ts";
import {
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
  const stats = computeChannelStats(ch, vPerDiv, vOffset);
  if (!stats) return null;
  const { minV, maxV, avgV, rmsV } = stats;

  return {
    freqHz: Number.NaN,
    periodS: Number.NaN,
    pkPkV: maxV - minV,
    amplitudeV: Number.NaN,
    maxV,
    minV,
    topV: Number.NaN,
    baseV: Number.NaN,
    avgV,
    rmsV,
    posWidthS: Number.NaN,
    negWidthS: Number.NaN,
    posDutyPct: Number.NaN,
    negDutyPct: Number.NaN,
  };
}

/**
 * Compute full auto-measurements from a waveform channel (e.g., when ERES filtering is active
 * and device-reported measurements no longer reflect the filtered trace).
 */
export function computeChannelMeasurements(
  capture: CaptureItem,
  ch: WaveformChannel | null,
  useVisibleSlice: boolean,
  vPerDiv: number,
  vOffset: number,
  totalTimeS: number,
): ChannelMeasurements | null {
  if (!ch) return null;
  const gated = computeCursorGatedMeasurements(
    capture,
    ch,
    0,
    1,
    useVisibleSlice,
    vPerDiv,
    vOffset,
    totalTimeS,
  );
  if (!gated) {
    return computeFallbackMeasurements(ch, vPerDiv, vOffset);
  }
  const hasDuty = Number.isFinite(gated.dutyPct);
  const hasPeriod = Number.isFinite(gated.periodS);
  return {
    freqHz: gated.freqHz,
    periodS: gated.periodS,
    pkPkV: gated.pkPkV,
    amplitudeV: gated.topV - gated.baseV,
    maxV: gated.maxV,
    minV: gated.minV,
    topV: gated.topV,
    baseV: gated.baseV,
    avgV: gated.meanV,
    rmsV: gated.rmsV,
    posWidthS: hasPeriod && hasDuty ? (gated.periodS * gated.dutyPct) / 100 : Number.NaN,
    negWidthS: hasPeriod && hasDuty ? (gated.periodS * (100 - gated.dutyPct)) / 100 : Number.NaN,
    posDutyPct: gated.dutyPct,
    negDutyPct: hasDuty ? 100 - gated.dutyPct : Number.NaN,
  };
}
