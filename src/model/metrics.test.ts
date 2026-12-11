import { describe, expect, it } from "vitest";
import { computeChannelStats, type WaveformChannel } from "./capture.ts";
import { computeFallbackMeasurements, formatMetricValue } from "./metrics.ts";

describe("Big-readout metrics helpers", () => {
  it("reports calibrated envelope extrema without inventing mean or RMS", () => {
    const calibration = { zeroCode: 128, voltsPerCode: 0.1 };
    const envelope: WaveformChannel = {
      kind: "envelope", min: Uint8Array.of(118, 118), max: Uint8Array.of(138, 138), calibration,
    };
    const stats = computeChannelStats(envelope, 1, 0);
    const preview = computeFallbackMeasurements(envelope, 1, 0);
    expect(stats).toMatchObject({ minV: -1, maxV: 1 });
    expect(stats?.avgV).toBeNaN();
    expect(formatMetricValue("min", preview)).toBe("-1.00V");
    expect(formatMetricValue("max", preview)).toBe("1.00V");
    expect(formatMetricValue("pkPk", preview)).toBe("2.00V");
    expect(formatMetricValue("avg", preview)).toBe("—");
    expect(formatMetricValue("rms", preview)).toBe("—");

    const raw = computeFallbackMeasurements({
      kind: "raw", samples: Uint8Array.of(118, 138, 118, 138), calibration,
    }, 1, 0);
    expect(raw).toMatchObject({ minV: -1, maxV: 1, pkPkV: 2, avgV: 0, rmsV: 1 });
  });

  it("computes accurate fallback voltage metrics (PkPk, Max, Min, Avg, RMS) for raw traces", () => {
    // Alternating +1V (screenByte 102) and -1V (screenByte 152) at 1 V/div -> PkPk=2V, Avg=0V, RMS=1V
    const samples = Uint8Array.from([102, 152, 102, 152]);
    const meas = computeFallbackMeasurements({ kind: "raw", samples }, 1.0, 0);
    expect(meas).not.toBeNull();
    expect(meas?.maxV).toBeCloseTo(1.0, 5);
    expect(meas?.minV).toBeCloseTo(-1.0, 5);
    expect(meas?.pkPkV).toBeCloseTo(2.0, 5);
    expect(meas?.avgV).toBeCloseTo(0.0, 5);
    expect(meas?.rmsV).toBeCloseTo(1.0, 5);
    expect(formatMetricValue("pkPk", meas)).toBe("2.00V");
    expect(formatMetricValue("freq", meas)).toBe("—");
  });
});
