import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANUAL_SCALE,
  captureFromAscii,
  exportCaptureCsv,
  resolveCaptureScale,
  sampleChannelAtUnitX,
} from "../model/capture.ts";
import {
  UNIT_AXIS,
  X_LIMITS,
  Y_LIMITS,
  axisSpan,
  axisSpanToSlider,
  columnSpans,
  columnSpansFloat,
  distinctValues,
  isUnitAxis,
  panAxis,
  resizeAxisEdge,
  setAxisSpanCentered,
  sliderToAxisSpan,
  smoothSamples,
  zoomAxisAt,
} from "./decimate.ts";

describe("Plot decimation, zoom/pan, and scale isolation", () => {
  it("preserves single-sample spikes in columnSpans", () => {
    const samples = new Uint8Array(1000).fill(127);
    samples[503] = 10; // narrow upward spike
    samples[777] = 240; // narrow downward spike

    const spans = columnSpans(samples, 100);
    expect(spans.length).toBe(100);
    expect(spans.some((s) => s.min === 10)).toBe(true);
    expect(spans.some((s) => s.max === 240)).toBe(true);
  });

  it("deduplicates dot values and smooths samples", () => {
    const arr = new Uint8Array([100, 100, 50, 200, 50]);
    expect(distinctValues(arr, 0, arr.length)).toEqual([50, 100, 200]);
    const sm = smoothSamples(arr, 1);
    expect(sm.length).toBe(arr.length);
  });

  it("snaps to UNIT_AXIS detent when zooming back through 1.0", () => {
    const zoomedIn = zoomAxisAt(UNIT_AXIS, 0.5, 0.5, 0.01, X_LIMITS);
    expect(zoomedIn.hi - zoomedIn.lo).toBeCloseTo(0.5, 6);

    const snapped = zoomAxisAt(zoomedIn, 0.3, 2.5, 0.01, X_LIMITS);
    expect(isUnitAxis(snapped)).toBe(true);

    // Voltage axis allows zooming out past 0..1 to full ADC headroom
    const zoomedOutY = zoomAxisAt(UNIT_AXIS, 0.5, 1.5, 0.04, Y_LIMITS);
    expect(zoomedOutY.lo).toBeCloseTo(Y_LIMITS.lo, 6);
    expect(zoomedOutY.hi).toBeCloseTo(Y_LIMITS.hi, 6);

    // Pan stops cleanly at limits
    const panned = panAxis(zoomedIn, 10, X_LIMITS);
    expect(panned.hi).toBeCloseTo(1, 6);
    expect(panned.lo).toBeCloseTo(0.5, 6);

    // Resize left/right edges while keeping opposite edge fixed and enforcing minSpan/limits
    const widenedLeft = resizeAxisEdge({ lo: 0.3, hi: 0.7 }, "lo", 0.1, 0.05, X_LIMITS);
    expect(widenedLeft.lo).toBeCloseTo(0.1, 6);
    expect(widenedLeft.hi).toBeCloseTo(0.7, 6);

    const clampedLeft = resizeAxisEdge({ lo: 0.3, hi: 0.7 }, "lo", 0.9, 0.05, X_LIMITS);
    expect(clampedLeft.lo).toBeCloseTo(0.65, 6);
    expect(clampedLeft.hi).toBeCloseTo(0.7, 6);

    const widenedRight = resizeAxisEdge({ lo: 0.3, hi: 0.7 }, "hi", 1.2, 0.05, X_LIMITS);
    expect(widenedRight.lo).toBeCloseTo(0.3, 6);
    expect(widenedRight.hi).toBeCloseTo(1.0, 6);

    const clampedRight = resizeAxisEdge({ lo: 0.3, hi: 0.7 }, "hi", 0.1, 0.05, X_LIMITS);
    expect(clampedRight.lo).toBeCloseTo(0.3, 6);
    expect(clampedRight.hi).toBeCloseTo(0.35, 6);
  });

  it("exports calibrated CSV using per-capture scale", () => {
    const cap = captureFromAscii({ ch1: new Uint8Array([27, 127, 227]), ch2: null }, new Uint8Array());
    const scale = resolveCaptureScale(cap, { ...DEFAULT_MANUAL_SCALE, vPerDivCh1: 2.0 });
    expect(scale.fromMetadata).toBe(false);
    const csv = exportCaptureCsv(cap, scale);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("index,time_s,ch1_V");
    // 27 = +4 div = +8V, 127 = 0V, 227 = -4 div = -8V
    expect(lines[1]).toContain(",8.000000");
    expect(lines[2]).toContain(",0.000000");
    expect(lines[3]).toContain(",-8.000000");

    // Verify trace cursor sampling at unitX = 0, 0.5, 1
    const s0 = sampleChannelAtUnitX(cap, cap.ch1, 0, false, 2.0, 0);
    const s1 = sampleChannelAtUnitX(cap, cap.ch1, 0.5, false, 2.0, 0);
    const s2 = sampleChannelAtUnitX(cap, cap.ch1, 1, false, 2.0, 0);
    expect(s0?.volts).toBeCloseTo(8, 5);
    expect(s1?.volts).toBeCloseTo(0, 5);
    expect(s2?.volts).toBeCloseTo(-8, 5);

    // CSV export with multiple Math columns
    const csvMath = exportCaptureCsv(cap, scale, [
      { csvColumn: "m1_ch1_minus_ch2_V", samples: new Float32Array([1.25, 0, -1.25]) },
      { csvColumn: "m2_ch1_filtered_V", samples: new Float32Array([4.0, 0, -4.0]) },
    ]);
    const mLines = csvMath.trim().split("\n");
    expect(mLines[0]).toBe("index,time_s,ch1_V,m1_ch1_minus_ch2_V,m2_ch1_filtered_V");
    expect(mLines[1]).toContain(",8.000000,1.250000,4.000000");
    expect(mLines[3]).toContain(",-8.000000,-1.250000,-4.000000");

    // Float spike-preserving decimation
    const fArr = new Float32Array(1000).fill(0);
    fArr[333] = 12.5;
    fArr[666] = -9.25;
    const fSpans = columnSpansFloat(fArr, 100);
    expect(fSpans.some((s) => s.max === 12.5)).toBe(true);
    expect(fSpans.some((s) => s.min === -9.25)).toBe(true);
  });

  it("maps vertical scale slider logarithmically and centers/snaps axis span", () => {
    const yMinSpan = 8 / 200;
    const yMaxSpan = Y_LIMITS.hi - Y_LIMITS.lo;
    for (const t of [0, 0.5, 1]) {
      const span = sliderToAxisSpan(t, yMinSpan, yMaxSpan);
      expect(axisSpanToSlider(span, yMinSpan, yMaxSpan)).toBeCloseTo(t, 6);
    }
    expect(sliderToAxisSpan(0, yMinSpan, yMaxSpan)).toBeCloseTo(yMaxSpan, 6);
    expect(sliderToAxisSpan(1, yMinSpan, yMaxSpan)).toBeCloseTo(yMinSpan, 6);
    const tUnitY = axisSpanToSlider(1.0, yMinSpan, yMaxSpan);
    expect(sliderToAxisSpan(tUnitY, yMinSpan, yMaxSpan)).toBeCloseTo(1.0, 6);

    const xMinSpan = 0.05;
    const xMaxSpan = X_LIMITS.hi - X_LIMITS.lo;
    for (const t of [0, 0.5, 1]) {
      const span = sliderToAxisSpan(t, xMinSpan, xMaxSpan);
      expect(axisSpanToSlider(span, xMinSpan, xMaxSpan)).toBeCloseTo(t, 6);
    }
    expect(axisSpanToSlider(1.0, xMinSpan, xMaxSpan)).toBeCloseTo(0, 6);

    // Preserves center while zooming in/out
    const offCenter = { lo: 0.2, hi: 0.6 }; // center 0.4, span 0.4
    const zoomedIn = setAxisSpanCentered(offCenter, 0.2, yMinSpan, Y_LIMITS);
    expect((zoomedIn.lo + zoomedIn.hi) / 2).toBeCloseTo(0.4, 6);
    expect(axisSpan(zoomedIn)).toBeCloseTo(0.2, 6);

    // Clamps within Y_LIMITS when zooming out past bounds
    const zoomedOutY = setAxisSpanCentered(offCenter, yMaxSpan * 2, yMinSpan, Y_LIMITS);
    expect(zoomedOutY.lo).toBeCloseTo(Y_LIMITS.lo, 6);
    expect(zoomedOutY.hi).toBeCloseTo(Y_LIMITS.hi, 6);

    // Clamps within X_LIMITS when near edge
    const nearEdge = { lo: 0.8, hi: 0.9 };
    const widenedX = setAxisSpanCentered(nearEdge, 0.4, xMinSpan, X_LIMITS);
    expect(widenedX.hi).toBeCloseTo(1.0, 6);
    expect(widenedX.lo).toBeCloseTo(0.6, 6);

    // Snaps cleanly to UNIT_AXIS within unitSnapTolerance
    const snapped = setAxisSpanCentered(offCenter, 1.02, yMinSpan, Y_LIMITS);
    expect(isUnitAxis(snapped)).toBe(true);
  });
});
