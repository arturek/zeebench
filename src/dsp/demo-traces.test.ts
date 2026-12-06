import { describe, expect, it } from "vitest";
import { DEFAULT_MANUAL_SCALE, resolveCaptureScale } from "../model/capture.ts";
import {
  createFftDemoCapture,
  createPhosphorDemoCapture,
  createSincDemoCapture,
} from "./demo-traces.ts";
import { DEFAULT_FFT_CONFIG, computeCaptureFft } from "./fft.ts";

describe("Demo showcase captures", () => {
  it("creates 60k-sample dual-channel Phosphor demo with glitch spikes", () => {
    const cap = createPhosphorDemoCapture();
    expect(cap.ch1?.kind).toBe("raw");
    expect(cap.ch2?.kind).toBe("raw");
    if (cap.ch1?.kind === "raw") {
      expect(cap.ch1.samples.length).toBe(60_000);
      // Verify spike near sample 15200 reaches near top of grid
      expect(cap.ch1.samples[15200] ?? 127).toBeLessThan(50);
    }
  });

  it("creates 48-sample fast 50 ns/div Sinc demo", () => {
    const cap = createSincDemoCapture();
    expect(cap.scopeState?.timebaseLabel).toBe("50ns");
    expect(cap.ch1?.kind).toBe("raw");
    if (cap.ch1?.kind === "raw") {
      expect(cap.ch1.samples.length).toBe(48);
    }
  });

  it("creates 60k-sample FFT demo with ~10 kHz fundamental, ~5.1% THD, and 137.5 kHz spur", () => {
    const cap = createFftDemoCapture();
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);
    const res = computeCaptureFft(
      cap,
      scale,
      { ...DEFAULT_FFT_CONFIG, window: "blackman" },
      false,
      true,
      true,
    )!;
    expect(res).not.toBeNull();
    expect(res.primary!.harmonics!.fundamental.freqHz).toBeCloseTo(10_000, -1);
    expect(res.primary!.harmonics!.thdPct).toBeGreaterThan(4.5);
    expect(res.primary!.harmonics!.thdPct).toBeLessThan(5.8);
    expect(res.primary!.peaks.some((p) => Math.abs(p.freqHz - 137_500) < 200)).toBe(true);
    expect(res.ch2!.peaks[0]!.freqHz).toBeCloseTo(25_000, -1);
  });
});
