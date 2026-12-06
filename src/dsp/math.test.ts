import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANUAL_SCALE,
  captureFromAscii,
  resolveCaptureScale,
  type CaptureItem,
} from "../model/capture.ts";
import {
  DEFAULT_MATH_CONFIG,
  applyMovingAverage,
  applyZeroPhaseLowPass,
  chooseAutoMathScale,
  computeMathTrace,
  computeMathTraces,
  createMathChannelConfig,
  createNextMathChannel,
  estimateFilterCutoffHz,
  formatMathValue,
  getDefaultMathColor,
  mathValueToUnitY,
  next125Step,
  normalizeMathChannel,
  sampleMathAtUnitX,
  unitYToMathValue,
  type MathChannelConfig,
} from "./math.ts";

describe("Math Channels DSP & Filters", () => {
  it("computes CH1 - CH2, CH1 + CH2, and CH1 * CH2 in calibrated physical units", () => {
    // CH1 bytes: 27 (+4 div), 127 (0 div), 227 (-4 div)
    // CH2 bytes: 77 (+2 div), 127 (0 div), 177 (-2 div)
    const cap = captureFromAscii(
      {
        ch1: new Uint8Array([27, 127, 227]),
        ch2: new Uint8Array([77, 127, 177]),
      },
      new Uint8Array(),
    );

    // Independent V/div and V/offset for CH1 vs CH2!
    // CH1: 2 V/div, +1V offset => [+9V, +1V, -7V]
    // CH2: 0.5 V/div, -0.5V offset => [+0.5V, -0.5V, -1.5V]
    const scale = resolveCaptureScale(cap, {
      ...DEFAULT_MANUAL_SCALE,
      vPerDivCh1: 2.0,
      vOffCh1: 1.0,
      vPerDivCh2: 0.5,
      vOffCh2: -0.5,
    });

    const sub = computeMathTrace(cap, scale, { ...DEFAULT_MATH_CONFIG, enabled: true, op: "sub" }, false);
    expect(sub).not.toBeNull();
    expect(sub!.unit).toBe("V");
    expect(Array.from(sub!.samples)).toEqual([8.5, 1.5, -5.5]);
    expect(sub!.stats.min).toBeCloseTo(-5.5, 5);
    expect(sub!.stats.max).toBeCloseTo(8.5, 5);
    expect(sub!.stats.pkPk).toBeCloseTo(14.0, 5);

    const add = computeMathTrace(cap, scale, { ...DEFAULT_MATH_CONFIG, enabled: true, op: "add" }, false);
    expect(add).not.toBeNull();
    expect(add!.unit).toBe("V");
    expect(Array.from(add!.samples)).toEqual([9.5, 0.5, -8.5]);

    const mul = computeMathTrace(cap, scale, { ...DEFAULT_MATH_CONFIG, enabled: true, op: "mul" }, false);
    expect(mul).not.toBeNull();
    expect(mul!.unit).toBe("V²");
    expect(Array.from(mul!.samples)).toEqual([4.5, -0.5, 10.5]);
  });

  it("supports single-channel filtering and returns null when required channel is missing", () => {
    const singleCh = captureFromAscii(
      { ch1: new Uint8Array([102, 127, 152, 127, 102]), ch2: null },
      new Uint8Array(),
    );
    const scale = resolveCaptureScale(singleCh, DEFAULT_MANUAL_SCALE);

    // Dual-channel op gracefully returns null on single-channel capture
    expect(
      computeMathTrace(singleCh, scale, { ...DEFAULT_MATH_CONFIG, enabled: true, op: "sub" }, false),
    ).toBeNull();

    // CH1 filtered op succeeds on single-channel capture
    const filt = computeMathTrace(
      singleCh,
      scale,
      { ...DEFAULT_MATH_CONFIG, enabled: true, op: "ch1", filter: "moving-avg", filterWindow: 3 },
      false,
    );
    expect(filt).not.toBeNull();
    expect(filt!.samples.length).toBe(5);
    expect(filt!.label).toContain("MA(3)");

    // Disabled config always returns null
    expect(
      computeMathTrace(singleCh, scale, { ...DEFAULT_MATH_CONFIG, enabled: false, op: "ch1" }, false),
    ).toBeNull();
  });

  it("preserves DC gain and zero phase alignment in Moving Average and Zero-Phase Low-Pass", () => {
    const dc = new Float32Array(128).fill(3.25);
    const maDc = applyMovingAverage(dc, 17);
    const lpDc = applyZeroPhaseLowPass(dc, 17);
    for (let i = 0; i < dc.length; i++) {
      expect(maDc[i]).toBeCloseTo(3.25, 4);
      expect(lpDc[i]).toBeCloseTo(3.25, 4);
    }

    // Symmetric Gaussian pulse centered at index 100 -> unique peak must stay at index 100 (zero phase lag)
    const n = 201;
    const pulse = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = i - 100;
      pulse[i] = 10 * Math.exp(-(d * d) / 18);
    }
    const maPulse = applyMovingAverage(pulse, 11);
    const lpPulse = applyZeroPhaseLowPass(pulse, 11);

    let maPeakIdx = 0;
    let lpPeakIdx = 0;
    for (let i = 1; i < n; i++) {
      if (maPulse[i]! > maPulse[maPeakIdx]!) maPeakIdx = i;
      if (lpPulse[i]! > lpPulse[lpPeakIdx]!) lpPeakIdx = i;
    }
    expect(maPeakIdx).toBe(100);
    expect(lpPeakIdx).toBe(100);
    // Symmetric flanks around center
    expect(maPulse[95]).toBeCloseTo(maPulse[105]!, 5);
    expect(lpPulse[95]).toBeCloseTo(lpPulse[105]!, 5);
  });

  it("matches theoretical -3 dB cutoff frequency for Zero-Phase Low-Pass", () => {
    const fs = 100_000;
    const windowSize = 33;
    const fc = estimateFilterCutoffHz("lowpass", windowSize, fs);
    expect(fc).not.toBeNull();

    // Generate a long sine wave right at f = fc and measure steady-state gain in middle
    const n = 4096;
    const sine = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      sine[i] = Math.sin((2 * Math.PI * fc! * i) / fs);
    }
    const filtered = applyZeroPhaseLowPass(sine, windowSize);
    let maxMid = 0;
    for (let i = 1024; i < 3072; i++) {
      maxMid = Math.max(maxMid, Math.abs(filtered[i]!));
    }
    // -3 dB amplitude gain is 1/sqrt(2) ≈ 0.7071
    expect(maxMid).toBeCloseTo(Math.SQRT1_2, 2);
  });

  it("selects clean 1-2-5 auto-scales and centers heavily DC-biased traces", () => {
    expect(next125Step(0.014)).toBeCloseTo(0.02, 6);
    expect(next125Step(0.45)).toBeCloseTo(0.5, 6);
    expect(next125Step(2.1)).toBeCloseTo(5, 6);

    // Symmetric ±2V signal -> 1 V/div, 0V offset
    const sym = chooseAutoMathScale(-2, 2);
    expect(sym.scalePerDiv).toBeCloseTo(1, 5);
    expect(sym.offset).toBe(0);

    // Tiny ±0.04V differential ripple -> 20 mV/div, 0V offset
    const small = chooseAutoMathScale(-0.04, 0.04);
    expect(small.scalePerDiv).toBeCloseTo(0.02, 5);
    expect(small.offset).toBe(0);

    // Heavily DC-biased [4.8, 5.2] -> 0.1 V/div, 5.0V offset
    const biased = chooseAutoMathScale(4.8, 5.2);
    expect(biased.scalePerDiv).toBeCloseTo(0.1, 5);
    expect(biased.offset).toBeCloseTo(5.0, 5);
  });

  it("formats V and V² values and round-trips unitY <-> math value", () => {
    expect(formatMathValue(0, "V²")).toBe("0.00V²");
    expect(formatMathValue(0.00025, "V²")).toBe("250.0µV²");
    expect(formatMathValue(0.125, "V²")).toBe("125.0mV²");
    expect(formatMathValue(4.5, "V²")).toBe("4.50V²");
    expect(formatMathValue(1500, "V²")).toBe("1.50kV²");
    expect(formatMathValue(3.3, "V")).toBe("3.30V");

    const u = mathValueToUnitY(2.5, 1.0, 0.5);
    expect(u).toBeCloseTo(0.25, 6);
    expect(unitYToMathValue(u, 1.0, 0.5)).toBeCloseTo(2.5, 6);
  });

  it("handles envelope captures, visible slices, and unitX cursor sampling", () => {
    const envCapture: CaptureItem = {
      id: "env1",
      kind: "gallery-screenshot",
      title: "Gallery",
      createdAt: "2026-01-01T00:00:00Z",
      deviceModel: "DSO3D12",
      rawBytes: new Uint8Array(),
      ch1: { kind: "envelope", min: new Uint8Array([77, 127]), max: new Uint8Array([77, 127]) },
      ch2: { kind: "envelope", min: new Uint8Array([127, 177]), max: new Uint8Array([127, 177]) },
      visibleRange: null,
      scopeState: null,
      lcd: null,
    };
    const scale = resolveCaptureScale(envCapture, DEFAULT_MANUAL_SCALE);
    const cfg: MathChannelConfig = { ...DEFAULT_MATH_CONFIG, enabled: true, op: "sub" };
    const trace = computeMathTrace(envCapture, scale, cfg, true);
    expect(trace).not.toBeNull();
    // CH1 = [+2V, 0V], CH2 = [0V, -2V] -> CH1 - CH2 = [+2V, +2V]
    expect(trace!.samples[0]).toBeCloseTo(2.0, 5);
    expect(trace!.samples[1]).toBeCloseTo(2.0, 5);

    const pt = sampleMathAtUnitX(trace, 0.5);
    expect(pt).not.toBeNull();
    expect(pt!.value).toBeCloseTo(2.0, 5);
  });

  it("syncs scale & offset 1:1 with CH1 or CH2 when scaleMode is match-ch1 / match-ch2", () => {
    const cap = captureFromAscii(
      {
        ch1: new Uint8Array([77, 127, 177]),
        ch2: new Uint8Array([102, 127, 152]),
      },
      new Uint8Array(),
    );
    const scale = resolveCaptureScale(cap, {
      ...DEFAULT_MANUAL_SCALE,
      vPerDivCh1: 2.0,
      vOffCh1: 1.5,
      vPerDivCh2: 0.5,
      vOffCh2: -0.75,
    });

    const mCh1 = computeMathTrace(
      cap,
      scale,
      createMathChannelConfig(1, { enabled: true, op: "ch1", filter: "none", scaleMode: "match-ch1" }),
      false,
    );
    expect(mCh1).not.toBeNull();
    expect(mCh1!.scalePerDiv).toBe(2.0);
    expect(mCh1!.offset).toBe(1.5);
    expect(mCh1!.scaleSyncTag).toBe("=CH1");
    // Exact 1:1 vertical mapping: byte 77 is +2 div -> unitY = 0.25
    expect(sampleMathAtUnitX(mCh1, 0)?.unitY).toBeCloseTo(0.25, 5);

    const mCh2 = computeMathTrace(
      cap,
      scale,
      createMathChannelConfig(2, { enabled: true, op: "ch2", filter: "none", scaleMode: "match-ch2" }),
      false,
    );
    expect(mCh2).not.toBeNull();
    expect(mCh2!.scalePerDiv).toBe(0.5);
    expect(mCh2!.offset).toBe(-0.75);
    expect(mCh2!.scaleSyncTag).toBe("=CH2");

    // Product (V²) falls back to auto instead of applying V/div sync
    const mMul = computeMathTrace(
      cap,
      scale,
      createMathChannelConfig(3, { enabled: true, op: "mul", scaleMode: "match-ch1" }),
      false,
    );
    expect(mMul).not.toBeNull();
    expect(mMul!.scaleMode).toBe("auto");
    expect(mMul!.scaleSyncTag).toBeNull();
  });

  it("computes multiple Math waveforms and migrates legacy autoScale configs", () => {
    const cap = captureFromAscii(
      {
        ch1: new Uint8Array([77, 127, 177, 127]),
        ch2: new Uint8Array([102, 127, 152, 127]),
      },
      new Uint8Array(),
    );
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);

    const m1 = createMathChannelConfig(1, { enabled: true, op: "sub" });
    const m2 = createNextMathChannel([m1], true);
    expect(m2.id).toBe("m2");
    expect(m2.name).toBe("M2");
    expect(m2.enabled).toBe(true);
    expect(m2.scaleMode).toBe("match-ch1");

    const traces = computeMathTraces(cap, scale, [m1, m2], false);
    expect(traces.length).toBe(2);
    expect(traces[0]!.csvColumn).toBe("m1_ch1_minus_ch2_V");
    expect(traces[1]!.csvColumn).toBe("m2_ch1_filtered_V");
    expect(getDefaultMathColor(0, "dark")).not.toBe(getDefaultMathColor(1, "dark"));

    const migratedManual = normalizeMathChannel({ enabled: true, op: "add", autoScale: false, scalePerDiv: 2.5 }, 0);
    expect(migratedManual.scaleMode).toBe("manual");
    expect(migratedManual.scalePerDiv).toBe(2.5);
  });
});
