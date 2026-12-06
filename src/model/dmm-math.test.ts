import { describe, expect, it } from "vitest";
import {
  DEFAULT_DMM_SHUNT_CONFIG,
  applyDmmTare,
  computeDmmShuntDerived,
  computeNumericStats,
  formatDmmDbm,
  formatDmmLcdValue,
  formatDmmPower,
  formatDmmResistance,
  isTareAppliedToUnit,
  isTareUnitMismatch,
  normalizeDmmShuntConfig,
  ohmsToInputString,
  parseShuntInputToOhms,
  pickShuntInputUnit,
} from "./dmm-math.ts";

describe("DMM Software Relative (Δ / Tare)", () => {
  it("subtracts reference offset cleanly when units match and computes %Δ", () => {
    const tare = { enabled: true, referenceSi: 0.15, unit: "Ω" as const };
    expect(isTareAppliedToUnit(tare, "Ω")).toBe(true);
    expect(isTareUnitMismatch(tare, "Ω")).toBe(false);

    // Zeroing 0.15 Ω lead resistance from a 1.15 Ω reading -> 1.00 Ω
    const res = applyDmmTare({ value: 1.15, baseUnit: "Ω" }, tare);
    expect(res.applied).toBe(true);
    expect(res.unitMismatch).toBe(false);
    expect(res.effectiveSi).toBeCloseTo(1.0, 9);
    expect(res.deltaPct).toBeCloseTo((1.0 / 0.15) * 100, 4);

    // Exact match clamps floating-point residue cleanly to 0
    const zeroed = applyDmmTare({ value: 0.15, baseUnit: "Ω" }, tare);
    expect(zeroed.effectiveSi).toBe(0);
    expect(zeroed.deltaPct).toBe(0);
  });

  it("refuses to subtract across mismatched physical units", () => {
    const tare = { enabled: true, referenceSi: 0.18, unit: "Ω" as const };
    expect(isTareAppliedToUnit(tare, "V")).toBe(false);
    expect(isTareUnitMismatch(tare, "V")).toBe(true);

    const res = applyDmmTare({ value: 5.0, baseUnit: "V" }, tare);
    expect(res.applied).toBe(false);
    expect(res.unitMismatch).toBe(true);
    expect(res.effectiveSi).toBe(5.0);
    expect(res.deltaPct).toBeNull();
  });

  it("handles OL (null) readings and zero reference gracefully", () => {
    const tare = { enabled: true, referenceSi: 0, unit: "V" as const };
    const ol = applyDmmTare({ value: null, baseUnit: "V" }, tare);
    expect(ol.applied).toBe(true);
    expect(ol.effectiveSi).toBeNull();
    expect(ol.deltaPct).toBeNull();

    const zeroRef = applyDmmTare({ value: 3.3, baseUnit: "V" }, tare);
    expect(zeroRef.applied).toBe(true);
    expect(zeroRef.effectiveSi).toBeCloseTo(3.3, 9);
    expect(zeroRef.deltaPct).toBeNull();
  });

  it("formats LCD Δ values with SI prefixes", () => {
    expect(formatDmmLcdValue(0, "Ω")).toEqual({ digits: "0.000", unitLabel: "Ω" });
    expect(formatDmmLcdValue(-0.0125, "V")).toEqual({ digits: "-12.50", unitLabel: "mV" });
    expect(formatDmmLcdValue(1.2345, "Ω")).toEqual({ digits: "1.234", unitLabel: "Ω" });
    expect(formatDmmLcdValue(4700, "Ω")).toEqual({ digits: "4.700", unitLabel: "kΩ" });
    expect(formatDmmLcdValue(null, "V")).toEqual({ digits: "OL", unitLabel: "V" });
  });
});

describe("DMM Shunt / Load Power Calculator", () => {
  it("computes I = V/R, P = V²/R, and dBm in Voltage mode", () => {
    // 50 mV across a 100 mΩ (0.1 Ω) shunt -> 500 mA, 25 mW
    const d = computeDmmShuntDerived(0.05, "V", 0.1);
    expect(d.mode).toBe("voltage");
    expect(d.currentA).toBeCloseTo(0.5, 9);
    expect(d.voltageV).toBeCloseTo(0.05, 9);
    expect(d.powerW).toBeCloseTo(0.025, 9);
    expect(d.powerDbm).toBeCloseTo(10 * Math.log10(25), 4); // ~+13.98 dBm

    // 1 V across a 50 Ω RF load -> 20 mA, 20 mW (+13.01 dBm)
    const rf = computeDmmShuntDerived(1.0, "V", 50);
    expect(rf.currentA).toBeCloseTo(0.02, 9);
    expect(rf.powerW).toBeCloseTo(0.02, 9);
    expect(rf.powerDbm).toBeCloseTo(13.0103, 3);
  });

  it("computes V = I·R and P = I²·R in Current mode", () => {
    // 250 mA through an 8 Ω speaker load -> 2.0 V, 0.5 W
    const d = computeDmmShuntDerived(0.25, "A", 8);
    expect(d.mode).toBe("current");
    expect(d.currentA).toBeCloseTo(0.25, 9);
    expect(d.voltageV).toBeCloseTo(2.0, 9);
    expect(d.powerW).toBeCloseTo(0.5, 9);
    expect(d.powerDbm).toBeCloseTo(26.9897, 3);
  });

  it("preserves negative current direction while keeping power non-negative", () => {
    const d = computeDmmShuntDerived(-0.1, "V", 0.1);
    expect(d.currentA).toBeCloseTo(-1.0, 9);
    expect(d.powerW).toBeCloseTo(0.1, 9);
  });

  it("marks non-V/A modes as unsupported and rejects invalid resistance", () => {
    expect(computeDmmShuntDerived(100, "Ω", 10).mode).toBe("unsupported");
    expect(computeDmmShuntDerived(100, "Ω", 10).powerW).toBeNull();

    const badR = computeDmmShuntDerived(5, "V", 0);
    expect(badR.mode).toBe("voltage");
    expect(badR.currentA).toBeNull();
    expect(badR.powerW).toBeNull();
  });

  it("parses, formats, and normalizes shunt config safely", () => {
    expect(parseShuntInputToOhms("100", "mΩ")).toBeCloseTo(0.1, 9);
    expect(parseShuntInputToOhms("4.7", "kΩ")).toBeCloseTo(4700, 6);
    expect(parseShuntInputToOhms("0,25", "Ω")).toBeCloseTo(0.25, 9);
    expect(parseShuntInputToOhms("-5", "Ω")).toBeNull();
    expect(parseShuntInputToOhms("abc", "Ω")).toBeNull();

    expect(ohmsToInputString(0.1, "mΩ")).toBe("100");
    expect(ohmsToInputString(4700, "kΩ")).toBe("4.7");
    expect(pickShuntInputUnit(0.05)).toBe("mΩ");
    expect(pickShuntInputUnit(50)).toBe("Ω");
    expect(pickShuntInputUnit(2200)).toBe("kΩ");

    expect(formatDmmPower(0.025)).toBe("25.00 mW");
    expect(formatDmmPower(2.5)).toBe("2.500 W");
    expect(formatDmmPower(0)).toBe("0.000 W");
    expect(formatDmmDbm(13.01)).toBe("+13.01 dBm");
    expect(formatDmmDbm(-3.5)).toBe("-3.50 dBm");
    expect(formatDmmResistance(0.01)).toBe("10 mΩ");
    expect(formatDmmResistance(50)).toBe("50 Ω");
    expect(formatDmmResistance(1000)).toBe("1 kΩ");

    expect(normalizeDmmShuntConfig(undefined)).toEqual(DEFAULT_DMM_SHUNT_CONFIG);
    expect(
      normalizeDmmShuntConfig({ enabled: true, resistanceOhms: -10, inputUnit: "Ω" }),
    ).toEqual({
      enabled: true,
      resistanceOhms: DEFAULT_DMM_SHUNT_CONFIG.resistanceOhms,
      inputUnit: "Ω",
    });

    const stats = computeNumericStats([null, 0.1, 0.3, 0.2]);
    expect(stats?.validCount).toBe(3);
    expect(stats?.min).toBeCloseTo(0.1, 9);
    expect(stats?.max).toBeCloseTo(0.3, 9);
    expect(stats?.avg).toBeCloseTo(0.2, 9);
  });
});
