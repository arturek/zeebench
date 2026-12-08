/**
 * Parser for Zeeweii 2048-byte Gallery screenshot packets and shared
 * oscilloscope settings/measurements blocks across all 3 device variants:
 *   - dso3d12 (v3.x, also used inside ZWDUMP containers)
 *   - dso2512g-v2 (v2.x)
 *   - dso2512g-v1 (v1.x)
 */

import {
  ADC_VALUE_MAX,
  ADC_VALUE_MID,
  PIXELS_PER_DIV,
  VDIV_BASE_UV,
  couplingLabel,
  formatMicrovolts,
  probeLabel,
  probeMultiplier,
  timebaseLabel,
  triggerEdgeLabel,
  triggerModeLabel,
  triggerSourceLabel,
} from "./units.ts";

export type DeviceVariant = "dso3d12" | "dso2512g-v2" | "dso2512g-v1";

export const DEVICE_VARIANT_LABELS: Readonly<Record<DeviceVariant, string>> = {
  dso3d12: "DSO3D12",
  "dso2512g-v2": "DSO2512G v2",
  "dso2512g-v1": "DSO2512G v1",
};

export const SCREENSHOT_SIZE = 2048;
export const SCREENSHOT_MIN_SIZE = 2034;
export const SCREENSHOT_MAX_SIZE = 2056;
export const WAVEFORM_PIXELS = 300;
export const SETTINGS_OFFSET = 1200;

/** Maximum plausible voltage (100 kV) to reject uninitialized device garbage. */
export const MEAS_MAX_V = 100_000;
/** Maximum plausible time (200 s; widest timebase is 10 s/div * 12 = 120 s). */
export const MEAS_MAX_T = 200;

export interface ChannelSettings {
  enabled: boolean;
  vdivIndex: number;
  voltScaleUv: number;
  zeroVoltPixels: number;
  zeroVoltUv: number;
  triggerLevelUv: number;
  triggerLevelPixels: number;
  coupling: number;
  probeMode: number;
  enabledMeasurements: number;
}

export interface OscSettings {
  runState: number;
  systemState: number;
  ch1: ChannelSettings;
  ch2: ChannelSettings;
  timebaseIndex: number;
  timebaseNsPerDiv: number;
  horizTriggerDelayPs: number;
  sampleRateHwHz: number;
  sampleRateMeasHz: number;
  preTriggerSamples: number;
  postTriggerSamples: number;
  bufferDepth: number;
  triggerSource: number;
  triggerMode: number;
  triggerEdge: number;
  triggerLevelAdc: number;
  cursorsXEnable: boolean;
  cursorsYEnable: boolean;
  cursorX1: number;
  cursorX2: number;
  cursorY1: number;
  cursorY2: number;
  activeChannel: number;
  displayStartCol: number;
  displayEndCol: number;
}

export interface RawMeasurements {
  pkPkUv: number;
  amplitudeUv: number;
  topUv: number;
  baseUv: number;
  maxUv: number;
  minUv: number;
  avgUv: number;
  rmsUv: number;
  posWidthPs: number;
  negWidthPs: number;
  periodPs: number;
  freqUhz: number;
  posDutyTenthPct: number;
  negDutyTenthPct: number;
}

export interface ChannelMeasurements {
  freqHz: number;
  periodS: number;
  pkPkV: number;
  amplitudeV: number;
  maxV: number;
  minV: number;
  topV: number;
  baseV: number;
  avgV: number;
  rmsV: number;
  posWidthS: number;
  negWidthS: number;
  posDutyPct: number;
  negDutyPct: number;
}

export interface ChannelState {
  vdivV: number;
  coupling: string;
  probe: string;
  probeMode: number;
  vOffsetV: number;
  zeroVoltPixels: number;
  measurements: ChannelMeasurements | null;
}

export interface ScopeState {
  timebaseLabel: string;
  timebaseNsPerDiv: number;
  sampleRateHz: number;
  bufferDepth: number;
  triggerSource: string;
  triggerMode: string;
  triggerEdge: string;
  triggerLevelV: number;
  triggerDelayS: number;
  ch1: ChannelState | null;
  ch2: ChannelState | null;
  cursorsXEnable: boolean;
  cursorsYEnable: boolean;
  cursorX1Frac: number;
  cursorX2Frac: number;
  cursorY1Frac: number;
  cursorY2Frac: number;
  activeChannel: number;
}

export interface ScreenshotPacket {
  device: DeviceVariant;
  ch1Min: Uint8Array;
  ch1Max: Uint8Array;
  ch2Min: Uint8Array | null;
  ch2Max: Uint8Array | null;
  settings: OscSettings;
  ch1Meas: RawMeasurements | null;
  ch2Meas: RawMeasurements | null;
  scopeState: ScopeState;
  rawLen: number;
}

// ── Low-level little-endian readers ────────────────────────────────────────

function readU8(dv: DataView, off: number): number {
  return off >= 0 && off + 1 <= dv.byteLength ? dv.getUint8(off) : 0;
}

function readU16(dv: DataView, off: number): number {
  return off >= 0 && off + 2 <= dv.byteLength ? dv.getUint16(off, true) : 0;
}

function readI16(dv: DataView, off: number): number {
  return off >= 0 && off + 2 <= dv.byteLength ? dv.getInt16(off, true) : 0;
}

function readU32(dv: DataView, off: number): number {
  return off >= 0 && off + 4 <= dv.byteLength ? dv.getUint32(off, true) : 0;
}

function readI32(dv: DataView, off: number): number {
  return off >= 0 && off + 4 <= dv.byteLength ? dv.getInt32(off, true) : 0;
}

function readU64(dv: DataView, off: number): number {
  return off >= 0 && off + 8 <= dv.byteLength ? Number(dv.getBigUint64(off, true)) : 0;
}

function readI64(dv: DataView, off: number): number {
  return off >= 0 && off + 8 <= dv.byteLength ? Number(dv.getBigInt64(off, true)) : 0;
}

// ── Helpers ────────────────────────────────────────────────────────────────

export function pixelToVolts(ch: ChannelSettings, rawScreenByte: number): number {
  const pixelVal = ADC_VALUE_MAX - rawScreenByte;
  const vpp = ch.voltScaleUv / PIXELS_PER_DIV / 1_000_000;
  return (pixelVal - ADC_VALUE_MID - ch.zeroVoltPixels) * vpp * probeMultiplier(ch.probeMode);
}

export function channelVdivStr(ch: ChannelSettings): string {
  const baseUv = VDIV_BASE_UV[ch.vdivIndex] ?? ch.voltScaleUv;
  return formatMicrovolts(baseUv, ch.probeMode);
}

export function timePerPixelS(settings: OscSettings): number {
  return settings.timebaseNsPerDiv / PIXELS_PER_DIV / 1e9;
}

export function isScreenshotPacket(buf: Uint8Array): boolean {
  return buf.length >= SCREENSHOT_MIN_SIZE && buf.length <= SCREENSHOT_MAX_SIZE;
}

function plausibleV(v: number): number {
  return Number.isFinite(v) && Math.abs(v) <= MEAS_MAX_V ? v : Number.NaN;
}

function plausibleT(t: number): number {
  return Number.isFinite(t) && t >= 0 && t <= MEAS_MAX_T ? t : Number.NaN;
}

export function parseRawMeasurements(buf: Uint8Array, offset = 0): RawMeasurements | null {
  if (offset < 0 || offset + 100 > buf.length) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset + offset, 100);
  return {
    pkPkUv: readI64(dv, 0),
    amplitudeUv: readI64(dv, 8),
    topUv: readI64(dv, 16),
    baseUv: readI64(dv, 24),
    maxUv: readI64(dv, 32),
    minUv: readI64(dv, 40),
    avgUv: readI64(dv, 48),
    rmsUv: readI64(dv, 56),
    posWidthPs: readI64(dv, 64),
    negWidthPs: readI64(dv, 72),
    periodPs: readI64(dv, 80),
    freqUhz: readI64(dv, 88),
    posDutyTenthPct: readI16(dv, 96),
    negDutyTenthPct: readI16(dv, 98),
  };
}

export function rawMeasurementsToPhysical(
  m: RawMeasurements,
  probeMode: number,
): ChannelMeasurements {
  const mult = probeMultiplier(probeMode);
  const uv = (raw: number): number => plausibleV((raw / 1_000_000) * mult);
  const freq = m.freqUhz / 1_000_000;
  const posDuty = m.posDutyTenthPct / 10;
  const negDuty = m.negDutyTenthPct / 10;
  return {
    freqHz: Number.isFinite(freq) && freq >= 0 ? freq : Number.NaN,
    periodS: plausibleT(m.periodPs / 1e12),
    pkPkV: uv(m.pkPkUv),
    amplitudeV: uv(m.amplitudeUv),
    maxV: uv(m.maxUv),
    minV: uv(m.minUv),
    topV: uv(m.topUv),
    baseV: uv(m.baseUv),
    avgV: uv(m.avgUv),
    rmsV: uv(m.rmsUv),
    posWidthS: plausibleT(m.posWidthPs / 1e12),
    negWidthS: plausibleT(m.negWidthPs / 1e12),
    posDutyPct: Number.isFinite(posDuty) && posDuty >= 0 && posDuty <= 100 ? posDuty : Number.NaN,
    negDutyPct: Number.isFinite(negDuty) && negDuty >= 0 && negDuty <= 100 ? negDuty : Number.NaN,
  };
}

/**
 * Parse the 340-byte settings section starting at `baseOffset`
 * (`1200` for a 2048-byte Gallery screenshot, `0` for ZWDUMP's settings slice).
 */
export function parseOscSettings(
  buf: Uint8Array,
  variant: DeviceVariant = "dso3d12",
  baseOffset = SETTINGS_OFFSET,
): OscSettings {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const at = (absOff: number): number => baseOffset + (absOff - SETTINGS_OFFSET);

  if (variant === "dso3d12") {
    const ch2Enabled = readU8(dv, at(1202)) !== 0;
    return {
      runState: readU8(dv, at(1200)),
      systemState: readU8(dv, at(1201)),
      bufferDepth: readI64(dv, at(1204)),
      timebaseIndex: readU8(dv, at(1216)),
      timebaseNsPerDiv: readU64(dv, at(1220)),
      horizTriggerDelayPs: readI64(dv, at(1228)),
      sampleRateHwHz: readU32(dv, at(1252)) * 100,
      triggerSource: readU8(dv, at(1256)),
      triggerMode: readU8(dv, at(1257)),
      triggerEdge: readU8(dv, at(1258)),
      triggerLevelAdc: readU16(dv, at(1264)),
      ch1: {
        enabled: true,
        vdivIndex: readU8(dv, at(1266)),
        voltScaleUv: readU32(dv, at(1268)),
        zeroVoltPixels: readI32(dv, at(1272)),
        zeroVoltUv: readI64(dv, at(1276)),
        triggerLevelUv: readI64(dv, at(1292)),
        triggerLevelPixels: readI32(dv, at(1300)),
        coupling: readU8(dv, at(1304)),
        probeMode: readU8(dv, at(1305)),
        enabledMeasurements: readU32(dv, at(1308)),
      },
      ch2: {
        enabled: ch2Enabled,
        vdivIndex: readU8(dv, at(1328)),
        voltScaleUv: readU32(dv, at(1332)),
        zeroVoltPixels: readI32(dv, at(1336)),
        zeroVoltUv: readI64(dv, at(1340)),
        triggerLevelUv: readI64(dv, at(1356)),
        triggerLevelPixels: readI32(dv, at(1364)),
        coupling: readU8(dv, at(1368)),
        probeMode: readU8(dv, at(1369)),
        enabledMeasurements: readU32(dv, at(1372)),
      },
      sampleRateMeasHz: readU64(dv, at(1392)),
      preTriggerSamples: readU32(dv, at(1400)),
      postTriggerSamples: readU32(dv, at(1404)),
      displayStartCol: readU16(dv, at(1408)),
      displayEndCol: readU16(dv, at(1410)),
      cursorsXEnable: readU8(dv, at(1453)) !== 0,
      cursorsYEnable: readU8(dv, at(1454)) !== 0,
      cursorX1: readI16(dv, at(1456)),
      cursorX2: readI16(dv, at(1458)),
      cursorY1: readI16(dv, at(1460)),
      cursorY2: readI16(dv, at(1462)),
      activeChannel: readU8(dv, at(1486)),
    };
  }

  const isV1 = variant === "dso2512g-v1";
  const ch2Enabled = readU8(dv, at(1202)) !== 0;
  return {
    runState: readU8(dv, at(1200)),
    systemState: readU8(dv, at(1201)),
    bufferDepth: readU64(dv, at(1208)),
    timebaseIndex: readU8(dv, at(1220)),
    timebaseNsPerDiv: readU64(dv, at(1224)),
    horizTriggerDelayPs: readI64(dv, at(1232)),
    sampleRateHwHz: readU64(dv, at(1256)) * 100,
    triggerSource: readU8(dv, at(1264)),
    triggerMode: readU8(dv, at(1265)),
    triggerEdge: readU8(dv, at(1266)),
    triggerLevelAdc: readU16(dv, at(1272)),
    ch1: {
      enabled: true,
      vdivIndex: readU8(dv, at(1274)),
      voltScaleUv: readU32(dv, at(1276)),
      zeroVoltPixels: readI32(dv, at(1280)),
      zeroVoltUv: readI64(dv, at(1288)),
      triggerLevelUv: readI64(dv, at(1304)),
      triggerLevelPixels: readI32(dv, at(1312)),
      coupling: readU8(dv, at(1316)),
      probeMode: readU8(dv, at(1317)),
      enabledMeasurements: readU32(dv, at(1320)),
    },
    ch2: {
      enabled: ch2Enabled,
      vdivIndex: readU8(dv, at(1340)),
      voltScaleUv: readU32(dv, at(1344)),
      zeroVoltPixels: readI32(dv, at(1348)),
      zeroVoltUv: readI64(dv, at(1352)),
      triggerLevelUv: readI64(dv, at(1368)),
      triggerLevelPixels: readI32(dv, at(1376)),
      coupling: readU8(dv, at(1380)),
      probeMode: readU8(dv, at(1381)),
      enabledMeasurements: readU32(dv, at(1384)),
    },
    sampleRateMeasHz: readU64(dv, at(1408)) * (isV1 ? 10 : 1),
    preTriggerSamples: readU32(dv, at(1416)),
    postTriggerSamples: readU32(dv, at(1420)),
    displayStartCol: readU16(dv, at(1424)),
    displayEndCol: readU16(dv, at(1426)),
    cursorsXEnable: readU8(dv, at(isV1 ? 1465 : 1469)) !== 0,
    cursorsYEnable: readU8(dv, at(isV1 ? 1466 : 1470)) !== 0,
    cursorX1: readI16(dv, at(isV1 ? 1468 : 1472)),
    cursorX2: readI16(dv, at(isV1 ? 1470 : 1474)),
    cursorY1: readI16(dv, at(isV1 ? 1472 : 1476)),
    cursorY2: readI16(dv, at(isV1 ? 1474 : 1478)),
    activeChannel: readU8(dv, at(isV1 ? 1484 : 1502)),
  };
}

export function oscSettingsToScopeState(
  s: OscSettings,
  ch1Meas: RawMeasurements | null,
  ch2Meas: RawMeasurements | null,
  overrideSampleRateHz?: number,
): ScopeState {
  const chState = (ch: ChannelSettings, meas: RawMeasurements | null): ChannelState => {
    const mult = probeMultiplier(ch.probeMode);
    const vdivBaseUv = ch.voltScaleUv > 0 ? ch.voltScaleUv : (VDIV_BASE_UV[ch.vdivIndex] ?? 1_000_000);
    // zeroVoltUv (+0x4C/+0x8C) is the screen-center offset of 0 V (negative when ground moves down),
    // whereas vOffsetV in zeebench is the physical voltage at screen center (= -zeroVoltUv).
    const rawVOff = -(ch.zeroVoltUv / 1_000_000) * mult;
    return {
      vdivV: (vdivBaseUv / 1_000_000) * mult,
      coupling: couplingLabel(ch.coupling),
      probe: probeLabel(ch.probeMode),
      probeMode: ch.probeMode,
      vOffsetV: rawVOff === 0 ? 0 : rawVOff,
      zeroVoltPixels: ch.zeroVoltPixels,
      measurements: meas ? rawMeasurementsToPhysical(meas, ch.probeMode) : null,
    };
  };

  const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
  const cx1 = clamp01((s.cursorX1 + 150) / 300);
  const cx2 = clamp01((s.cursorX2 + 150) / 300);
  const cy1 = clamp01((s.cursorY1 + ADC_VALUE_MID) / 256);
  const cy2 = clamp01((s.cursorY2 + ADC_VALUE_MID) / 256);

  const trigCh = s.triggerSource === 0 ? s.ch1 : s.ch2;
  // triggerLevelUv (+0x5C/+0x9C) is screen-center-relative (= zeroVoltUv + physical trigger level);
  // subtract zeroVoltUv to obtain the true physical trigger voltage relative to 0 V.
  const triggerLevelV =
    ((trigCh.triggerLevelUv - trigCh.zeroVoltUv) / 1_000_000) * probeMultiplier(trigCh.probeMode);

  return {
    timebaseLabel: timebaseLabel(s.timebaseIndex),
    timebaseNsPerDiv: s.timebaseNsPerDiv,
    sampleRateHz: overrideSampleRateHz ?? (s.sampleRateMeasHz || s.sampleRateHwHz),
    bufferDepth: s.bufferDepth,
    triggerSource: triggerSourceLabel(s.triggerSource),
    triggerMode: triggerModeLabel(s.triggerMode),
    triggerEdge: triggerEdgeLabel(s.triggerEdge),
    triggerLevelV,
    triggerDelayS: s.horizTriggerDelayPs / 1e12,
    ch1: chState(s.ch1, ch1Meas),
    ch2: s.ch2.enabled ? chState(s.ch2, ch2Meas) : null,
    cursorsXEnable: s.cursorsXEnable,
    cursorsYEnable: s.cursorsYEnable,
    cursorX1Frac: cx1,
    cursorX2Frac: cx2,
    cursorY1Frac: cy1,
    cursorY2Frac: cy2,
    activeChannel: s.activeChannel,
  };
}

export function parseScreenshot(
  buf: Uint8Array,
  device: DeviceVariant = "dso3d12",
): ScreenshotPacket {
  if (buf.length < 1740) {
    throw new Error(`Screenshot buffer too short: got ${buf.length} B, expected at least 1740 B`);
  }

  const ch1Min = buf.slice(0, WAVEFORM_PIXELS);
  const ch1Max = buf.slice(WAVEFORM_PIXELS, 2 * WAVEFORM_PIXELS);
  const settings = parseOscSettings(buf, device, SETTINGS_OFFSET);

  let ch2Min: Uint8Array | null = null;
  let ch2Max: Uint8Array | null = null;
  if (settings.ch2.enabled) {
    ch2Min = buf.slice(2 * WAVEFORM_PIXELS, 3 * WAVEFORM_PIXELS);
    ch2Max = buf.slice(3 * WAVEFORM_PIXELS, 4 * WAVEFORM_PIXELS);
  }

  let measCh1Off = 1540;
  let measCh2Off = 1640;
  if (device === "dso2512g-v2") {
    measCh1Off = 1544;
    measCh2Off = 1648;
  } else if (device === "dso2512g-v1") {
    measCh1Off = 1520;
    measCh2Off = 1624;
  }

  const ch1Meas = parseRawMeasurements(buf, measCh1Off);
  const ch2Meas = settings.ch2.enabled ? parseRawMeasurements(buf, measCh2Off) : null;
  const scopeState = oscSettingsToScopeState(settings, ch1Meas, ch2Meas);

  return {
    device,
    ch1Min,
    ch1Max,
    ch2Min,
    ch2Max,
    settings,
    ch1Meas,
    ch2Meas,
    scopeState,
    rawLen: buf.length,
  };
}
