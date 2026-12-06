/**
 * Clean-room Fortune Semiconductor FS9922-DMM4 14-byte serial protocol parser.
 *
 * Used by ZeeTweak 5.x on the Zeeweii DSO3D12 when switched to fullscreen DMM
 * mode (auto-switches UART to 2400 baud 8N1 and streams 14-byte FS9922 frames).
 *
 * Frame layout (14 bytes, public FS9922-DMM4 hardware datasheet):
 *   [0]     Sign: '+' (0x2B) or '-' (0x2D)
 *   [1..4]  4 ASCII digits ('0'..'9') or overload/blank codes ('?', ':', ' ', 'L', 'O')
 *   [5]     Space (0x20)
 *   [6]     Decimal point: '0'(0x30)=XXXX, '1'(0x31)=X.XXX, '2'(0x32)=XX.XX, '4'(0x34)=XXX.X
 *   [7]     SB1: bit5=AUTO, bit4=DC, bit3=AC, bit2=REL, bit1=HOLD, bit0=BPN (bits 7..6 = 0)
 *   [8]     SB2: bit7=Z1, bit6=Z2, bit5=MAX, bit4=MIN, bit3=APO, bit2=BAT, bit1=n, bit0=Z3
 *   [9]     SB3: bit7=µ, bit6=m, bit5=k, bit4=M, bit3=Beep, bit2=Diode, bit1=%, bit0=Z4
 *   [10]    SB4: bit7=V, bit6=A, bit5=Ω, bit4=hFE, bit3=Hz, bit2=F, bit1=°C, bit0=°F
 *   [11]    BAR: bit7=sign (1=neg), bits 6..0=segment count (0..60)
 *   [12]    CR (0x0D)
 *   [13]    LF (0x0A)
 */

import { concatBytes, toHex } from "../protocol/bytes.ts";

export const FS9922_BAUD_RATE = 2400;
export const FS9922_PACKET_LEN = 14;

export type DmmPrefix = "" | "n" | "µ" | "m" | "k" | "M";
export type DmmBaseUnit = "" | "V" | "A" | "Ω" | "Hz" | "F" | "°C" | "°F" | "hFE" | "%";

export interface DmmFlags {
  auto: boolean;
  dc: boolean;
  ac: boolean;
  rel: boolean;
  hold: boolean;
  max: boolean;
  min: boolean;
  apo: boolean;
  lowBattery: boolean;
  beep: boolean;
  diode: boolean;
  barNegative: boolean;
}

export interface DmmReading {
  timestampMs: number;
  /** Value scaled to SI base unit (e.g., 12.34 mV -> 0.01234 V), or null on OL. */
  value: number | null;
  /** Value in displayed unit (e.g., 12.34 for 12.34 mV), or null on OL. */
  displayValue: number | null;
  /** Formatted meter readout digits (e.g. "-0.012", "12.34", "OL"). */
  displayDigits: string;
  sign: "+" | "-";
  overload: boolean;
  prefix: DmmPrefix;
  prefixScale: number;
  baseUnit: DmmBaseUnit;
  unitLabel: string;
  modeLabel: string;
  decimals: number;
  barCount: number;
  barNegative: boolean;
  flags: DmmFlags;
  rawHex: string;
}

export interface DmmStats {
  count: number;
  validCount: number;
  minSi: number;
  maxSi: number;
  avgSi: number;
  baseUnit: DmmBaseUnit;
}

function isValidDigitByte(b: number): boolean {
  return (
    (b >= 0x30 && b <= 0x39) || // '0'..'9'
    b === 0x3a || // ':' (7-seg 'L' in FS9922 OL "?0:?")
    b === 0x3f || // '?' (blank digit in FS9922)
    b === 0x20 || // ' '
    b === 0x4c || // 'L'
    b === 0x4f // 'O'
  );
}

function pointByteToDecimals(b: number): number | null {
  switch (b) {
    case 0x30:
      return 0; // XXXX
    case 0x31:
      return 3; // X.XXX
    case 0x32:
      return 2; // XX.XX
    case 0x33:
    case 0x34:
      return 1; // XXX.X (datasheet uses 0x34; accept 0x33 defensively)
    default:
      return null;
  }
}

export function isValidFs9922Packet(buf: Uint8Array, offset = 0): boolean {
  if (offset < 0 || offset + FS9922_PACKET_LEN > buf.length) {
    return false;
  }
  const sign = buf[offset] ?? 0;
  if (sign !== 0x2b && sign !== 0x2d) {
    return false;
  }
  for (let i = 1; i <= 4; i++) {
    if (!isValidDigitByte(buf[offset + i] ?? 0)) {
      return false;
    }
  }
  if ((buf[offset + 5] ?? 0) !== 0x20) {
    return false;
  }
  if (pointByteToDecimals(buf[offset + 6] ?? 0) === null) {
    return false;
  }
  if (((buf[offset + 7] ?? 0) & 0xc0) !== 0) {
    return false;
  }
  if ((buf[offset + 12] ?? 0) !== 0x0d || (buf[offset + 13] ?? 0) !== 0x0a) {
    return false;
  }
  return true;
}

function resolvePrefix(sb2: number, sb3: number): { prefix: DmmPrefix; scale: number } {
  if ((sb2 & 0x02) !== 0) return { prefix: "n", scale: 1e-9 };
  if ((sb3 & 0x80) !== 0) return { prefix: "µ", scale: 1e-6 };
  if ((sb3 & 0x40) !== 0) return { prefix: "m", scale: 1e-3 };
  if ((sb3 & 0x20) !== 0) return { prefix: "k", scale: 1e3 };
  if ((sb3 & 0x10) !== 0) return { prefix: "M", scale: 1e6 };
  return { prefix: "", scale: 1 };
}

function resolveBaseUnit(sb3: number, sb4: number): DmmBaseUnit {
  if ((sb4 & 0x80) !== 0) return "V";
  if ((sb4 & 0x40) !== 0) return "A";
  if ((sb4 & 0x20) !== 0) return "Ω";
  if ((sb4 & 0x10) !== 0) return "hFE";
  if ((sb4 & 0x08) !== 0) return "Hz";
  if ((sb4 & 0x04) !== 0) return "F";
  if ((sb4 & 0x02) !== 0) return "°C";
  if ((sb4 & 0x01) !== 0) return "°F";
  if ((sb3 & 0x02) !== 0) return "%";
  return "";
}

function resolveModeLabel(baseUnit: DmmBaseUnit, flags: DmmFlags): string {
  if (flags.diode) return "Diode";
  if (flags.beep) return "Continuity";
  const acdc = flags.ac && flags.dc ? "AC+DC " : flags.ac ? "AC " : flags.dc ? "DC " : "";
  switch (baseUnit) {
    case "V":
      return `${acdc}Voltage`;
    case "A":
      return `${acdc}Current`;
    case "Ω":
      return "Resistance";
    case "F":
      return "Capacitance";
    case "Hz":
      return "Frequency";
    case "%":
      return "Duty Cycle";
    case "°C":
    case "°F":
      return "Temperature";
    case "hFE":
      return "Transistor hFE";
    default:
      return "Multimeter";
  }
}

export function parseFs9922Packet(
  buf: Uint8Array,
  timestampMs = Date.now(),
  offset = 0,
): DmmReading | null {
  if (!isValidFs9922Packet(buf, offset)) {
    return null;
  }

  const pkt = buf.subarray(offset, offset + FS9922_PACKET_LEN);
  const sign: "+" | "-" = pkt[0] === 0x2d ? "-" : "+";
  const decimals = pointByteToDecimals(pkt[6] ?? 0x30) ?? 0;

  const sb1 = pkt[7] ?? 0;
  const sb2 = pkt[8] ?? 0;
  const sb3 = pkt[9] ?? 0;
  const sb4 = pkt[10] ?? 0;
  const barByte = pkt[11] ?? 0;

  const barNegative = (barByte & 0x80) !== 0;
  const barCount = Math.min(60, barByte & 0x7f);

  const flags: DmmFlags = {
    auto: (sb1 & 0x20) !== 0,
    dc: (sb1 & 0x10) !== 0,
    ac: (sb1 & 0x08) !== 0,
    rel: (sb1 & 0x04) !== 0,
    hold: (sb1 & 0x02) !== 0,
    max: (sb2 & 0x20) !== 0,
    min: (sb2 & 0x10) !== 0,
    apo: (sb2 & 0x08) !== 0,
    lowBattery: (sb2 & 0x04) !== 0,
    beep: (sb3 & 0x08) !== 0,
    diode: (sb3 & 0x04) !== 0,
    barNegative,
  };

  const { prefix, scale: prefixScale } = resolvePrefix(sb2, sb3);
  const baseUnit = resolveBaseUnit(sb3, sb4);
  const unitLabel = `${prefix}${baseUnit}`;
  const modeLabel = resolveModeLabel(baseUnit, flags);

  // Decode 4 digit bytes
  let digitStr = "";
  let overload = false;
  for (let i = 1; i <= 4; i++) {
    const b = pkt[i] ?? 0;
    if (b >= 0x30 && b <= 0x39) {
      digitStr += String.fromCharCode(b);
    } else if (b === 0x3a || b === 0x4c || b === 0x4f) {
      overload = true;
    } else if (b === 0x3f || b === 0x20) {
      // Blank position: valid leading blank or part of "?0:?" OL pattern
      digitStr += " ";
    }
  }

  const trimmedDigits = digitStr.trim();
  if (overload || trimmedDigits.length === 0 || !/^\d+$/.test(trimmedDigits)) {
    return {
      timestampMs,
      value: null,
      displayValue: null,
      displayDigits: "OL",
      sign,
      overload: true,
      prefix,
      prefixScale,
      baseUnit,
      unitLabel,
      modeLabel,
      decimals,
      barCount,
      barNegative,
      flags,
      rawHex: toHex(pkt, FS9922_PACKET_LEN),
    };
  }

  const rawInt = Number.parseInt(trimmedDigits, 10);
  const divisor = Math.pow(10, decimals);
  const signedMag = (sign === "-" ? -1 : 1) * (rawInt / divisor);
  const siValue = signedMag * prefixScale;

  // Format preserving exact LCD decimal places without spurious leading zeros
  const padded = trimmedDigits.padStart(decimals + 1, "0");
  const formattedAbs =
    decimals > 0
      ? `${padded.slice(0, padded.length - decimals).replace(/^0+(?=\d)/, "")}.${padded.slice(padded.length - decimals)}`
      : padded.replace(/^0+(?=\d)/, "");
  const displayDigits = sign === "-" ? `-${formattedAbs}` : formattedAbs;

  return {
    timestampMs,
    value: siValue,
    displayValue: signedMag,
    displayDigits,
    sign,
    overload: false,
    prefix,
    prefixScale,
    baseUnit,
    unitLabel,
    modeLabel,
    decimals,
    barCount,
    barNegative,
    flags,
    rawHex: toHex(pkt, FS9922_PACKET_LEN),
  };
}

/**
 * Streaming FS9922-DMM4 decoder that resynchronizes on arbitrary USB chunks.
 */
export class Fs9922StreamParser {
  private buf: Uint8Array = new Uint8Array(0);
  private readonly maxBufferBytes: number;

  constructor(maxBufferBytes = 256) {
    this.maxBufferBytes = maxBufferBytes;
  }

  reset(): void {
    this.buf = new Uint8Array(0);
  }

  feed(chunk: Uint8Array, timestampMs = Date.now()): DmmReading[] {
    if (chunk.length === 0) return [];
    this.buf = this.buf.length === 0 ? chunk.slice() : concatBytes([this.buf, chunk]);

    const readings: DmmReading[] = [];
    let scanFrom = 0;

    while (this.buf.length - scanFrom >= FS9922_PACKET_LEN) {
      let lfIdx = -1;
      for (let i = scanFrom + FS9922_PACKET_LEN - 1; i < this.buf.length; i++) {
        if (this.buf[i] === 0x0a && this.buf[i - 1] === 0x0d) {
          lfIdx = i;
          break;
        }
      }
      if (lfIdx < 0) {
        break;
      }

      const start = lfIdx - (FS9922_PACKET_LEN - 1);
      const reading = parseFs9922Packet(this.buf, timestampMs, start);
      if (reading) {
        readings.push(reading);
        scanFrom = lfIdx + 1;
      } else {
        // Advance past this CR/LF so we don't spin on non-FS9922 lines
        scanFrom = lfIdx + 1;
      }
    }

    if (scanFrom > 0) {
      this.buf = this.buf.slice(scanFrom);
    }
    if (this.buf.length > this.maxBufferBytes) {
      this.buf = this.buf.slice(this.buf.length - (FS9922_PACKET_LEN - 1));
    }

    return readings;
  }
}

/**
 * Heuristic detector for 2400-baud FS9922 traffic received while CH340 is still
 * tuned to a high oscilloscope baud rate (115200..2000000). At high baud, every
 * low bit at 2400 baud produces long runs of framing-error 0x00 bytes.
 */
export function looksLikeLowBaudDmmBurst(buf: Uint8Array): boolean {
  if (buf.length < 16) return false;
  // Never confuse stock ASCII debug dumps with binary framing-error bursts
  if (
    buf.length >= 12 &&
    buf[0] === 0x2d &&
    buf[1] === 0x2d &&
    buf[2] === 0x2d &&
    buf[3] === 0x2d
  ) {
    return false;
  }
  let zeroCount = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x00) zeroCount++;
  }
  return zeroCount / buf.length >= 0.5;
}

/**
 * Compute session Min/Max/Avg over the trailing contiguous run matching the
 * latest reading's base unit (so switching modes e.g. V -> Ω resets stats cleanly).
 */
export function computeDmmStats(history: readonly DmmReading[]): DmmStats | null {
  if (history.length === 0) return null;
  const latest = history[history.length - 1];
  if (!latest) return null;
  const targetUnit = latest.baseUnit;

  let count = 0;
  let validCount = 0;
  let minSi = Number.POSITIVE_INFINITY;
  let maxSi = Number.NEGATIVE_INFINITY;
  let sumSi = 0;

  for (let i = history.length - 1; i >= 0; i--) {
    const r = history[i];
    if (!r || r.baseUnit !== targetUnit) break;
    count++;
    if (r.value !== null && Number.isFinite(r.value)) {
      validCount++;
      if (r.value < minSi) minSi = r.value;
      if (r.value > maxSi) maxSi = r.value;
      sumSi += r.value;
    }
  }

  return {
    count,
    validCount,
    minSi: validCount > 0 ? minSi : Number.NaN,
    maxSi: validCount > 0 ? maxSi : Number.NaN,
    avgSi: validCount > 0 ? sumSi / validCount : Number.NaN,
    baseUnit: targetUnit,
  };
}

/**
 * Format an SI base value with engineering prefix for a given DMM base unit.
 */
export function formatDmmSiValue(valueSi: number, baseUnit: DmmBaseUnit): string {
  if (!Number.isFinite(valueSi)) return "—";
  if (baseUnit === "°C" || baseUnit === "°F" || baseUnit === "%" || baseUnit === "hFE" || baseUnit === "") {
    return `${valueSi.toFixed(2)}${baseUnit ? ` ${baseUnit}` : ""}`;
  }
  const abs = Math.abs(valueSi);
  if (abs === 0) return `0.000 ${baseUnit}`;
  if (abs >= 1e6) return `${(valueSi / 1e6).toFixed(3)} M${baseUnit}`;
  if (abs >= 1e3) return `${(valueSi / 1e3).toFixed(3)} k${baseUnit}`;
  if (abs >= 1) return `${valueSi.toFixed(3)} ${baseUnit}`;
  if (abs >= 1e-3) return `${(valueSi * 1e3).toFixed(2)} m${baseUnit}`;
  if (abs >= 1e-6) return `${(valueSi * 1e6).toFixed(2)} µ${baseUnit}`;
  return `${(valueSi * 1e9).toFixed(2)} n${baseUnit}`;
}

export interface DmmCsvOptions {
  /** Software Relative (Δ / Tare) offset applied to rows matching `unit`. */
  tare?: {
    enabled: boolean;
    referenceSi: number;
    unit: DmmBaseUnit;
  };
  /** Shunt / Load resistance calculator applied to V and A rows. */
  shunt?: {
    enabled: boolean;
    resistanceOhms: number;
  };
}

export function exportDmmCsv(
  history: readonly DmmReading[],
  options?: DmmCsvOptions,
): string {
  if (history.length === 0) return "";
  const t0 = history[0]?.timestampMs ?? 0;

  const useTare = Boolean(
    options?.tare?.enabled &&
      options.tare.unit !== "" &&
      Number.isFinite(options.tare.referenceSi),
  );
  const useShunt = Boolean(
    options?.shunt?.enabled &&
      Number.isFinite(options.shunt.resistanceOhms) &&
      options.shunt.resistanceOhms > 0,
  );

  const headerCols = [
    "timestamp_iso",
    "elapsed_s",
    "display",
    "unit",
    "value_si",
    "base_unit",
    "mode",
    "flags",
  ];
  if (useTare) {
    headerCols.push("rel_value_si", "tare_ref_si");
  }
  if (useShunt) {
    headerCols.push("shunt_r_ohm", "calc_current_a", "calc_voltage_v", "calc_power_w");
  }

  const lines = [headerCols.join(",")];
  const tareRef = options?.tare?.referenceSi ?? 0;
  const tareUnit = options?.tare?.unit ?? "";
  const shuntR = options?.shunt?.resistanceOhms ?? 0;

  for (const r of history) {
    const iso = new Date(r.timestampMs).toISOString();
    const elapsed = ((r.timestampMs - t0) / 1000).toFixed(3);
    const siStr = r.value !== null ? r.value.toExponential(6) : "OL";
    const activeFlags: string[] = [];
    if (r.flags.auto) activeFlags.push("AUTO");
    if (r.flags.dc) activeFlags.push("DC");
    if (r.flags.ac) activeFlags.push("AC");
    if (r.flags.hold) activeFlags.push("HOLD");
    if (r.flags.rel) activeFlags.push("REL");
    if (r.flags.max) activeFlags.push("MAX");
    if (r.flags.min) activeFlags.push("MIN");
    if (r.flags.beep) activeFlags.push("BEEP");
    if (r.flags.diode) activeFlags.push("DIODE");
    if (r.flags.lowBattery) activeFlags.push("LOW_BAT");

    const rowCols = [
      iso,
      elapsed,
      r.displayDigits,
      r.unitLabel,
      siStr,
      r.baseUnit,
      r.modeLabel,
      activeFlags.join("|"),
    ];

    let effectiveSi: number | null = r.value;
    if (useTare) {
      if (r.baseUnit === tareUnit) {
        if (r.value !== null && Number.isFinite(r.value)) {
          const diff = r.value - tareRef;
          const eps = Math.max(Math.abs(r.value), Math.abs(tareRef)) * 1e-12;
          effectiveSi = Math.abs(diff) <= eps ? 0 : diff;
          rowCols.push(effectiveSi.toExponential(6), tareRef.toExponential(6));
        } else {
          effectiveSi = null;
          rowCols.push("OL", tareRef.toExponential(6));
        }
      } else {
        rowCols.push("", "");
      }
    }

    if (useShunt) {
      if (effectiveSi !== null && Number.isFinite(effectiveSi) && r.baseUnit === "V") {
        const currentA = effectiveSi / shuntR;
        const powerW = (effectiveSi * effectiveSi) / shuntR;
        rowCols.push(
          shuntR.toExponential(6),
          currentA.toExponential(6),
          effectiveSi.toExponential(6),
          powerW.toExponential(6),
        );
      } else if (effectiveSi !== null && Number.isFinite(effectiveSi) && r.baseUnit === "A") {
        const voltageV = effectiveSi * shuntR;
        const powerW = effectiveSi * effectiveSi * shuntR;
        rowCols.push(
          shuntR.toExponential(6),
          effectiveSi.toExponential(6),
          voltageV.toExponential(6),
          powerW.toExponential(6),
        );
      } else {
        rowCols.push(shuntR.toExponential(6), "", "", "");
      }
    }

    lines.push(rowCols.join(","));
  }
  return lines.join("\n") + "\n";
}
