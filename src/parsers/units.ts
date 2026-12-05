/**
 * Physical unit formatters and oscilloscope lookup tables (DSO3D12 / DSO2512G).
 */

export const ADC_VALUE_MAX = 255;
export const ADC_VALUE_MID = 128;
export const PIXELS_PER_DIV = 25;
export const VERTICAL_DIVS = 8;
export const HORIZONTAL_DIVS = 12;
export const SCREEN_HEIGHT_PX = PIXELS_PER_DIV * VERTICAL_DIVS; // 200 px
export const SCREEN_TOP_ADC = 27; // 127 - 100 (screen-coordinate top grid line)
export const SCREEN_CENTER_ADC = 127; // screen-coordinate 0V center
export const SCREEN_BOTTOM_ADC = 227; // 127 + 100 (screen-coordinate bottom grid line)

/** Timebase index -> label (2=5ns .. 30=10s). */
export const TIMEBASE_LABELS: Readonly<Record<number, string>> = {
  0: "1ns",
  1: "2ns",
  2: "5ns",
  3: "10ns",
  4: "20ns",
  5: "50ns",
  6: "100ns",
  7: "200ns",
  8: "500ns",
  9: "1µs",
  10: "2µs",
  11: "5µs",
  12: "10µs",
  13: "20µs",
  14: "50µs",
  15: "100µs",
  16: "200µs",
  17: "500µs",
  18: "1ms",
  19: "2ms",
  20: "5ms",
  21: "10ms",
  22: "20ms",
  23: "50ms",
  24: "100ms",
  25: "200ms",
  26: "500ms",
  27: "1s",
  28: "2s",
  29: "5s",
  30: "10s",
};

/** V/Div index -> base scale in µV (×1 probe). */
export const VDIV_BASE_UV: Readonly<Record<number, number>> = {
  1: 1_000,
  2: 2_000,
  3: 5_000,
  4: 10_000,
  5: 20_000,
  6: 50_000,
  7: 100_000,
  8: 200_000,
  9: 500_000,
  10: 1_000_000,
  11: 2_000_000,
  12: 5_000_000,
  13: 10_000_000,
};

export function timebaseLabel(index: number): string {
  return TIMEBASE_LABELS[index] ?? "?";
}

export function probeLabel(mode: number): string {
  if (mode === 0) return "×1";
  if (mode === 1) return "×10";
  if (mode === 2) return "×100";
  return "?";
}

export function probeMultiplier(mode: number): number {
  return Math.pow(10, mode);
}

export function runStateLabel(state: number): string {
  if (state === 0) return "Stop";
  if (state === 1) return "Run";
  if (state === 2) return "Wait";
  return "?";
}

export function couplingLabel(coupling: number): string {
  if (coupling === 0) return "DC";
  if (coupling === 1) return "AC";
  return "?";
}

export function triggerSourceLabel(src: number): string {
  if (src === 0) return "CH1";
  if (src === 1) return "CH2";
  return "?";
}

export function triggerModeLabel(mode: number): string {
  if (mode === 0) return "Auto";
  if (mode === 1) return "Normal";
  if (mode === 2) return "Single";
  return "?";
}

export function triggerEdgeLabel(edge: number): string {
  if (edge === 0) return "Rise";
  if (edge === 1) return "Fall";
  return "?";
}

export function formatVolts(volts: number): string {
  if (!Number.isFinite(volts)) return "—";
  const absV = Math.abs(volts);
  if (absV === 0) return "0.00V";
  if (absV < 0.99995e-3) return `${(volts * 1e6).toFixed(1)}µV`;
  if (absV < 0.99995) return `${(volts * 1e3).toFixed(1)}mV`;
  if (absV < 10) return `${volts.toFixed(2)}V`;
  if (absV < 100) return `${volts.toFixed(1)}V`;
  return `${volts.toFixed(0)}V`;
}

export function formatMicrovolts(uv: number, probeMode = 0): string {
  if (!Number.isFinite(uv)) return "—";
  return formatVolts((uv / 1_000_000) * probeMultiplier(probeMode));
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "—";
  const absS = Math.abs(seconds);
  if (absS === 0) return "0.00s";
  const fmt = (val: number, unit: string): string => {
    const a = Math.abs(val);
    if (a >= 100) return `${val.toFixed(0)}${unit}`;
    if (a >= 10) return `${val.toFixed(1)}${unit}`;
    return `${val.toFixed(2)}${unit}`;
  };
  if (absS < 999.5e-9) return fmt(seconds * 1e9, "ns");
  if (absS < 999.5e-6) return fmt(seconds * 1e6, "µs");
  if (absS < 0.9995) return fmt(seconds * 1e3, "ms");
  return fmt(seconds, "s");
}

export function formatPicoseconds(ps: number): string {
  if (!Number.isFinite(ps)) return "—";
  return formatTime(ps / 1e12);
}

export function formatFreq(hz: number): string {
  if (!Number.isFinite(hz) || hz < 0) return "—";
  let val = hz;
  let unit = "Hz";
  if (hz >= 999_500) {
    val = hz / 1_000_000;
    unit = "MHz";
  } else if (hz >= 999.5) {
    val = hz / 1_000;
    unit = "kHz";
  }
  if (val >= 100) return `${val.toFixed(0)}${unit}`;
  if (val >= 10) return `${val.toFixed(1)}${unit}`;
  return `${val.toFixed(2)}${unit}`;
}

export function formatSampleRate(hz: number): string {
  if (!Number.isFinite(hz) || hz < 0) return "—";
  let val = hz;
  let unit = "Sa/s";
  if (hz >= 999_500) {
    val = hz / 1_000_000;
    unit = "MSa/s";
  } else if (hz >= 999.5) {
    val = hz / 1_000;
    unit = "kSa/s";
  }
  if (val >= 100) return `${val.toFixed(0)}${unit}`;
  if (val >= 10) return `${val.toFixed(1)}${unit}`;
  return `${val.toFixed(2)}${unit}`;
}

export function formatDuty(pct: number): string {
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return "—";
  return `${pct.toFixed(1)}%`;
}
