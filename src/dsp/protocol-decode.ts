/**
 * Software protocol decoders for zeebench.
 *
 * Works on both full-resolution 60k FPGA / ASCII raw captures AND 300-column
 * 2048-byte Gallery envelope captures by thresholding calibrated physical
 * voltages with Schmitt hysteresis into clean digital transitions.
 */

import {
  sampleCodeToVolts,
  type CaptureItem,
  type ResolvedScale,
  type WaveformChannel,
} from "../model/capture.ts";
import { HORIZONTAL_DIVS, SCREEN_CENTER_ADC, formatDuty, formatFreq } from "../parsers/units.ts";
import { decodeAddressableLeds, decodeModbusRtu, decodeOneWire } from "./serial-bus-decode.ts";

export const PROTOCOL_LABELS = {
  uart: "UART", i2c: "I²C", spi: "SPI", pwm: "PWM",
  onewire: "1-Wire", ws2812: "WS2812 / SK6812", modbus: "Modbus RTU",
} as const;
export type ProtocolKind = keyof typeof PROTOCOL_LABELS;
export const LED_COLOR_ORDERS = ["GRB", "RGB", "BRG", "GRBW", "RGBW"] as const;
export type LedColorOrder = typeof LED_COLOR_ORDERS[number];
export const MODBUS_FRAMINGS = ["8E1", "8O1", "8N2", "8N1"] as const;
export const MODBUS_BAUD_PRESETS: readonly number[] = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
export type ModbusFraming = typeof MODBUS_FRAMINGS[number];
export type DecodeChannel = "ch1" | "ch2";
export type UartParity = "none" | "even" | "odd";
export type SpiMode = 0 | 1 | 2 | 3;
export type SpiBitOrder = "msb" | "lsb";

export interface ProtocolDecodeConfig {
  enabled: boolean;
  protocol: ProtocolKind;
  /** Source channel, clock channel, or minuend for differential Modbus. */
  channel: DecodeChannel;
  autoThreshold: boolean;
  thresholdCh1V: number;
  thresholdCh2V: number;
  // UART options
  uartAutoBaud: boolean;
  uartBaud: number;
  uartDataBits: 7 | 8;
  uartParity: UartParity;
  uartStopBits: 1 | 2;
  uartIdleHigh: boolean;
  // SPI options
  spiMode: SpiMode;
  spiBitOrder: SpiBitOrder;
  oneWireDs18b20: boolean;
  ledColorOrder: LedColorOrder;
  modbusDifferential: boolean;
  modbusThresholdV: number;
  modbusAutoBaud: boolean;
  modbusBaud: number;
  modbusFraming: ModbusFraming;
  modbusIdleHigh: boolean;
}

export const DEFAULT_PROTOCOL_CONFIG: ProtocolDecodeConfig = {
  enabled: false,
  protocol: "uart",
  channel: "ch1",
  autoThreshold: true,
  thresholdCh1V: 1.65,
  thresholdCh2V: 1.65,
  uartAutoBaud: true,
  uartBaud: 115200,
  uartDataBits: 8,
  uartParity: "none",
  uartStopBits: 1,
  uartIdleHigh: true,
  spiMode: 0,
  spiBitOrder: "msb",
  oneWireDs18b20: false,
  ledColorOrder: "GRB",
  modbusDifferential: false,
  modbusThresholdV: 0,
  modbusAutoBaud: false,
  modbusBaud: 19200,
  modbusFraming: "8E1",
  modbusIdleHigh: true,
};

export const UART_STANDARD_BAUDS: readonly number[] = [
  300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 1000000,
  1500000, 2000000,
];

export type DecodedItemKind = "data" | "addr" | "start" | "stop" | "ack" | "nack" | "error" | "pwm";

export interface DecodedItem {
  index: number;
  kind: DecodedItemKind;
  startUnitX: number;
  endUnitX: number;
  startTimeS: number;
  endTimeS: number;
  label: string;
  intermediateLabels?: readonly string[];
  shortLabel: string;
  direction?: "request" | "response";
  detail: string;
  value?: number;
  bytes?: readonly number[];
  swatch?: string;
  modbus?: {
    unit?: number;
    role?: string;
    functionCode?: string;
    functionName: string;
    summary: string;
    warning?: string;
  };
}

export interface ProtocolDecodeResult {
  protocol: ProtocolKind;
  items: DecodedItem[];
  summary: string;
  /** Optional decoded ASCII/hex text preview (for UART / SPI / I²C). */
  textPreview: string | null;
  /** Effective thresholds used for display on the plot. */
  thresholdCh1V: number | null;
  thresholdCh2V: number | null;
  thresholdDifferentialV?: number;
  /** Detected or configured serial baud rate. */
  detectedBaud: number | null;
  /** True when decoded from a 300-px Gallery envelope capture. */
  fromEnvelope: boolean;
  /** Optional warning when required channel is absent or signal is flat. */
  warning: string | null;
}

export function normalizeProtocolConfig(
  raw: Partial<ProtocolDecodeConfig> | null | undefined,
): ProtocolDecodeConfig {
  if (!raw) return { ...DEFAULT_PROTOCOL_CONFIG };
  const protocol: ProtocolKind =
    raw.protocol && Object.hasOwn(PROTOCOL_LABELS, raw.protocol)
      ? raw.protocol
      : DEFAULT_PROTOCOL_CONFIG.protocol;
  const channel: DecodeChannel = raw.channel === "ch2" ? "ch2" : "ch1";
  const uartParity: UartParity =
    raw.uartParity === "even" || raw.uartParity === "odd" ? raw.uartParity : "none";
  const spiMode: SpiMode =
    raw.spiMode === 1 || raw.spiMode === 2 || raw.spiMode === 3 ? raw.spiMode : 0;
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_PROTOCOL_CONFIG.enabled,
    protocol,
    channel,
    autoThreshold:
      typeof raw.autoThreshold === "boolean"
        ? raw.autoThreshold
        : DEFAULT_PROTOCOL_CONFIG.autoThreshold,
    thresholdCh1V:
      typeof raw.thresholdCh1V === "number" && Number.isFinite(raw.thresholdCh1V)
        ? raw.thresholdCh1V
        : DEFAULT_PROTOCOL_CONFIG.thresholdCh1V,
    thresholdCh2V:
      typeof raw.thresholdCh2V === "number" && Number.isFinite(raw.thresholdCh2V)
        ? raw.thresholdCh2V
        : DEFAULT_PROTOCOL_CONFIG.thresholdCh2V,
    uartAutoBaud:
      typeof raw.uartAutoBaud === "boolean"
        ? raw.uartAutoBaud
        : DEFAULT_PROTOCOL_CONFIG.uartAutoBaud,
    uartBaud:
      typeof raw.uartBaud === "number" && Number.isFinite(raw.uartBaud) && raw.uartBaud > 0
        ? raw.uartBaud
        : DEFAULT_PROTOCOL_CONFIG.uartBaud,
    uartDataBits: raw.uartDataBits === 7 ? 7 : 8,
    uartParity,
    uartStopBits: raw.uartStopBits === 2 ? 2 : 1,
    uartIdleHigh:
      typeof raw.uartIdleHigh === "boolean"
        ? raw.uartIdleHigh
        : DEFAULT_PROTOCOL_CONFIG.uartIdleHigh,
    spiMode,
    spiBitOrder: raw.spiBitOrder === "lsb" ? "lsb" : "msb",
    oneWireDs18b20: raw.oneWireDs18b20 === true,
    ledColorOrder: raw.ledColorOrder && LED_COLOR_ORDERS.includes(raw.ledColorOrder)
      ? raw.ledColorOrder : DEFAULT_PROTOCOL_CONFIG.ledColorOrder,
    modbusDifferential: raw.modbusDifferential === true,
    modbusThresholdV: typeof raw.modbusThresholdV === "number" && Number.isFinite(raw.modbusThresholdV)
      ? raw.modbusThresholdV : DEFAULT_PROTOCOL_CONFIG.modbusThresholdV,
    modbusAutoBaud: raw.modbusAutoBaud === true,
    modbusBaud: typeof raw.modbusBaud === "number" && Number.isFinite(raw.modbusBaud) && raw.modbusBaud > 0
      ? raw.modbusBaud : DEFAULT_PROTOCOL_CONFIG.modbusBaud,
    modbusFraming: raw.modbusFraming && MODBUS_FRAMINGS.includes(raw.modbusFraming)
      ? raw.modbusFraming : DEFAULT_PROTOCOL_CONFIG.modbusFraming,
    modbusIdleHigh: raw.modbusIdleHigh !== false,
  };
}

function formatByteAscii(val: number): string {
  if (val >= 0x20 && val <= 0x7e) return `'${String.fromCharCode(val)}'`;
  if (val === 0x0a) return "\\n";
  if (val === 0x0d) return "\\r";
  if (val === 0x09) return "\\t";
  return "";
}

function hex2(val: number): string {
  return (val & 0xff).toString(16).toUpperCase().padStart(2, "0");
}

function extractChannelVolts(
  capture: CaptureItem,
  ch: WaveformChannel,
  vPerDiv: number,
  vOffset: number,
  useVisibleSlice: boolean,
): Float32Array {
  if (ch.kind === "envelope") {
    const n = Math.min(ch.min.length, ch.max.length);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const mid = ((ch.min[i] ?? SCREEN_CENTER_ADC) + (ch.max[i] ?? SCREEN_CENTER_ADC)) / 2;
      out[i] = sampleCodeToVolts(ch, mid, vPerDiv, vOffset);
    }
    return out;
  }

  const slice =
    useVisibleSlice && capture.visibleRange
      ? ch.samples.subarray(capture.visibleRange.start, capture.visibleRange.end)
      : ch.samples;
  const n = slice.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = sampleCodeToVolts(ch, slice[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
  }
  return out;
}

/**
 * Threshold a physical voltage array into clean digital 0/1 levels using
 * Schmitt hysteresis so ADC noise on transitions never causes false glitches.
 */
export function thresholdToDigital(
  volts: Float32Array,
  autoThreshold: boolean,
  manualThresholdV: number,
): { bits: Uint8Array; thresholdV: number; isFlat: boolean } {
  const n = volts.length;
  const bits = new Uint8Array(n);
  if (n === 0) return { bits, thresholdV: manualThresholdV, isFlat: true };

  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const v = volts[i]!;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const span = maxV - minV;
  const thresholdV = autoThreshold ? (minV + maxV) / 2 : manualThresholdV;
  if (span < 1e-4) {
    const lvl = (volts[0] ?? 0) >= thresholdV ? 1 : 0;
    bits.fill(lvl);
    return { bits, thresholdV, isFlat: true };
  }

  const hyst = Math.max(span * 0.06, 1e-4);
  const lo = thresholdV - hyst;
  const hi = thresholdV + hyst;

  let cur: 0 | 1 = (volts[0] ?? 0) >= thresholdV ? 1 : 0;
  bits[0] = cur;
  for (let i = 1; i < n; i++) {
    const v = volts[i]!;
    if (cur === 0 && v >= hi) cur = 1;
    else if (cur === 1 && v <= lo) cur = 0;
    bits[i] = cur;
  }

  return { bits, thresholdV, isFlat: false };
}

function estimateUartBaud(bits: Uint8Array, dtS: number, snapToStandard = true): number | null {
  if (bits.length < 4 || dtS <= 0) return null;
  const widths: number[] = [];
  let runStart = 0;
  for (let i = 1; i < bits.length; i++) {
    if (bits[i] !== bits[i - 1]) {
      const len = i - runStart;
      if (runStart > 0 && len >= 1) {
        widths.push(len * dtS);
      }
      runStart = i;
    }
  }
  if (widths.length === 0) return null;
  widths.sort((a, b) => a - b);

  // Filter out isolated 1-sample noise slivers if enough longer pulses exist
  const valid = widths.filter((w) => w >= dtS * 1.5);
  const pool = valid.length >= 2 ? valid : widths;
  // Take the lower decile as bit-period estimate (shortest genuine 1-bit pulse)
  const bitTime = pool[Math.floor(pool.length * 0.08)] ?? pool[0]!;
  if (bitTime <= 0) return null;

  const rawBaud = 1 / bitTime;
  if (!snapToStandard) return Math.round(rawBaud);
  // Snap to standard baud rate if within 12%
  let bestStd: number | null = null;
  let bestErr = 0.12;
  for (const std of UART_STANDARD_BAUDS) {
    const err = Math.abs(rawBaud - std) / std;
    if (err < bestErr) {
      bestErr = err;
      bestStd = std;
    }
  }
  return bestStd ?? Math.round(rawBaud);
}

function checkParity(value: number, dataBits: number, parityBit: number, mode: UartParity): boolean {
  let ones = 0;
  for (let b = 0; b < dataBits; b++) {
    if ((value >> b) & 1) ones++;
  }
  if (mode === "even") return ((ones + parityBit) & 1) === 0;
  if (mode === "odd") return ((ones + parityBit) & 1) === 1;
  return true;
}

/**
 * Decode UART frames from digital `bits` sampled at interval `dtS`.
 */
export function decodeUart(
  bits: Uint8Array,
  dtS: number,
  config: ProtocolDecodeConfig,
): { items: DecodedItem[]; detectedBaud: number | null; textPreview: string | null } {
  const n = bits.length;
  if (n < 4 || dtS <= 0) return { items: [], detectedBaud: null, textPreview: null };

  const baud = config.uartAutoBaud ? estimateUartBaud(bits, dtS) : config.uartBaud;
  if (!baud || baud <= 0) return { items: [], detectedBaud: null, textPreview: null };

  const bitSamples = 1 / (baud * dtS);
  if (bitSamples < 0.75) {
    return { items: [], detectedBaud: baud, textPreview: null };
  }

  const idleLevel = config.uartIdleHigh ? 1 : 0;
  const startLevel = idleLevel === 1 ? 0 : 1;
  const hasParity = config.uartParity !== "none" ? 1 : 0;
  const frameBits = 1 + config.uartDataBits + hasParity + config.uartStopBits;
  const stopCenter = 1 + config.uartDataBits + hasParity + 0.5;
  const lastStopCenter = config.protocol === "modbus" ? frameBits - 0.5 : stopCenter;
  const denom = Math.max(1, n - 1);

  const items: DecodedItem[] = [];
  const asciiChars: string[] = [];

  const sampleAt = (pos: number): number => {
    const idx = Math.max(0, Math.min(n - 1, Math.round(pos)));
    return bits[idx] ?? idleLevel;
  };

  let i = 1;
  while (i < n) {
    // Look for idle -> start transition
    if (bits[i - 1] === idleLevel && bits[i] === startLevel) {
      const startPos = i - 0.5;
      const frameEndPos = startPos + frameBits * bitSamples;
      if (startPos + lastStopCenter * bitSamples >= n) {
        break;
      }

      // Confirm start bit at center
      if (sampleAt(startPos + 0.5 * bitSamples) !== startLevel) {
        i++;
        continue;
      }

      let val = 0;
      for (let b = 0; b < config.uartDataBits; b++) {
        const bit = sampleAt(startPos + (1.5 + b) * bitSamples);
        // Logical 1 is high when idleHigh (non-inverted), or low when inverted
        const logical = config.uartIdleHigh ? bit : bit ^ 1;
        if (logical) val |= 1 << b;
      }

      let parityOk = true;
      if (hasParity) {
        const pRaw = sampleAt(startPos + (1.5 + config.uartDataBits) * bitSamples);
        const pBit = config.uartIdleHigh ? pRaw : pRaw ^ 1;
        parityOk = checkParity(val, config.uartDataBits, pBit, config.uartParity);
      }

      const stopOk = sampleAt(startPos + stopCenter * bitSamples) === idleLevel &&
        sampleAt(startPos + lastStopCenter * bitSamples) === idleLevel;
      const ok = parityOk && stopOk;

      const hx = hex2(val);
      const asc = formatByteAscii(val);
      const errTag = !stopOk ? " FRAME!" : !parityOk ? " PAR!" : "";
      const label = asc ? `0x${hx} ${asc}${errTag}` : `0x${hx}${errTag}`;
      const shortLabel = ok ? hx : `${hx}!`;

      const startIdxClamped = Math.max(0, Math.min(n - 1, startPos));
      const endIdxClamped = Math.max(startIdxClamped, Math.min(n - 1, frameEndPos));

      items.push({
        index: items.length,
        kind: ok ? "data" : "error",
        startUnitX: startIdxClamped / denom,
        endUnitX: endIdxClamped / denom,
        startTimeS: startIdxClamped * dtS,
        endTimeS: endIdxClamped * dtS,
        label,
        shortLabel,
        detail: `${label} (${val})`,
        value: val,
      });

      if (val >= 0x20 && val <= 0x7e) asciiChars.push(String.fromCharCode(val));
      else if (val === 0x0a || val === 0x0d) asciiChars.push(" ");
      else asciiChars.push("·");

      // Advance to the stop bit so back-to-back bytes resync cleanly.
      const nextScan = Math.floor(startPos + lastStopCenter * bitSamples);
      i = Math.max(i + 1, nextScan);
      continue;
    }
    i++;
  }

  const textPreview = asciiChars.length > 0 ? asciiChars.join("").trim() || null : null;
  return { items, detectedBaud: baud, textPreview };
}

/**
 * Suppress isolated 1-sample capacitive crosstalk needles on I²C lines
 * (where a single sample spikes opposite to both immediate neighbors).
 */
function deglitchSingleSample(bits: Uint8Array): Uint8Array {
  const n = bits.length;
  if (n < 3) return bits;
  const out = bits.slice();
  for (let i = 1; i < n - 1; i++) {
    if (bits[i - 1] === bits[i + 1] && bits[i] !== bits[i - 1]) {
      out[i] = bits[i - 1]!;
    }
  }
  return out;
}

/**
 * Decode I²C transactions (START, Repeated START, 7-bit Address + R/W, Data bytes, ACK/NACK, STOP).
 */
export function decodeI2c(
  sclRaw: Uint8Array,
  sdaRaw: Uint8Array,
  dtS: number,
): { items: DecodedItem[]; textPreview: string | null } {
  const n = Math.min(sclRaw.length, sdaRaw.length);
  if (n < 4 || dtS <= 0) return { items: [], textPreview: null };

  const scl = deglitchSingleSample(sclRaw.subarray(0, n));
  const sda = deglitchSingleSample(sdaRaw.subarray(0, n));

  const denom = Math.max(1, n - 1);
  const items: DecodedItem[] = [];
  const dataHex: string[] = [];

  let active = false;
  let expectAddr = false;
  let bitCount = 0;
  let curByte = 0;
  let byteStartIdx = 0;

  for (let i = 1; i < n; i++) {
    const sclPrev = scl[i - 1]!;
    const sclCur = scl[i]!;
    const sdaPrev = sda[i - 1]!;
    const sdaCur = sda[i]!;

    // START / Repeated START: SDA falling while SCL stays stably high (rejects 1-sample skew at SCL falling edge)
    const sclStillHigh = i + 1 >= n || scl[i + 1] === 1;
    if (sclPrev === 1 && sclCur === 1 && sclStillHigh && sdaPrev === 1 && sdaCur === 0) {
      const isRestart = active;
      active = true;
      expectAddr = true;
      bitCount = 0;
      curByte = 0;
      const w = Math.min(n - 1, i + 1);
      items.push({
        index: items.length,
        kind: "start",
        startUnitX: (i - 1) / denom,
        endUnitX: w / denom,
        startTimeS: (i - 1) * dtS,
        endTimeS: w * dtS,
        label: isRestart ? "Sr" : "S",
        shortLabel: isRestart ? "Sr" : "S",
        detail: isRestart ? "Repeated START" : "START",
      });
      continue;
    }

    // STOP: SDA rising while SCL stays stably high
    if (sclPrev === 1 && sclCur === 1 && sclStillHigh && sdaPrev === 0 && sdaCur === 1) {
      if (active) {
        active = false;
        expectAddr = false;
        bitCount = 0;
        const w = Math.min(n - 1, i + 1);
        items.push({
          index: items.length,
          kind: "stop",
          startUnitX: (i - 1) / denom,
          endUnitX: w / denom,
          startTimeS: (i - 1) * dtS,
          endTimeS: w * dtS,
          label: "P",
          shortLabel: "P",
          detail: "STOP",
        });
      }
      continue;
    }

    // SCL rising edge samples SDA (MSB first, 8 data bits + 9th ACK/NACK bit)
    if (active && sclPrev === 0 && sclCur === 1) {
      if (bitCount === 0) {
        byteStartIdx = i;
        curByte = 0;
      }
      if (bitCount < 8) {
        curByte = ((curByte << 1) | sdaCur) & 0xff;
        bitCount++;
      } else {
        // 9th clock = ACK (0) / NACK (1)
        const ack = sdaCur === 0;
        const ackTag = ack ? "A" : "N";
        const endIdx = Math.min(n - 1, i + 1);

        if (expectAddr) {
          const addr = curByte >> 1;
          const rw = (curByte & 1) === 1 ? "R" : "W";
          const addrHex = hex2(addr);
          items.push({
            index: items.length,
            kind: ack ? "addr" : "nack",
            startUnitX: byteStartIdx / denom,
            endUnitX: endIdx / denom,
            startTimeS: byteStartIdx * dtS,
            endTimeS: endIdx * dtS,
            label: `${rw} 0x${addrHex} ${ackTag}`,
            shortLabel: `${rw}${addrHex}`,
            detail: `Addr 0x${addrHex} ${rw === "R" ? "Read" : "Write"} (${ack ? "ACK" : "NACK"})`,
            value: addr,
          });
          dataHex.push(`${rw}:0x${addrHex}`);
          expectAddr = false;
        } else {
          const hx = hex2(curByte);
          const asc = formatByteAscii(curByte);
          items.push({
            index: items.length,
            kind: ack ? "data" : "nack",
            startUnitX: byteStartIdx / denom,
            endUnitX: endIdx / denom,
            startTimeS: byteStartIdx * dtS,
            endTimeS: endIdx * dtS,
            label: `0x${hx} ${ackTag}`,
            shortLabel: hx,
            detail: `Data 0x${hx}${asc ? ` ${asc}` : ""} (${ack ? "ACK" : "NACK"})`,
            value: curByte,
          });
          dataHex.push(`0x${hx}`);
        }
        bitCount = 0;
        curByte = 0;
      }
    }
  }

  return {
    items,
    textPreview: dataHex.length > 0 ? dataHex.slice(0, 24).join(" ") : null,
  };
}

/**
 * Decode 2-wire SPI bytes (CLK + MOSI/MISO) with CPOL/CPHA mode and automatic
 * inter-frame idle-gap resynchronization.
 */
export function decodeSpi(
  clk: Uint8Array,
  data: Uint8Array,
  dtS: number,
  mode: SpiMode,
  bitOrder: SpiBitOrder,
): { items: DecodedItem[]; textPreview: string | null } {
  const n = Math.min(clk.length, data.length);
  if (n < 4 || dtS <= 0) return { items: [], textPreview: null };

  // Sample edge: Mode 0 (0,0) & Mode 3 (1,1) sample on rising edge; Mode 1 (0,1) & Mode 2 (1,0) on falling edge
  const sampleOnRising = mode === 0 || mode === 3;
  const edgeIndices: number[] = [];
  for (let i = 1; i < n; i++) {
    const prev = clk[i - 1]!;
    const cur = clk[i]!;
    if (sampleOnRising ? prev === 0 && cur === 1 : prev === 1 && cur === 0) {
      edgeIndices.push(i);
    }
  }
  if (edgeIndices.length < 8) return { items: [], textPreview: null };

  // Estimate median clock spacing to detect inter-packet idle gaps (CS high)
  const gaps: number[] = [];
  for (let k = 1; k < edgeIndices.length; k++) {
    gaps.push(edgeIndices[k]! - edgeIndices[k - 1]!);
  }
  gaps.sort((a, b) => a - b);
  const medianGap = gaps[Math.floor(gaps.length / 2)] ?? 1;
  const idleGapThreshold = Math.max(medianGap * 3.5, 4);

  const denom = Math.max(1, n - 1);
  const items: DecodedItem[] = [];
  const hexSummary: string[] = [];

  let bitCount = 0;
  let curByte = 0;
  let startEdgeIdx = edgeIndices[0]!;

  for (let k = 0; k < edgeIndices.length; k++) {
    const idx = edgeIndices[k]!;
    if (k > 0 && idx - edgeIndices[k - 1]! > idleGapThreshold) {
      bitCount = 0;
      curByte = 0;
    }
    if (bitCount === 0) {
      startEdgeIdx = idx;
      curByte = 0;
    }

    const bit = data[idx] ?? 0;
    if (bitOrder === "msb") {
      curByte = ((curByte << 1) | bit) & 0xff;
    } else {
      curByte |= (bit & 1) << bitCount;
    }
    bitCount++;

    if (bitCount === 8) {
      const endIdx = Math.min(n - 1, idx + Math.max(1, Math.round(medianGap * 0.5)));
      const hx = hex2(curByte);
      const asc = formatByteAscii(curByte);
      items.push({
        index: items.length,
        kind: "data",
        startUnitX: startEdgeIdx / denom,
        endUnitX: endIdx / denom,
        startTimeS: startEdgeIdx * dtS,
        endTimeS: endIdx * dtS,
        label: asc ? `0x${hx} ${asc}` : `0x${hx}`,
        shortLabel: hx,
        detail: `0x${hx}${asc ? ` ${asc}` : ""} (${curByte})`,
        value: curByte,
      });
      hexSummary.push(`0x${hx}`);
      bitCount = 0;
      curByte = 0;
    }
  }

  return {
    items,
    textPreview: hexSummary.length > 0 ? hexSummary.slice(0, 24).join(" ") : null,
  };
}

/**
 * Decode per-cycle PWM duty cycle & instantaneous frequency.
 */
export function decodePwm(
  bits: Uint8Array,
  dtS: number,
): { items: DecodedItem[]; summary: string } {
  const n = bits.length;
  if (n < 4 || dtS <= 0) return { items: [], summary: "No PWM cycles" };

  const denom = Math.max(1, n - 1);
  const edges: { idx: number; rising: boolean }[] = [];
  for (let i = 1; i < n; i++) {
    if (bits[i] !== bits[i - 1]) {
      edges.push({ idx: i, rising: bits[i] === 1 });
    }
  }

  const items: DecodedItem[] = [];
  let sumDuty = 0;
  let sumFreq = 0;
  let minDuty = Number.POSITIVE_INFINITY;
  let maxDuty = Number.NEGATIVE_INFINITY;

  for (let k = 0; k < edges.length - 2; k++) {
    const e0 = edges[k]!;
    const e1 = edges[k + 1]!;
    const e2 = edges[k + 2]!;
    if (!e0.rising || e1.rising || !e2.rising) continue;

    const periodSamples = e2.idx - e0.idx;
    if (periodSamples <= 0) continue;
    const highSamples = e1.idx - e0.idx;
    const dutyPct = (highSamples / periodSamples) * 100;
    const periodS = periodSamples * dtS;
    const freqHz = 1 / periodS;

    sumDuty += dutyPct;
    sumFreq += freqHz;
    if (dutyPct < minDuty) minDuty = dutyPct;
    if (dutyPct > maxDuty) maxDuty = dutyPct;

    items.push({
      index: items.length,
      kind: "pwm",
      startUnitX: e0.idx / denom,
      endUnitX: e2.idx / denom,
      startTimeS: e0.idx * dtS,
      endTimeS: e2.idx * dtS,
      label: `${formatDuty(dutyPct)} · ${formatFreq(freqHz)}`,
      shortLabel: `${dutyPct.toFixed(0)}%`,
      detail: `Duty ${formatDuty(dutyPct)} · ${formatFreq(freqHz)}`,
      value: dutyPct,
    });
  }

  if (items.length === 0) {
    return { items: [], summary: "No complete PWM cycles" };
  }
  const avgDuty = sumDuty / items.length;
  const avgFreq = sumFreq / items.length;
  const rangeStr =
    maxDuty - minDuty >= 0.5
      ? ` (${minDuty.toFixed(1)}%–${maxDuty.toFixed(1)}%)`
      : "";
  return {
    items,
    summary: `${items.length} cycles · avg ${formatDuty(avgDuty)}${rangeStr} @ ${formatFreq(avgFreq)}`,
  };
}

function decodeModbusCapture(bits: Uint8Array, dtS: number, config: ProtocolDecodeConfig) {
  const framing = config.modbusFraming;
  const characterBits = framing === "8N1" ? 10 : 11;
  const uartConfig: ProtocolDecodeConfig = {
    ...config, uartAutoBaud: false, uartDataBits: 8,
    uartParity: framing === "8E1" ? "even" : framing === "8O1" ? "odd" : "none",
    uartStopBits: framing === "8N2" ? 2 : 1, uartIdleHigh: config.modbusIdleHigh,
  };
  const decodeAtBaud = (baud: number) => {
    const uart = decodeUart(bits, dtS, { ...uartConfig, uartBaud: baud });
    return decodeModbusRtu(uart.items, bits.length, dtS, baud, characterBits);
  };
  if (!config.modbusAutoBaud) {
    return { ...decodeAtBaud(config.modbusBaud), detectedBaud: config.modbusBaud };
  }

  const estimatedBaud = estimateUartBaud(bits, dtS, false);
  if (estimatedBaud !== null) {
    // Prefer a nominal rate when the measured bit period and CRC support it.
    const candidates = Array.from(new Set([...MODBUS_BAUD_PRESETS, config.modbusBaud]))
      .sort((a, b) => Math.abs(a - estimatedBaud) - Math.abs(b - estimatedBaud));
    if (!candidates.includes(estimatedBaud)) candidates.push(estimatedBaud);
    for (const baud of candidates) {
      if (baud * dtS > 0.25) continue;
      const decoded = decodeAtBaud(baud);
      if (decoded.items.some((item) => item.kind === "data")) return { ...decoded, detectedBaud: baud };
    }
  }
  return {
    items: [],
    summary: "Modbus baud rate undetected",
    detectedBaud: null,
    warning: "Auto needs a complete frame with a valid CRC. Check the framing and capture timebase, or select the baud rate manually.",
  };
}

/**
 * Run the configured protocol decoder on `capture` (supports both raw FPGA/ASCII
 * captures and 300-column 2048-byte Gallery envelope captures).
 */
export function decodeCaptureProtocol(
  capture: CaptureItem | null,
  scale: ResolvedScale,
  config: ProtocolDecodeConfig,
  useVisibleSlice: boolean,
): ProtocolDecodeResult | null {
  const result = decodeCaptureProtocolRelative(capture, scale, config, useVisibleSlice);
  const originS = capture?.timing?.startS ?? 0;
  if (!result || originS === 0) return result;
  return {
    ...result,
    items: result.items.map((item) => ({
      ...item,
      startTimeS: originS + item.startTimeS,
      endTimeS: originS + item.endTimeS,
    })),
  };
}

function decodeCaptureProtocolRelative(
  capture: CaptureItem | null,
  scale: ResolvedScale,
  config: ProtocolDecodeConfig,
  useVisibleSlice: boolean,
): ProtocolDecodeResult | null {
  if (!config.enabled || !capture || capture.kind === "lcd-screenshot") {
    return null;
  }

  const fromEnvelope = capture.ch1?.kind === "envelope" || capture.ch2?.kind === "envelope";
  if (capture.timing && fromEnvelope) return null;
  const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;

  if (config.protocol !== "i2c" && config.protocol !== "spi") {
    const ch = config.channel === "ch2" ? capture.ch2 : capture.ch1;
    const differential = config.protocol === "modbus" && config.modbusDifferential;
    const other = config.channel === "ch2" ? capture.ch1 : capture.ch2;
    const fromEnvelope = ch?.kind === "envelope";
    const differentialUnavailable = differential && (
      ch?.kind !== "raw" || other?.kind !== "raw" || ch.samples.length !== other.samples.length
    );
    if (!ch || differentialUnavailable) {
      const warning = differentialUnavailable
        ? "Differential Modbus requires aligned raw samples from CH1 and CH2."
        : `${config.channel.toUpperCase()} is not present in this capture.`;
      return {
        protocol: config.protocol,
        items: [],
        summary: differentialUnavailable ? "Requires raw CH1 & CH2" : `${config.channel.toUpperCase()} unavailable`,
        textPreview: null,
        thresholdCh1V: null,
        thresholdCh2V: null,
        detectedBaud: null,
        fromEnvelope,
        warning,
      };
    }

    const vDiv = config.channel === "ch2" ? scale.vPerDivCh2 : scale.vPerDivCh1;
    const vOff = config.channel === "ch2" ? scale.vOffCh2 : scale.vOffCh1;
    const manualThr = config.channel === "ch2" ? config.thresholdCh2V : config.thresholdCh1V;
    const volts = extractChannelVolts(capture, ch, vDiv, vOff, useVisibleSlice);
    if (differential && other) {
      const otherVDiv = config.channel === "ch2" ? scale.vPerDivCh1 : scale.vPerDivCh2;
      const otherVOff = config.channel === "ch2" ? scale.vOffCh1 : scale.vOffCh2;
      const reference = extractChannelVolts(capture, other, otherVDiv, otherVOff, useVisibleSlice);
      for (let i = 0; i < volts.length; i++) volts[i] = volts[i]! - reference[i]!;
    }
    const isNewDecoder = config.protocol !== "uart" && config.protocol !== "pwm";
    const sampleRate = isNewDecoder && !fromEnvelope ? capture.scopeState?.sampleRateHz : undefined;
    const dtS = capture.timing?.stepS ?? (
      sampleRate && sampleRate > 0 ? 1 / sampleRate : volts.length > 1 ? totalTimeS / (volts.length - 1) : 0
    );
    const dig = thresholdToDigital(volts, config.autoThreshold, differential ? config.modbusThresholdV : manualThr);

    const thr1 = !differential && config.channel === "ch1" ? dig.thresholdV : null;
    const thr2 = !differential && config.channel === "ch2" ? dig.thresholdV : null;
    const thresholdDifferentialV = differential ? dig.thresholdV : undefined;

    if (dig.isFlat) {
      return {
        protocol: config.protocol,
        items: [],
        summary: "No edges detected",
        textPreview: null,
        thresholdCh1V: thr1,
        thresholdCh2V: thr2,
        thresholdDifferentialV,
        detectedBaud: null,
        fromEnvelope,
        warning: "Signal is flat or below threshold hysteresis.",
      };
    }

    if (isNewDecoder) {
      let decoded;
      let detectedBaud: number | null = null;
      if (config.protocol === "onewire") {
        decoded = decodeOneWire(dig.bits, dtS, config.oneWireDs18b20);
      } else if (config.protocol === "ws2812") {
        decoded = decodeAddressableLeds(dig.bits, dtS, config.ledColorOrder);
      } else {
        const modbus = decodeModbusCapture(dig.bits, dtS, config);
        detectedBaud = modbus.detectedBaud;
        decoded = modbus;
      }
      return {
        ...decoded, protocol: config.protocol, textPreview: null,
        thresholdCh1V: thr1, thresholdCh2V: thr2, thresholdDifferentialV, detectedBaud,
        fromEnvelope, warning: decoded.warning ?? null,
      };
    }

    if (config.protocol === "uart") {
      const res = decodeUart(dig.bits, dtS, config);
      const baudLabel = res.detectedBaud ? `${res.detectedBaud.toLocaleString()} baud` : "—";
      const errCount = res.items.filter((it) => it.kind === "error").length;
      return {
        protocol: "uart",
        items: res.items,
        summary:
          res.items.length > 0
            ? `${res.items.length} byte(s) @ ${baudLabel}${errCount > 0 ? ` (${errCount} err)` : ""}`
            : `0 bytes (${baudLabel})`,
        textPreview: res.textPreview,
        thresholdCh1V: thr1,
        thresholdCh2V: thr2,
        detectedBaud: res.detectedBaud,
        fromEnvelope,
        warning:
          res.items.length === 0 && fromEnvelope
            ? "Gallery captures have 300 columns — zoom/capture at a timebase where 1 bit >= 1 pixel."
            : null,
      };
    }

    const pwm = decodePwm(dig.bits, dtS);
    return {
      protocol: "pwm",
      items: pwm.items,
      summary: pwm.summary,
      textPreview: null,
      thresholdCh1V: thr1,
      thresholdCh2V: thr2,
      detectedBaud: null,
      fromEnvelope,
      warning: null,
    };
  }

  // Dual-channel protocols: I²C & SPI
  if (!capture.ch1 || !capture.ch2) {
    return {
      protocol: config.protocol,
      items: [],
      summary: "Requires CH1 & CH2",
      textPreview: null,
      thresholdCh1V: null,
      thresholdCh2V: null,
      detectedBaud: null,
      fromEnvelope,
      warning: `${PROTOCOL_LABELS[config.protocol]} requires both CH1 and CH2.`,
    };
  }

  const v1 = extractChannelVolts(capture, capture.ch1, scale.vPerDivCh1, scale.vOffCh1, useVisibleSlice);
  const v2 = extractChannelVolts(capture, capture.ch2, scale.vPerDivCh2, scale.vOffCh2, useVisibleSlice);
  const n = Math.min(v1.length, v2.length);
  const dtS = capture.timing?.stepS ?? (n > 1 ? totalTimeS / (n - 1) : 0);

  const d1 = thresholdToDigital(v1.subarray(0, n), config.autoThreshold, config.thresholdCh1V);
  const d2 = thresholdToDigital(v2.subarray(0, n), config.autoThreshold, config.thresholdCh2V);

  const clkBits = config.channel === "ch1" ? d1.bits : d2.bits;
  const dataBits = config.channel === "ch1" ? d2.bits : d1.bits;

  if (config.protocol === "i2c") {
    const res = decodeI2c(clkBits, dataBits, dtS);
    const bytes = res.items.filter((it) => it.kind === "addr" || it.kind === "data" || it.kind === "nack").length;
    return {
      protocol: "i2c",
      items: res.items,
      summary:
        res.items.length > 0
          ? `${bytes} frame(s), ${res.items.length} event(s)`
          : "No I²C START/frames detected",
      textPreview: res.textPreview,
      thresholdCh1V: d1.thresholdV,
      thresholdCh2V: d2.thresholdV,
      detectedBaud: null,
      fromEnvelope,
      warning:
        res.items.length === 0 && fromEnvelope
          ? "Gallery captures have 300 columns — requires >= 2 px per SCL pulse."
          : null,
    };
  }

  const spi = decodeSpi(clkBits, dataBits, dtS, config.spiMode, config.spiBitOrder);
  return {
    protocol: "spi",
    items: spi.items,
    summary:
      spi.items.length > 0
        ? `${spi.items.length} byte(s) (Mode ${config.spiMode}, ${config.spiBitOrder.toUpperCase()})`
        : `0 bytes (Mode ${config.spiMode})`,
    textPreview: spi.textPreview,
    thresholdCh1V: d1.thresholdV,
    thresholdCh2V: d2.thresholdV,
    detectedBaud: null,
    fromEnvelope,
    warning: null,
  };
}

export type DecodedCopyFormat = "values" | "hex" | "table";

/**
 * Format decoded protocol output for one-click clipboard copy:
 *  - "values": concise human-readable values (ASCII text for UART, event sequence for I²C, hex bytes for SPI, duty/freq list for PWM)
 *  - "hex": space-separated uppercase hex bytes (for UART / I²C / SPI)
 *  - "table": tab-separated timestamp + label + detail rows (pastes cleanly into spreadsheets & notes)
 */
export function formatDecodedForCopy(
  result: ProtocolDecodeResult,
  format: DecodedCopyFormat,
): string {
  if (result.items.length === 0) return "";

  if (format === "hex") {
    const bytes = result.items
      .flatMap((it) => it.bytes ?? (typeof it.value === "number" && it.kind !== "pwm" ? [it.value] : []))
      .map(hex2);
    return bytes.join(" ");
  }

  if (format === "table") {
    const header = "index\ttime_s\tlabel\tdetail";
    const rows = result.items.map(
      (it) => `${it.index + 1}\t${it.startTimeS.toExponential(6)}\t${it.label}\t${it.detail}`,
    );
    return [header, ...rows].join("\n");
  }

  // "values"
  if (result.protocol === "uart" && result.textPreview) {
    return result.textPreview;
  }
  if (result.protocol === "i2c") {
    return result.items.map((it) => it.label).join(" ");
  }
  if (result.protocol === "spi") {
    return result.items.map((it) => it.label).join(" ");
  }
  return result.items.map((it) => it.label).join("\n");
}
