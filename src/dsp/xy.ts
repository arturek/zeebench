/**
 * XY (Lissajous) Mode data extraction, coordinate mapping, and phase-shift analysis.
 *
 * Maps CH1 (horizontal X) vs CH2 (vertical Y) — or swapped — using calibrated
 * physical voltages so phase shift, correlation, and I–V slopes remain accurate
 * even when CH1 and CH2 use different V/div or V/offset settings.
 */

import {
  screenByteToVolts,
  toScreenChannel,
  type CaptureItem,
  type ResolvedScale,
  type SampleArray,
  type WaveformChannel,
} from "../model/capture.ts";
import { SCREEN_CENTER_ADC, VERTICAL_DIVS } from "../parsers/units.ts";
import { screenByteToUnitY } from "../plot/decimate.ts";

export type PlotMode = "yt" | "xy" | "fft";

export interface XyData {
  xBytes: SampleArray;
  yBytes: SampleArray;
  xVolts: Float32Array;
  yVolts: Float32Array;
  xLabel: "CH1" | "CH2";
  yLabel: "CH1" | "CH2";
  xVPerDiv: number;
  xVOff: number;
  yVPerDiv: number;
  yVOff: number;
  count: number;
  /** Pearson correlation r in [-1, 1] (NaN if either channel is flat DC). */
  correlation: number;
  /** Estimated unsigned phase shift |phi| = acos(r) in [0, 180] degrees (NaN if flat). */
  phaseDeg: number;
  /** Signed phase shift in [-180, 180] degrees (+ means Y leads X, - means Y lags X). */
  signedPhaseDeg: number;
  xMinV: number;
  xMaxV: number;
  yMinV: number;
  yMaxV: number;
}

/**
 * Convert a screen-coordinate ADC byte (27 = +4 div, 127 = 0 div, 227 = -4 div)
 * into XY horizontal unit coordinate (0 = left/-4 div, 0.5 = center/0 div, 1 = right/+4 div).
 */
export function screenByteToXyUnitX(screenByte: number): number {
  return 1 - screenByteToUnitY(screenByte);
}

/**
 * Convert an XY horizontal unit coordinate (0 = left/-4 div, 1 = right/+4 div)
 * into calibrated voltage.
 */
export function xyUnitXToVolts(unitX: number, vPerDiv: number, vOffset: number): number {
  return vOffset + (unitX - 0.5) * VERTICAL_DIVS * vPerDiv;
}

function extractScreenBytes(
  capture: CaptureItem,
  ch: WaveformChannel,
  useVisibleSlice: boolean,
): SampleArray {
  ch = toScreenChannel(ch);
  if (ch.kind === "envelope") {
    const n = Math.min(ch.min.length, ch.max.length);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = Math.round(((ch.min[i] ?? SCREEN_CENTER_ADC) + (ch.max[i] ?? SCREEN_CENTER_ADC)) / 2);
    }
    return out;
  }
  return useVisibleSlice && capture.visibleRange
    ? ch.samples.subarray(capture.visibleRange.start, capture.visibleRange.end)
    : ch.samples;
}

/**
 * Extract paired XY arrays and Lissajous phase/correlation metrics for a dual-channel capture.
 * Returns `null` when the capture has fewer than 2 channels or is an LCD screenshot.
 */
export function extractXyData(
  capture: CaptureItem | null,
  scale: ResolvedScale,
  useVisibleSlice: boolean,
  swapAxes = false,
): XyData | null {
  if (!capture || capture.kind === "lcd-screenshot" || !capture.ch1 || !capture.ch2 ||
      (capture.timing && (capture.ch1.kind !== "raw" || capture.ch2.kind !== "raw"))) {
    return null;
  }

  const ch1Raw = extractScreenBytes(capture, capture.ch1, useVisibleSlice);
  const ch2Raw = extractScreenBytes(capture, capture.ch2, useVisibleSlice);
  const count = Math.min(ch1Raw.length, ch2Raw.length);
  if (count === 0) return null;

  const xBytes = swapAxes ? ch2Raw.subarray(0, count) : ch1Raw.subarray(0, count);
  const yBytes = swapAxes ? ch1Raw.subarray(0, count) : ch2Raw.subarray(0, count);
  const xLabel: "CH1" | "CH2" = swapAxes ? "CH2" : "CH1";
  const yLabel: "CH1" | "CH2" = swapAxes ? "CH1" : "CH2";
  const xVPerDiv = swapAxes ? scale.vPerDivCh2 : scale.vPerDivCh1;
  const xVOff = swapAxes ? scale.vOffCh2 : scale.vOffCh1;
  const yVPerDiv = swapAxes ? scale.vPerDivCh1 : scale.vPerDivCh2;
  const yVOff = swapAxes ? scale.vOffCh1 : scale.vOffCh2;

  const xVolts = new Float32Array(count);
  const yVolts = new Float32Array(count);

  let sumX = 0;
  let sumY = 0;
  let xMinV = Number.POSITIVE_INFINITY;
  let xMaxV = Number.NEGATIVE_INFINITY;
  let yMinV = Number.POSITIVE_INFINITY;
  let yMaxV = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < count; i++) {
    const vx = screenByteToVolts(xBytes[i] ?? SCREEN_CENTER_ADC, xVPerDiv, xVOff);
    const vy = screenByteToVolts(yBytes[i] ?? SCREEN_CENTER_ADC, yVPerDiv, yVOff);
    xVolts[i] = vx;
    yVolts[i] = vy;
    sumX += vx;
    sumY += vy;
    if (vx < xMinV) xMinV = vx;
    if (vx > xMaxV) xMaxV = vx;
    if (vy < yMinV) yMinV = vy;
    if (vy > yMaxV) yMaxV = vy;
  }

  const meanX = sumX / count;
  const meanY = sumY / count;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let crossSum = 0;

  let prevDx = xVolts[0]! - meanX;
  let prevDy = yVolts[0]! - meanY;
  sxx += prevDx * prevDx;
  syy += prevDy * prevDy;
  sxy += prevDx * prevDy;

  for (let i = 1; i < count; i++) {
    const dx = xVolts[i]! - meanX;
    const dy = yVolts[i]! - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    // Signed shoelace cross-product: negative for clockwise loop (Y leads X)
    crossSum += prevDx * dy - prevDy * dx;
    prevDx = dx;
    prevDy = dy;
  }

  const denom = Math.sqrt(sxx * syy);
  let correlation = Number.NaN;
  let phaseDeg = Number.NaN;
  let signedPhaseDeg = Number.NaN;

  if (denom > 1e-12) {
    correlation = Math.max(-1, Math.min(1, sxy / denom));
    phaseDeg = (Math.acos(correlation) * 180) / Math.PI;
    // For x = A sin(wt), y = B sin(wt + phi): crossSum has opposite sign of sin(phi)
    const sign = Math.abs(crossSum) < 1e-12 ? 1 : crossSum < 0 ? 1 : -1;
    signedPhaseDeg = sign * phaseDeg;
  }

  return {
    xBytes,
    yBytes,
    xVolts,
    yVolts,
    xLabel,
    yLabel,
    xVPerDiv,
    xVOff,
    yVPerDiv,
    yVOff,
    count,
    correlation,
    phaseDeg,
    signedPhaseDeg,
    xMinV,
    xMaxV,
    yMinV,
    yMaxV,
  };
}

export function formatPhaseRelation(xy: XyData): string {
  if (!Number.isFinite(xy.phaseDeg)) return "—";
  if (xy.phaseDeg < 2) return `0.0° (In-phase)`;
  if (xy.phaseDeg > 178) return `180.0° (Inverted)`;
  const dir = xy.signedPhaseDeg >= 0 ? `${xy.yLabel} leads` : `${xy.yLabel} lags`;
  return `${xy.phaseDeg.toFixed(1)}° (${dir})`;
}
