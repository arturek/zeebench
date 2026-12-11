import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANUAL_SCALE,
  captureFromAscii,
  resolveCaptureScale,
} from "../model/capture.ts";
import { HORIZONTAL_DIVS, PIXELS_PER_DIV, SCREEN_CENTER_ADC } from "../parsers/units.ts";
import {
  computeCursorGatedMeasurements,
  computeGatedMeasurementsFromVolts,
} from "./gated.ts";

describe("Cursor-Gated Measurements (X1–X2)", () => {
  it("uses only the covered bounds and bucket timing for calibrated previews", () => {
    const cap = captureFromAscii({ ch1: Uint8Array.of(), ch2: null }, Uint8Array.of());
    cap.timing = { startS: -0.002, stepS: 0.001 };
    cap.ch1 = {
      kind: "envelope",
      min: Uint8Array.of(118, 118, 0),
      max: Uint8Array.of(138, 138, 255),
      calibration: { zeroCode: 128, voltsPerCode: 0.1 },
    };
    const m = computeCursorGatedMeasurements(cap, cap.ch1, 0.5, 0, false, 1, 0, 0.002);
    expect(m).toMatchObject({ sampleCount: 2, minV: -1, maxV: 1, pkPkV: 2, spanS: 0.001 });
    expect(m?.meanV).toBeNaN();
    expect(m?.rmsV).toBeNaN();
    expect(m?.freqHz).toBeNaN();
    expect(m?.pulseCount).toBeNaN();
  });

  it("computes Vpp, Mean, RMS, Freq, Duty, Pulse Count, and 10%-90% Rise/Fall on trapezoidal PWM", () => {
    // 1 kHz PWM (T = 1 ms), 30% duty, 0V..4V, 20 µs linear rise, 40 µs linear fall, fs = 1 MHz (dt = 1 µs)
    const dtS = 1e-6;
    const periodSamples = 1000;
    const cycles = 5;
    const n = periodSamples * cycles;
    const volts = new Float32Array(n);

    // Build waveform: idle 0V at start, 5 clean pulses:
    // low [0..100), rise [100..120) -> 20 µs full 0->4V => 10%-90% = 16 µs
    // high [120..400) -> mid-to-mid high width = 300 µs (30% duty)
    // fall [400..440) -> 40 µs full 4->0V => 90%-10% = 32 µs (center at 420, rise center at 110 -> high width = 310 µs)
    // Wait: let's center rise at 110 (100..120) and fall at 410 (390..430) so mid-to-mid duty is exact 30.0%!
    for (let c = 0; c < cycles; c++) {
      const base = c * periodSamples;
      for (let k = 0; k < periodSamples; k++) {
        let v = 0;
        if (k < 100) v = 0;
        else if (k < 120) v = ((k - 100) / 20) * 4;
        else if (k < 390) v = 4;
        else if (k < 430) v = (1 - (k - 390) / 40) * 4;
        else v = 0;
        volts[base + k] = v;
      }
    }

    const m = computeGatedMeasurementsFromVolts(volts, dtS);
    expect(m).not.toBeNull();
    expect(m!.pkPkV).toBeCloseTo(4.0, 4);
    expect(m!.minV).toBeCloseTo(0.0, 4);
    expect(m!.maxV).toBeCloseTo(4.0, 4);
    expect(m!.freqHz).toBeCloseTo(1000, 1);
    expect(m!.periodS).toBeCloseTo(1e-3, 6);
    expect(m!.dutyPct).toBeCloseTo(30.0, 1);
    expect(m!.pulseCount).toBe(5);
    // 10%..90% of a 20 µs linear ramp = 0.8 * 20 µs = 16 µs
    expect(m!.riseTimeS).toBeCloseTo(16e-6, 7);
    // 90%..10% of a 40 µs linear ramp = 0.8 * 40 µs = 32 µs
    expect(m!.fallTimeS).toBeCloseTo(32e-6, 7);
  });

  it("ignores ringing overshoot via bimodal Base/Top when computing 10%-90% Rise Time", () => {
    const dtS = 1e-6;
    const n = 400;
    const volts = new Float32Array(n);
    // Base plateau = 0V [0..150), 10 µs rise [150..160), overshoot spike to 5V at 161..164, Top plateau = 4V [165..400)
    for (let i = 0; i < n; i++) {
      if (i < 150) volts[i] = 0;
      else if (i < 160) volts[i] = ((i - 150) / 10) * 4;
      else if (i < 165) volts[i] = 5.0; // 25% overshoot
      else volts[i] = 4.0;
    }

    const m = computeGatedMeasurementsFromVolts(volts, dtS);
    expect(m).not.toBeNull();
    expect(m!.baseV).toBeCloseTo(0, 2);
    expect(m!.topV).toBeCloseTo(4.0, 2);
    // 10%-90% of 0->4V over 10 µs is 8 µs (would be distorted if 5V overshoot were used as 100%)
    expect(m!.riseTimeS).toBeCloseTo(8e-6, 7);
    expect(m!.pkPkV).toBeCloseTo(5.0, 4);
  });

  it("measures pure sine wave RMS, Mean, Freq, and Duty accurately", () => {
    const fs = 100_000;
    const dtS = 1 / fs;
    const n = 1000; // 10 cycles of 1 kHz
    const volts = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      volts[i] = 1.0 + 2.0 * Math.sin((2 * Math.PI * 1000 * i) / fs);
    }

    const m = computeGatedMeasurementsFromVolts(volts, dtS);
    expect(m).not.toBeNull();
    expect(m!.meanV).toBeCloseTo(1.0, 2);
    expect(m!.pkPkV).toBeCloseTo(4.0, 2);
    // RMS of DC 1V + sine amp 2V = sqrt(1^2 + 2^2/2) = sqrt(3) ≈ 1.732
    expect(m!.rmsV).toBeCloseTo(Math.sqrt(3), 2);
    expect(m!.freqHz).toBeCloseTo(1000, 1);
    expect(m!.dutyPct).toBeCloseTo(50.0, 1);
  });

  it("gates strictly between X1 and X2 (ignoring out-of-gate signal) and handles reversed cursors", () => {
    // 1201 samples (1200 intervals = exact 10 µs/sample) spanning 12 ms (1 ms/div):
    // [0..399]: flat -2V
    // [400..799]: 4 pulses of 1 kHz square wave (-1V..+3V)
    // [800..1200]: flat +4V spike
    const n = 1201;
    const ch1 = new Uint8Array(n);
    const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(SCREEN_CENTER_ADC - v * PIXELS_PER_DIV)));

    for (let i = 0; i < n; i++) {
      if (i < 400) {
        ch1[i] = toByte(-2.0);
      } else if (i < 800) {
        const phase = (i - 400) % 100;
        ch1[i] = toByte(phase >= 10 && phase < 60 ? 3.0 : -1.0);
      } else {
        ch1[i] = toByte(4.0);
      }
    }

    const cap = captureFromAscii({ ch1, ch2: null }, new Uint8Array());
    const scale = resolveCaptureScale(cap, { ...DEFAULT_MANUAL_SCALE, vPerDivCh1: 1.0, tPerDivMs: 1.0 });
    const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;

    // Gate strictly across [400..799] -> x1 = 400/1199, x2 = 799/1199 (also pass reversed x2, x1)
    const xA = 400 / (n - 1);
    const xB = 799 / (n - 1);
    const m = computeCursorGatedMeasurements(cap, cap.ch1, xB, xA, false, scale.vPerDivCh1, scale.vOffCh1, totalTimeS);
    expect(m).not.toBeNull();
    expect(m!.minV).toBeCloseTo(-1.0, 2);
    expect(m!.maxV).toBeCloseTo(3.0, 2);
    expect(m!.pkPkV).toBeCloseTo(4.0, 2);
    expect(m!.pulseCount).toBe(4);
    expect(m!.freqHz).toBeCloseTo(1000, 0);
    expect(m!.dutyPct).toBeCloseTo(50.0, 1);

    // Gate flat idle region [0..350] -> Vpp = 0, pulseCount = 0, freq = NaN
    const mFlat = computeCursorGatedMeasurements(cap, cap.ch1, 0, 350 / (n - 1), false, scale.vPerDivCh1, scale.vOffCh1, totalTimeS);
    expect(mFlat).not.toBeNull();
    expect(mFlat!.pkPkV).toBeCloseTo(0, 4);
    expect(mFlat!.meanV).toBeCloseTo(-2.0, 2);
    expect(mFlat!.pulseCount).toBe(0);
    expect(Number.isNaN(mFlat!.freqHz)).toBe(true);
  });
});
