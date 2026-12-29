import { describe, expect, it } from "vitest";
import type { CaptureItem, ResolvedScale } from "../model/capture.ts";
import { computeChannelMeasurements } from "../model/metrics.ts";
import {
  DEFAULT_ERES_CONFIG,
  applyEresToCapture,
  applyEresToChannel,
  estimateEresCutoffHz,
  formatEresBadge,
  normalizeEresConfig,
} from "./eres.ts";

const TEST_SCALE: ResolvedScale = {
  vPerDivCh1: 1,
  vPerDivCh2: 1,
  vOffCh1: 0,
  vOffCh2: 0,
  tPerDivMs: 1,
  fromMetadata: false,
  probeCh1: "1X",
  probeCh2: "1X",
  couplingCh1: "DC",
  couplingCh2: "DC",
};

function makeCapture(
  ch1Samples: Uint8Array,
  ch2Samples?: Uint8Array,
): CaptureItem {
  return {
    id: "test-cap",
    kind: "fpga-dump",
    title: "Test",
    createdAt: "2026-01-01T00:00:00.000Z",
    deviceModel: "DSO3D12",
    rawBytes: new Uint8Array(0),
    ch1: { kind: "raw", samples: ch1Samples },
    ch2: ch2Samples ? { kind: "raw", samples: ch2Samples } : null,
    visibleRange: null,
    scopeState: {
      timebaseLabel: "1ms",
      timebaseNsPerDiv: 1_000_000,
      sampleRateHz: 1_000_000,
      bufferDepth: ch1Samples.length,
      triggerSource: "CH1",
      triggerMode: "Auto",
      triggerEdge: "Rising",
      triggerLevelV: 0,
      triggerDelayS: 0,
      cursorsXEnable: false,
      cursorsYEnable: false,
      cursorX1Frac: 0.25,
      cursorX2Frac: 0.75,
      cursorY1Frac: 0.25,
      cursorY2Frac: 0.75,
      activeChannel: 0,
      ch1: {
        vdivV: 1,
        coupling: "DC",
        probe: "1X",
        probeMode: 0,
        vOffsetV: 0,
        zeroVoltPixels: 0,
        measurements: null,
      },
      ch2: ch2Samples
        ? {
            vdivV: 1,
            coupling: "DC",
            probe: "1X",
            probeMode: 0,
            vOffsetV: 0,
            zeroVoltPixels: 0,
            measurements: null,
          }
        : null,
    },
    lcd: null,
  };
}

describe("ERES (Resolution Enhancement)", () => {
  it("normalizes missing, partial, and invalid configs safely", () => {
    expect(normalizeEresConfig(undefined)).toEqual(DEFAULT_ERES_CONFIG);
    expect(normalizeEresConfig(null)).toEqual(DEFAULT_ERES_CONFIG);
    expect(
      normalizeEresConfig({
        ch1Bits: 1,
        ch2Bits: 99,
        applyToMeasurements: false,
      }),
    ).toEqual({
      ch1Bits: 1,
      ch2Bits: 0,
      applyToMeasurements: false,
      showRawGhost: false,
    });
  });

  it("preserves referential identity when ERES is Off or channel is an envelope", () => {
    const cap = makeCapture(new Uint8Array([100, 120, 140]));
    expect(applyEresToCapture(cap, DEFAULT_ERES_CONFIG)).toBe(cap);

    const envCap: CaptureItem = {
      ...cap,
      ch1: { kind: "envelope", min: new Uint8Array([100]), max: new Uint8Array([150]) },
    };
    expect(
      applyEresToCapture(envCap, {
        ch1Bits: 1.5,
        ch2Bits: 0,
        applyToMeasurements: true,
        showRawGhost: false,
      }),
    ).toBe(envCap);
  });

  it("reduces high-frequency noise, preserves DC, and keeps step midpoint zero-phase", () => {
    const n = 200;
    const noisy = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const base = i < 100 ? 80 : 180;
      const jitter = i % 2 === 0 ? 4 : -4;
      noisy[i] = base + jitter;
    }

    const filtered = applyEresToChannel({ kind: "raw", samples: noisy }, 1);
    expect(filtered).not.toBeNull();
    expect(filtered!.kind).toBe("raw");
    if (filtered!.kind === "raw") {
      expect(filtered!.samples).toBeInstanceOf(Float32Array);
      // Flat plateau noise should be strongly attenuated
      let maxFlatDev = 0;
      for (let i = 20; i < 80; i++) {
        maxFlatDev = Math.max(maxFlatDev, Math.abs(filtered!.samples[i]! - 80));
      }
      expect(maxFlatDev).toBeLessThan(1.2);
      // DC mean preserved
      let sum = 0;
      for (let i = 0; i < filtered!.samples.length; i++) {
        sum += filtered!.samples[i]!;
      }
      const avg = sum / filtered!.samples.length;
      expect(avg).toBeCloseTo(130, 0);
      // Zero-phase: midpoint around index 99..100 stays centered near 130
      const midVal = (filtered!.samples[99]! + filtered!.samples[100]!) / 2;
      expect(midVal).toBeCloseTo(130, 0);
    }
  });

  it("estimates monotonically decreasing -3 dB cutoff frequencies as ERES bits increase", () => {
    const sr = 1_000_000;
    expect(estimateEresCutoffHz(0, sr)).toBeNull();
    const f05 = estimateEresCutoffHz(0.5, sr)!;
    const f10 = estimateEresCutoffHz(1, sr)!;
    const f15 = estimateEresCutoffHz(1.5, sr)!;
    const f20 = estimateEresCutoffHz(2, sr)!;
    expect(f05).toBeGreaterThan(f10);
    expect(f10).toBeGreaterThan(f15);
    expect(f15).toBeGreaterThan(f20);
  });

  it("formats concise on-canvas badges for single, dual, and display-only modes", () => {
    const cap = makeCapture(new Uint8Array(100), new Uint8Array(100));
    expect(formatEresBadge(DEFAULT_ERES_CONFIG, cap, TEST_SCALE, true, true)).toBeNull();

    const ch1Only = formatEresBadge(
      { ch1Bits: 1, ch2Bits: 0, applyToMeasurements: true, showRawGhost: false },
      cap,
      TEST_SCALE,
      true,
      true,
    );
    expect(ch1Only).toContain("CH1 ERES +1b");
    expect(ch1Only).not.toContain("Display");

    const bothSameDisplay = formatEresBadge(
      { ch1Bits: 1.5, ch2Bits: 1.5, applyToMeasurements: false, showRawGhost: true },
      cap,
      TEST_SCALE,
      true,
      true,
    );
    expect(bothSameDisplay).toContain("ERES +1.5b");
    expect(bothSameDisplay).toContain("Display");

    const hiddenCh1 = formatEresBadge(
      { ch1Bits: 1, ch2Bits: 0, applyToMeasurements: true, showRawGhost: false },
      cap,
      TEST_SCALE,
      false,
      true,
    );
    expect(hiddenCh1).toBeNull();
  });

  it("computes full channel measurements on ERES-filtered waveforms", () => {
    // 1000 samples at 1 MSa/s = 1 ms total, 10 cycles of 10 kHz square wave with +/- 3 LSB noise
    const n = 1000;
    const samples = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const high = i % 100 < 50;
      const base = high ? 177 : 77; // +/- 2 V at 1 V/div (25 px/div, center 127)
      samples[i] = base + (i % 2 === 0 ? 3 : -3);
    }
    const rawCap = makeCapture(samples);
    const filteredCap = applyEresToCapture(rawCap, {
      ch1Bits: 1,
      ch2Bits: 0,
      applyToMeasurements: true,
      showRawGhost: false,
    })!;
    const meas = computeChannelMeasurements(filteredCap, filteredCap.ch1, false, 1, 0, 1e-3);
    expect(meas).not.toBeNull();
    expect(meas!.freqHz).toBeCloseTo(10_000, -2);
    expect(meas!.posDutyPct).toBeCloseTo(50, 0);
    // Filtered Pk-Pk should be closer to 4.0 V than the noisy 4.24 V raw Pk-Pk
    expect(meas!.pkPkV).toBeGreaterThan(3.8);
    expect(meas!.pkPkV).toBeLessThan(4.15);
  });
});
