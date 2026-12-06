import { describe, expect, it } from "vitest";
import { computeFallbackMeasurements, formatMetricValue } from "./metrics.ts";

describe("Big-readout metrics helpers", () => {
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
