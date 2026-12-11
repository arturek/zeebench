/**
 * Cursor-Gated Measurements strictly between pink X1–X2 cursors:
 *  - Vpp, Max, Min, Mean, True RMS
 *  - Hysteresis-debounced Frequency, Period, Positive Duty Cycle, and Positive Pulse Count
 *  - IEEE-181 bimodal-level 10%–90% Rise Time and 90%–10% Fall Time (sub-sample interpolated)
 */

import {
  sampleCodeToVolts,
  type CaptureItem,
  type WaveformChannel,
} from "../model/capture.ts";
import { SCREEN_CENTER_ADC } from "../parsers/units.ts";

export interface GatedMeasurements {
  sampleCount: number;
  spanS: number;
  minV: number;
  maxV: number;
  pkPkV: number;
  meanV: number;
  rmsV: number;
  baseV: number;
  topV: number;
  freqHz: number;
  periodS: number;
  dutyPct: number;
  pulseCount: number;
  riseTimeS: number;
  fallTimeS: number;
}

interface EdgeCrossing {
  kind: "rise" | "fall";
  /** Sample index at/just after the hysteresis confirmation point. */
  confirmIdx: number;
  /** Sample index just before the 50% crossing. */
  crossIdx: number;
  /** Sub-sample interpolated crossing time in seconds (relative to gated slice start). */
  timeS: number;
}

function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Estimate flat pulse Base (0%) and Top (100%) levels using a 64-bin histogram
 * so overshoot/ringing doesn't skew 10%–90% rise/fall thresholds.
 * Falls back cleanly to min/max for sinusoidal, triangular, or sparse signals.
 */
function estimateBaseTop(
  volts: Float32Array,
  minV: number,
  maxV: number,
): { baseV: number; topV: number } {
  const n = volts.length;
  const span = maxV - minV;
  if (n < 16 || span < 1e-9) {
    return { baseV: minV, topV: maxV };
  }

  const BINS = 64;
  const counts = new Uint32Array(BINS);
  const invSpan = (BINS - 1) / span;

  for (let i = 0; i < n; i++) {
    const b = Math.max(0, Math.min(BINS - 1, Math.round((volts[i]! - minV) * invSpan)));
    counts[b] = (counts[b] ?? 0) + 1;
  }

  const half = BINS >> 1;
  let lowBin = 0;
  let lowPeak = 0;
  for (let b = 0; b < half; b++) {
    const c = counts[b] ?? 0;
    if (c > lowPeak) {
      lowPeak = c;
      lowBin = b;
    }
  }

  let highBin = half;
  let highPeak = 0;
  for (let b = half; b < BINS; b++) {
    const c = counts[b] ?? 0;
    if (c > highPeak) {
      highPeak = c;
      highBin = b;
    }
  }

  // Require clear bimodal plateaus separated by at least 25% of full span
  const minPlateauCount = Math.max(3, Math.floor(n * 0.05));
  if (lowPeak < minPlateauCount || highPeak < minPlateauCount || highBin - lowBin < 16) {
    return { baseV: minV, topV: maxV };
  }

  // Refine plateau voltages by averaging samples in [mode-1 .. mode+1]
  let lowSum = 0;
  let lowN = 0;
  let highSum = 0;
  let highN = 0;
  for (let i = 0; i < n; i++) {
    const v = volts[i]!;
    const b = Math.max(0, Math.min(BINS - 1, Math.round((v - minV) * invSpan)));
    if (Math.abs(b - lowBin) <= 1) {
      lowSum += v;
      lowN++;
    } else if (Math.abs(b - highBin) <= 1) {
      highSum += v;
      highN++;
    }
  }

  const baseV = lowN > 0 ? lowSum / lowN : minV;
  const topV = highN > 0 ? highSum / highN : maxV;
  if (topV - baseV < span * 0.35) {
    return { baseV: minV, topV: maxV };
  }
  return { baseV, topV };
}

/**
 * Compute all cursor-gated measurements directly on a Float32Array of calibrated voltages
 * sampled at uniform interval `dtS` (seconds).
 */
export function computeGatedMeasurementsFromVolts(
  volts: Float32Array,
  dtS: number,
): GatedMeasurements | null {
  const n = volts.length;
  if (n === 0) return null;

  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  let sumV = 0;
  let sumSqV = 0;

  for (let i = 0; i < n; i++) {
    const v = volts[i]!;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    sumV += v;
    sumSqV += v * v;
  }

  const pkPkV = maxV - minV;
  const meanV = sumV / n;
  const rmsV = Math.sqrt(sumSqV / n);
  const spanS = n > 1 && dtS > 0 ? (n - 1) * dtS : 0;

  const { baseV, topV } = estimateBaseTop(volts, minV, maxV);
  const amp = topV - baseV;

  if (n < 2 || dtS <= 0 || amp < 1e-6) {
    return {
      sampleCount: n,
      spanS,
      minV,
      maxV,
      pkPkV,
      meanV,
      rmsV,
      baseV,
      topV,
      freqHz: Number.NaN,
      periodS: Number.NaN,
      dutyPct: Number.NaN,
      pulseCount: 0,
      riseTimeS: Number.NaN,
      fallTimeS: Number.NaN,
    };
  }

  const mid = baseV + 0.5 * amp;
  const hyst = 0.1 * amp;
  const midLo = mid - hyst;
  const midHi = mid + hyst;

  // Hysteresis-debounced mid-level crossing detector
  let state: "unknown" | "low" | "high" = "unknown";
  const edges: EdgeCrossing[] = [];

  for (let i = 0; i < n; i++) {
    const v = volts[i]!;
    if (state === "unknown") {
      if (v <= midLo) state = "low";
      else if (v >= midHi) state = "high";
      continue;
    }

    if (state === "low" && v >= midHi) {
      let j = i - 1;
      while (j > 0 && volts[j]! >= mid) j--;
      const v0 = volts[j]!;
      const v1 = volts[j + 1]!;
      const frac = v1 !== v0 ? Math.max(0, Math.min(1, (mid - v0) / (v1 - v0))) : 0;
      edges.push({
        kind: "rise",
        confirmIdx: i,
        crossIdx: j,
        timeS: (j + frac) * dtS,
      });
      state = "high";
    } else if (state === "high" && v <= midLo) {
      let j = i - 1;
      while (j > 0 && volts[j]! <= mid) j--;
      const v0 = volts[j]!;
      const v1 = volts[j + 1]!;
      const frac = v1 !== v0 ? Math.max(0, Math.min(1, (mid - v0) / (v1 - v0))) : 0;
      edges.push({
        kind: "fall",
        confirmIdx: i,
        crossIdx: j,
        timeS: (j + frac) * dtS,
      });
      state = "low";
    }
  }

  const rises = edges.filter((e) => e.kind === "rise");
  const falls = edges.filter((e) => e.kind === "fall");

  // Frequency & Period from average spacing across complete cycles
  let periodS = Number.NaN;
  let freqHz = Number.NaN;
  if (rises.length >= 2) {
    const spanR = rises[rises.length - 1]!.timeS - rises[0]!.timeS;
    if (spanR > 0) {
      periodS = spanR / (rises.length - 1);
      freqHz = 1 / periodS;
    }
  } else if (falls.length >= 2) {
    const spanF = falls[falls.length - 1]!.timeS - falls[0]!.timeS;
    if (spanF > 0) {
      periodS = spanF / (falls.length - 1);
      freqHz = 1 / periodS;
    }
  }

  // Positive pulse count (complete rising -> falling high pulses inside the gate)
  let pulseCount = 0;
  for (let i = 0; i < edges.length - 1; i++) {
    if (edges[i]!.kind === "rise" && edges[i + 1]!.kind === "fall") {
      pulseCount++;
    }
  }

  // Positive Duty Cycle averaged across complete cycles inside the gate
  let dutySum = 0;
  let dutyCount = 0;
  for (let i = 0; i < edges.length - 2; i++) {
    const e0 = edges[i]!;
    const e1 = edges[i + 1]!;
    const e2 = edges[i + 2]!;
    if (e0.kind === "rise" && e1.kind === "fall" && e2.kind === "rise") {
      const cyc = e2.timeS - e0.timeS;
      if (cyc > 0) {
        dutySum += ((e1.timeS - e0.timeS) / cyc) * 100;
        dutyCount++;
      }
    }
  }
  if (dutyCount === 0) {
    // Check fall -> rise -> fall complete cycle if gate contains one
    for (let i = 0; i < edges.length - 2; i++) {
      const e0 = edges[i]!;
      const e1 = edges[i + 1]!;
      const e2 = edges[i + 2]!;
      if (e0.kind === "fall" && e1.kind === "rise" && e2.kind === "fall") {
        const cyc = e2.timeS - e0.timeS;
        if (cyc > 0) {
          dutySum += ((e2.timeS - e1.timeS) / cyc) * 100;
          dutyCount++;
        }
      }
    }
  }
  const dutyPct = dutyCount > 0 ? Math.max(0, Math.min(100, dutySum / dutyCount)) : Number.NaN;

  // 10%–90% Rise Time and 90%–10% Fall Time with sub-sample linear interpolation
  const v10 = baseV + 0.1 * amp;
  const v90 = baseV + 0.9 * amp;
  const riseTimes: number[] = [];
  const fallTimes: number[] = [];

  for (let eIdx = 0; eIdx < edges.length; eIdx++) {
    const edge = edges[eIdx]!;
    const prevBound = eIdx > 0 ? edges[eIdx - 1]!.crossIdx : 0;
    const nextBound = eIdx + 1 < edges.length ? edges[eIdx + 1]!.crossIdx : n - 1;

    if (edge.kind === "rise") {
      // Walk backward from mid-crossing to last sample <= v10
      let loIdx = -1;
      for (let j = edge.crossIdx; j >= prevBound; j--) {
        if (volts[j]! <= v10) {
          loIdx = j;
          break;
        }
      }
      // Walk forward from mid-crossing to first sample >= v90
      let hiIdx = -1;
      for (let j = Math.min(n - 1, edge.crossIdx + 1); j <= nextBound; j++) {
        if (volts[j]! >= v90) {
          hiIdx = j;
          break;
        }
      }
      if (loIdx >= 0 && hiIdx > loIdx && loIdx + 1 < n && hiIdx > 0) {
        const a0 = volts[loIdx]!;
        const a1 = volts[loIdx + 1]!;
        const t10 = (loIdx + (a1 !== a0 ? Math.max(0, Math.min(1, (v10 - a0) / (a1 - a0))) : 0)) * dtS;

        const b0 = volts[hiIdx - 1]!;
        const b1 = volts[hiIdx]!;
        const t90 =
          (hiIdx - 1 + (b1 !== b0 ? Math.max(0, Math.min(1, (v90 - b0) / (b1 - b0))) : 0)) * dtS;

        if (t90 > t10) riseTimes.push(t90 - t10);
      }
    } else {
      // Fall edge: walk backward to last sample >= v90, forward to first sample <= v10
      let hiIdx = -1;
      for (let j = edge.crossIdx; j >= prevBound; j--) {
        if (volts[j]! >= v90) {
          hiIdx = j;
          break;
        }
      }
      let loIdx = -1;
      for (let j = Math.min(n - 1, edge.crossIdx + 1); j <= nextBound; j++) {
        if (volts[j]! <= v10) {
          loIdx = j;
          break;
        }
      }
      if (hiIdx >= 0 && loIdx > hiIdx && hiIdx + 1 < n && loIdx > 0) {
        const a0 = volts[hiIdx]!;
        const a1 = volts[hiIdx + 1]!;
        const t90 = (hiIdx + (a1 !== a0 ? Math.max(0, Math.min(1, (v90 - a0) / (a1 - a0))) : 0)) * dtS;

        const b0 = volts[loIdx - 1]!;
        const b1 = volts[loIdx]!;
        const t10 =
          (loIdx - 1 + (b1 !== b0 ? Math.max(0, Math.min(1, (v10 - b0) / (b1 - b0))) : 0)) * dtS;

        if (t10 > t90) fallTimes.push(t10 - t90);
      }
    }
  }

  return {
    sampleCount: n,
    spanS,
    minV,
    maxV,
    pkPkV,
    meanV,
    rmsV,
    baseV,
    topV,
    freqHz,
    periodS,
    dutyPct,
    pulseCount,
    riseTimeS: median(riseTimes),
    fallTimeS: median(fallTimes),
  };
}

/**
 * Compute cursor-gated measurements for a capture channel strictly between unit coordinates
 * `x1` and `x2` (in `[0, 1]`).
 */
export function computeCursorGatedMeasurements(
  capture: CaptureItem | null,
  ch: WaveformChannel | null,
  x1: number,
  x2: number,
  useVisibleSlice: boolean,
  vPerDiv: number,
  vOffset: number,
  totalTimeS: number,
): GatedMeasurements | null {
  if (!capture || !ch || capture.kind === "lcd-screenshot") return null;

  const loFrac = Math.max(0, Math.min(1, Math.min(x1, x2)));
  const hiFrac = Math.max(0, Math.min(1, Math.max(x1, x2)));

  let totalLen: number;
  let getByte: (idx: number) => number;

  if (ch.kind === "envelope") {
    totalLen = Math.min(ch.min.length, ch.max.length);
    getByte = (idx) => ((ch.min[idx] ?? SCREEN_CENTER_ADC) + (ch.max[idx] ?? SCREEN_CENTER_ADC)) / 2;
  } else {
    const slice =
      useVisibleSlice && capture.visibleRange
        ? ch.samples.subarray(capture.visibleRange.start, capture.visibleRange.end)
        : ch.samples;
    totalLen = slice.length;
    getByte = (idx) => slice[idx] ?? SCREEN_CENTER_ADC;
  }

  if (totalLen === 0) return null;

  const i0 = Math.max(0, Math.min(totalLen - 1, Math.round(loFrac * (totalLen - 1))));
  const i1 = Math.max(i0, Math.min(totalLen - 1, Math.round(hiFrac * (totalLen - 1))));
  const count = i1 - i0 + 1;
  const dtS = capture.timing?.stepS ?? (totalLen > 1 && totalTimeS > 0 ? totalTimeS / (totalLen - 1) : 0);

  if (capture.timing && ch.kind === "envelope") {
    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    for (let i = i0; i <= i1; i++) {
      const a = sampleCodeToVolts(ch, ch.min[i]!, vPerDiv, vOffset);
      const b = sampleCodeToVolts(ch, ch.max[i]!, vPerDiv, vOffset);
      minV = Math.min(minV, a, b);
      maxV = Math.max(maxV, a, b);
    }
    return {
      sampleCount: count,
      spanS: (count - 1) * dtS,
      minV,
      maxV,
      pkPkV: maxV - minV,
      meanV: NaN,
      rmsV: NaN,
      baseV: NaN,
      topV: NaN,
      freqHz: NaN,
      periodS: NaN,
      dutyPct: NaN,
      pulseCount: NaN,
      riseTimeS: NaN,
      fallTimeS: NaN,
    };
  }

  const volts = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    volts[i] = sampleCodeToVolts(ch, getByte(i0 + i), vPerDiv, vOffset);
  }

  return computeGatedMeasurementsFromVolts(volts, dtS);
}
