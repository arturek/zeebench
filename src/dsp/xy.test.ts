import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANUAL_SCALE,
  captureFromAscii,
  resolveCaptureScale,
} from "../model/capture.ts";
import { PIXELS_PER_DIV, SCREEN_CENTER_ADC } from "../parsers/units.ts";
import { UNIT_VIEW } from "../plot/decimate.ts";
import { buildXyPhosphorDensity } from "../plot/dsp.ts";
import { createXyLissajousDemoCapture } from "./demo-traces.ts";
import {
  extractXyData,
  formatPhaseRelation,
  screenByteToXyUnitX,
  xyUnitXToVolts,
} from "./xy.ts";

function toByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(SCREEN_CENTER_ADC - v * PIXELS_PER_DIV)));
}

describe("XY (Lissajous) Mode analysis & phosphor density", () => {
  it("maps ADC screen bytes to XY horizontal unit coordinates and calibrated volts", () => {
    // 27 = +4 div (right, unitX=1), 127 = 0 div (center, unitX=0.5), 227 = -4 div (left, unitX=0)
    expect(screenByteToXyUnitX(27)).toBeCloseTo(1.0, 6);
    expect(screenByteToXyUnitX(127)).toBeCloseTo(0.5, 6);
    expect(screenByteToXyUnitX(227)).toBeCloseTo(0.0, 6);

    expect(xyUnitXToVolts(1.0, 2.0, 1.0)).toBeCloseTo(9.0, 6);
    expect(xyUnitXToVolts(0.5, 2.0, 1.0)).toBeCloseTo(1.0, 6);
    expect(xyUnitXToVolts(0.0, 2.0, 1.0)).toBeCloseTo(-7.0, 6);
  });

  it("measures 0°, 90° lead/lag, and 180° phase shifts accurately and supports axis swap", () => {
    const n = 2000;
    const makePair = (phaseDeg: number) => {
      const ch1 = new Uint8Array(n);
      const ch2 = new Uint8Array(n);
      const rad = (phaseDeg * Math.PI) / 180;
      for (let i = 0; i < n; i++) {
        const t = (2 * Math.PI * 10 * i) / n;
        ch1[i] = toByte(3.0 * Math.sin(t));
        ch2[i] = toByte(3.0 * Math.sin(t + rad));
      }
      const cap = captureFromAscii({ ch1, ch2 }, new Uint8Array());
      return { cap, scale: resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE) };
    };

    const p0 = makePair(0);
    const xy0 = extractXyData(p0.cap, p0.scale, false, false)!;
    expect(xy0.correlation).toBeCloseTo(1.0, 2);
    expect(xy0.phaseDeg).toBeLessThan(1.5);
    expect(formatPhaseRelation(xy0)).toContain("In-phase");

    const p90Lead = makePair(90);
    const xy90Lead = extractXyData(p90Lead.cap, p90Lead.scale, false, false)!;
    expect(xy90Lead.phaseDeg).toBeCloseTo(90, 0);
    expect(xy90Lead.signedPhaseDeg).toBeGreaterThan(0); // CH2 leads CH1
    expect(formatPhaseRelation(xy90Lead)).toContain("CH2 leads");

    // Swapping axes flips lead/lag direction (CH1 lags CH2)
    const xy90Swapped = extractXyData(p90Lead.cap, p90Lead.scale, false, true)!;
    expect(xy90Swapped.xLabel).toBe("CH2");
    expect(xy90Swapped.yLabel).toBe("CH1");
    expect(xy90Swapped.signedPhaseDeg).toBeLessThan(0);
    expect(formatPhaseRelation(xy90Swapped)).toContain("CH1 lags");

    const p180 = makePair(180);
    const xy180 = extractXyData(p180.cap, p180.scale, false, false)!;
    expect(xy180.correlation).toBeCloseTo(-1.0, 2);
    expect(xy180.phaseDeg).toBeGreaterThan(178.5);
    expect(formatPhaseRelation(xy180)).toContain("Inverted");
  });

  it("returns null on single-channel captures and computes XY demo & phosphor buffer", () => {
    const single = captureFromAscii({ ch1: new Uint8Array([100, 127, 150]), ch2: null }, new Uint8Array());
    expect(extractXyData(single, resolveCaptureScale(single, DEFAULT_MANUAL_SCALE), false)).toBeNull();

    const demo = createXyLissajousDemoCapture();
    const scale = resolveCaptureScale(demo, DEFAULT_MANUAL_SCALE);
    const xy = extractXyData(demo, scale, true, false);
    expect(xy).not.toBeNull();
    expect(xy!.count).toBe(12_000);
    expect(xy!.phaseDeg).toBeGreaterThan(56);
    expect(xy!.phaseDeg).toBeLessThan(64);
    expect(xy!.signedPhaseDeg).toBeGreaterThan(0);

    const buf = buildXyPhosphorDensity(xy!.xBytes, xy!.yBytes, UNIT_VIEW, 160, 160);
    expect(buf.maxCount).toBeGreaterThan(10);
  });
});
