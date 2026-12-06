/**
 * Software Relative (Δ / Tare) & Shunt / Load Power Calculator math for the
 * Digital Multimeter (FS9922) workbench.
 */

import type { DmmBaseUnit, DmmReading } from "../parsers/fs9922.ts";
import { formatDmmSiValue } from "../parsers/fs9922.ts";

export type DmmShuntUnit = "mΩ" | "Ω" | "kΩ";

export interface DmmTareState {
  enabled: boolean;
  /** Reference offset stored in SI base units (e.g., 0.15 Ω or 0.0012 V). */
  referenceSi: number;
  /** Physical unit the tare reference was captured/entered for. */
  unit: DmmBaseUnit;
}

export interface DmmShuntConfig {
  enabled: boolean;
  /** Shunt / load resistance stored in Ohms (must be > 0). */
  resistanceOhms: number;
  /** Preferred input display unit in the calculator control. */
  inputUnit: DmmShuntUnit;
}

export interface DmmShuntPreset {
  label: string;
  ohms: number;
  unit: DmmShuntUnit;
  hint: string;
}

export const DEFAULT_DMM_TARE_STATE: DmmTareState = {
  enabled: false,
  referenceSi: 0,
  unit: "",
};

export const DEFAULT_DMM_SHUNT_CONFIG: DmmShuntConfig = {
  enabled: false,
  resistanceOhms: 0.1,
  inputUnit: "mΩ",
};

export const DMM_SHUNT_PRESETS: readonly DmmShuntPreset[] = [
  { label: "10 mΩ", ohms: 0.01, unit: "mΩ", hint: "High-current shunt (10 mΩ)" },
  { label: "100 mΩ", ohms: 0.1, unit: "mΩ", hint: "Bench shunt (0.1 Ω)" },
  { label: "1 Ω", ohms: 1, unit: "Ω", hint: "Low-side shunt (1 Ω)" },
  { label: "8 Ω", ohms: 8, unit: "Ω", hint: "Audio speaker load (8 Ω)" },
  { label: "50 Ω", ohms: 50, unit: "Ω", hint: "RF / bench load (50 Ω)" },
  { label: "100 Ω", ohms: 100, unit: "Ω", hint: "Test load (100 Ω)" },
  { label: "1 kΩ", ohms: 1000, unit: "kΩ", hint: "Low-power load (1 kΩ)" },
];

export const MIN_SHUNT_OHMS = 1e-6;
export const MAX_SHUNT_OHMS = 1e9;

export function shuntUnitMultiplier(unit: DmmShuntUnit): number {
  switch (unit) {
    case "mΩ":
      return 1e-3;
    case "kΩ":
      return 1e3;
    default:
      return 1;
  }
}

export function isValidShuntUnit(value: unknown): value is DmmShuntUnit {
  return value === "mΩ" || value === "Ω" || value === "kΩ";
}

export function normalizeDmmShuntConfig(
  raw?: Partial<DmmShuntConfig> | null,
): DmmShuntConfig {
  const inputUnit: DmmShuntUnit = isValidShuntUnit(raw?.inputUnit)
    ? raw.inputUnit
    : DEFAULT_DMM_SHUNT_CONFIG.inputUnit;
  const r = raw?.resistanceOhms;
  const resistanceOhms =
    typeof r === "number" && Number.isFinite(r) && r >= MIN_SHUNT_OHMS && r <= MAX_SHUNT_OHMS
      ? r
      : DEFAULT_DMM_SHUNT_CONFIG.resistanceOhms;
  return {
    enabled: Boolean(raw?.enabled),
    resistanceOhms,
    inputUnit,
  };
}

/**
 * Pick the most ergonomic input unit for a resistance in Ohms.
 */
export function pickShuntInputUnit(ohms: number): DmmShuntUnit {
  if (!Number.isFinite(ohms) || ohms <= 0) return "Ω";
  if (ohms < 1) return "mΩ";
  if (ohms >= 1000) return "kΩ";
  return "Ω";
}

/**
 * Convert Ohms into a clean input number string in the chosen display unit.
 */
export function ohmsToInputString(ohms: number, unit: DmmShuntUnit): string {
  if (!Number.isFinite(ohms) || ohms <= 0) return "";
  const scaled = ohms / shuntUnitMultiplier(unit);
  // Strip floating-point noise like 0.1 / 0.001 = 100.00000000000001
  return Number(scaled.toPrecision(6)).toString();
}

/**
 * Parse a user-typed resistance value in the given unit to Ohms, or null if invalid.
 */
export function parseShuntInputToOhms(rawText: string, unit: DmmShuntUnit): number | null {
  const cleaned = rawText.trim().replace(",", ".");
  if (cleaned.length === 0) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  const ohms = parsed * shuntUnitMultiplier(unit);
  if (!Number.isFinite(ohms) || ohms < MIN_SHUNT_OHMS || ohms > MAX_SHUNT_OHMS) {
    return null;
  }
  return ohms;
}

/**
 * Determine whether Software Relative (Tare) actively applies to a given unit.
 */
export function isTareAppliedToUnit(tare: DmmTareState, unit: DmmBaseUnit): boolean {
  return (
    tare.enabled &&
    unit !== "" &&
    tare.unit === unit &&
    Number.isFinite(tare.referenceSi)
  );
}

/**
 * Determine whether Tare is enabled but locked to a different physical unit
 * than the meter's current mode.
 */
export function isTareUnitMismatch(tare: DmmTareState, unit: DmmBaseUnit): boolean {
  return tare.enabled && unit !== "" && tare.unit !== "" && tare.unit !== unit;
}

export interface AppliedTareResult {
  /** Whether software tare subtraction was actually applied. */
  applied: boolean;
  /** True when tare is enabled for a different base unit than this reading. */
  unitMismatch: boolean;
  /** Effective SI value (raw - ref when applied, raw otherwise, null on OL). */
  effectiveSi: number | null;
  /** Percentage delta relative to |referenceSi|, or null when ref == 0 or not applied. */
  deltaPct: number | null;
}

export function applyDmmTare(
  reading: Pick<DmmReading, "value" | "baseUnit">,
  tare: DmmTareState,
): AppliedTareResult {
  const applied = isTareAppliedToUnit(tare, reading.baseUnit);
  const unitMismatch = isTareUnitMismatch(tare, reading.baseUnit);
  if (reading.value === null || !Number.isFinite(reading.value)) {
    return { applied, unitMismatch, effectiveSi: null, deltaPct: null };
  }
  if (!applied) {
    return { applied: false, unitMismatch, effectiveSi: reading.value, deltaPct: null };
  }
  const effectiveSi = reading.value - tare.referenceSi;
  // Clamp tiny floating-point subtraction residue (e.g. 1e-17) cleanly to +0
  const eps = Math.max(Math.abs(reading.value), Math.abs(tare.referenceSi)) * 1e-12;
  const cleanEffective = Math.abs(effectiveSi) <= eps ? 0 : effectiveSi;
  const refAbs = Math.abs(tare.referenceSi);
  const deltaPct = refAbs > 1e-12 ? (cleanEffective / refAbs) * 100 : null;
  return {
    applied: true,
    unitMismatch: false,
    effectiveSi: cleanEffective,
    deltaPct,
  };
}

export interface FormattedLcdReadout {
  digits: string;
  unitLabel: string;
}

/**
 * Format an SI value for the large LCD display (digits + unit split cleanly)
 * when displaying a Software Relative (Δ) value.
 */
export function formatDmmLcdValue(
  valueSi: number | null,
  baseUnit: DmmBaseUnit,
): FormattedLcdReadout {
  if (valueSi === null || !Number.isFinite(valueSi)) {
    return { digits: "OL", unitLabel: baseUnit };
  }
  if (
    baseUnit === "°C" ||
    baseUnit === "°F" ||
    baseUnit === "%" ||
    baseUnit === "hFE" ||
    baseUnit === ""
  ) {
    return {
      digits: valueSi.toFixed(2),
      unitLabel: baseUnit,
    };
  }
  const abs = Math.abs(valueSi);
  if (abs === 0) {
    return { digits: "0.000", unitLabel: baseUnit };
  }
  if (abs >= 1e6) {
    return { digits: (valueSi / 1e6).toFixed(3), unitLabel: `M${baseUnit}` };
  }
  if (abs >= 1e3) {
    return { digits: (valueSi / 1e3).toFixed(3), unitLabel: `k${baseUnit}` };
  }
  if (abs >= 1) {
    return { digits: valueSi.toFixed(3), unitLabel: baseUnit };
  }
  if (abs >= 1e-3) {
    return { digits: (valueSi * 1e3).toFixed(2), unitLabel: `m${baseUnit}` };
  }
  if (abs >= 1e-6) {
    return { digits: (valueSi * 1e6).toFixed(2), unitLabel: `µ${baseUnit}` };
  }
  return { digits: (valueSi * 1e9).toFixed(2), unitLabel: `n${baseUnit}` };
}

export type DmmShuntInputMode = "voltage" | "current" | "unsupported";

export interface DmmShuntDerived {
  /** Whether the current reading's unit supports shunt/load calculation (V or A). */
  mode: DmmShuntInputMode;
  /** Resistance R in Ohms used for computation. */
  resistanceOhms: number;
  /** Derived current I = V / R (in V mode) or measured I (in A mode), in Amps. */
  currentA: number | null;
  /** Derived voltage V = I * R (in A mode) or measured V (in V mode), in Volts. */
  voltageV: number | null;
  /** Derived power P = V² / R (in V mode) or P = I² * R (in A mode), in Watts. */
  powerW: number | null;
  /** Power level in dBm = 10 * log10(P / 1 mW) when P > 0, else null. */
  powerDbm: number | null;
}

/**
 * Compute live Shunt / Load derived values from an effective (post-tare) SI value.
 * - Voltage mode (V): I = V / R, P = V² / R
 * - Current mode (A): V = I · R, P = I² · R
 */
export function computeDmmShuntDerived(
  effectiveSi: number | null,
  baseUnit: DmmBaseUnit,
  resistanceOhms: number,
): DmmShuntDerived {
  const validR =
    Number.isFinite(resistanceOhms) &&
    resistanceOhms >= MIN_SHUNT_OHMS &&
    resistanceOhms <= MAX_SHUNT_OHMS;

  if (baseUnit !== "V" && baseUnit !== "A") {
    return {
      mode: "unsupported",
      resistanceOhms,
      currentA: null,
      voltageV: null,
      powerW: null,
      powerDbm: null,
    };
  }

  const mode: DmmShuntInputMode = baseUnit === "V" ? "voltage" : "current";
  if (!validR || effectiveSi === null || !Number.isFinite(effectiveSi)) {
    return {
      mode,
      resistanceOhms,
      currentA: null,
      voltageV: null,
      powerW: null,
      powerDbm: null,
    };
  }

  let currentA: number;
  let voltageV: number;
  let powerW: number;

  if (mode === "voltage") {
    voltageV = effectiveSi;
    currentA = effectiveSi / resistanceOhms;
    powerW = (effectiveSi * effectiveSi) / resistanceOhms;
  } else {
    currentA = effectiveSi;
    voltageV = effectiveSi * resistanceOhms;
    powerW = effectiveSi * effectiveSi * resistanceOhms;
  }

  const powerDbm = powerW > 1e-18 ? 10 * Math.log10(powerW / 1e-3) : null;

  return {
    mode,
    resistanceOhms,
    currentA,
    voltageV,
    powerW,
    powerDbm,
  };
}

export type DmmPlotMetric = "primary" | "current" | "voltage" | "power";

export interface DmmSeriesStats {
  count: number;
  validCount: number;
  min: number;
  max: number;
  avg: number;
}

export function computeNumericStats(values: readonly (number | null)[]): DmmSeriesStats | null {
  if (values.length === 0) return null;
  let validCount = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  for (const v of values) {
    if (v !== null && Number.isFinite(v)) {
      validCount++;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
  }
  return {
    count: values.length,
    validCount,
    min: validCount > 0 ? min : Number.NaN,
    max: validCount > 0 ? max : Number.NaN,
    avg: validCount > 0 ? sum / validCount : Number.NaN,
  };
}

/**
 * Format an engineering power value in Watts (nW / µW / mW / W / kW / MW).
 */
export function formatDmmPower(watts: number | null): string {
  if (watts === null || !Number.isFinite(watts)) return "—";
  const abs = Math.abs(watts);
  if (abs === 0) return "0.000 W";
  if (abs >= 1e6) return `${(watts / 1e6).toFixed(3)} MW`;
  if (abs >= 1e3) return `${(watts / 1e3).toFixed(3)} kW`;
  if (abs >= 1) return `${watts.toFixed(3)} W`;
  if (abs >= 1e-3) return `${(watts * 1e3).toFixed(2)} mW`;
  if (abs >= 1e-6) return `${(watts * 1e6).toFixed(2)} µW`;
  return `${(watts * 1e9).toFixed(2)} nW`;
}

export function formatDmmDbm(dbm: number | null): string {
  if (dbm === null || !Number.isFinite(dbm)) return "—";
  return `${dbm >= 0 ? "+" : ""}${dbm.toFixed(2)} dBm`;
}

export function formatDmmResistance(ohms: number): string {
  if (!Number.isFinite(ohms) || ohms <= 0) return "—";
  if (ohms >= 1e6) return `${Number((ohms / 1e6).toPrecision(4))} MΩ`;
  if (ohms >= 1e3) return `${Number((ohms / 1e3).toPrecision(4))} kΩ`;
  if (ohms >= 1) return `${Number(ohms.toPrecision(4))} Ω`;
  return `${Number((ohms * 1e3).toPrecision(4))} mΩ`;
}

/**
 * Format a value for any DMM chart/stat metric (including derived "W").
 */
export function formatDmmMetricValue(value: number, unit: DmmBaseUnit | "W"): string {
  if (unit === "W") return formatDmmPower(value);
  return formatDmmSiValue(value, unit);
}
