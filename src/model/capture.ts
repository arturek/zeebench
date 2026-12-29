/**
 * Unified capture model, per-capture scale resolution, stats, and CSV/.zwcap conversion.
 */

import type { AsciiCapture } from "../parsers/ascii-dump.ts";
import {
  DEVICE_VARIANT_LABELS,
  type ScopeState,
  type ScreenshotPacket,
} from "../parsers/screenshot.ts";
import {
  HORIZONTAL_DIVS,
  PIXELS_PER_DIV,
  SCREEN_CENTER_ADC,
} from "../parsers/units.ts";
import type { ZwCapRecord, ZwCapWaveform } from "../parsers/zwcap.ts";
import type { ZwDumpCapture } from "../parsers/zwdump.ts";
import type { ZwEnvCapture } from "../parsers/zwenv.ts";
import type { ZwShotImage } from "../parsers/zwshot.ts";

export type CaptureKind =
  | "fpga-dump"
  | "live-envelope"
  | "gallery-screenshot"
  | "sigrok"
  | "ascii-dump"
  | "lcd-screenshot";

export type SampleArray = Uint8Array | Float32Array;

export type WaveformChannel = {
  label?: string;
  /** ADC-code calibration. Legacy captures contain screen-coordinate bytes. */
  calibration?: { voltsPerCode: number; zeroCode: number };
} & (
  | {
      kind: "raw";
      /** Calibrated ADC codes or legacy inverted screen-coordinate bytes (Float32Array when ERES-filtered). */
      samples: SampleArray;
    }
  | {
      kind: "envelope";
      /** Minimum and maximum codes in the stored coordinate system. */
      min: Uint8Array;
      max: Uint8Array;
    });

export interface LcdImageData {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  mode: "raw" | "rle";
}

export type TimeZeroMode = "trigger" | "start";

export function normalizeTimeZeroMode(value: unknown): TimeZeroMode {
  return value === "start" ? "start" : "trigger";
}

export interface CaptureItem {
  id: string;
  kind: CaptureKind;
  title: string;
  createdAt: string;
  deviceModel: string;
  deviceFirmware?: string;
  timing?: { startS: number; stepS: number };
  savedScale?: ManualScale;
  rawBytes: Uint8Array;
  ch1: WaveformChannel | null;
  ch2: WaveformChannel | null;
  /** Optional visible screen slice inside a full-record FPGA dump. */
  visibleRange: { start: number; end: number } | null;
  /** Exact trigger sample index inside the full capture buffer (e.g. ZWDUMP v5). */
  triggerSample?: number | null;
  /** True when captured in Roll mode (no fixed trigger point). */
  rollMode?: boolean;
  /** Optional project / subfolder name (undefined = root / unfiled). */
  project?: string;
  /** Relative path inside the linked gallery folder when synced (e.g. "file.zbs" or "Project/file.zbs"). */
  folderFilename?: string;
  scopeState: ScopeState | null;
  lcd: LcdImageData | null;
}

export interface ManualScale {
  vPerDivCh1: number;
  vPerDivCh2: number;
  vOffCh1: number;
  vOffCh2: number;
  tPerDivMs: number;
}

export const DEFAULT_MANUAL_SCALE: ManualScale = {
  vPerDivCh1: 1.0,
  vPerDivCh2: 1.0,
  vOffCh1: 0.0,
  vOffCh2: 0.0,
  tPerDivMs: 1.0,
};

export interface ResolvedScale {
  vPerDivCh1: number;
  vPerDivCh2: number;
  vOffCh1: number;
  vOffCh2: number;
  tPerDivMs: number;
  fromMetadata: boolean;
  probeCh1: string | null;
  probeCh2: string | null;
  couplingCh1: string | null;
  couplingCh2: string | null;
}

export interface ChannelStats {
  count: number;
  minV: number;
  maxV: number;
  avgV: number;
  rmsV: number;
}

export interface SampleReadout {
  index: number;
  screenByte: number;
  volts: number;
  minVolts?: number;
  maxVolts?: number;
}

/**
 * Sample a waveform channel at unit horizontal coordinate `unitX` in [0, 1].
 */
export function sampleChannelAtUnitX(
  capture: CaptureItem,
  ch: WaveformChannel | null,
  unitX: number,
  useVisibleSlice: boolean,
  vPerDiv: number,
  vOffset: number,
): SampleReadout | null {
  if (!ch) return null;
  const clamped = Math.max(0, Math.min(1, unitX));
  if (ch.kind === "envelope") {
    const n = Math.min(ch.min.length, ch.max.length);
    if (n === 0) return null;
    const idx = Math.round(clamped * (n - 1));
    const mn = ch.min[idx] ?? SCREEN_CENTER_ADC;
    const mx = ch.max[idx] ?? SCREEN_CENTER_ADC;
    const mid = (mn + mx) / 2;
    const vMin = sampleCodeToVolts(ch, mn, vPerDiv, vOffset);
    const vMax = sampleCodeToVolts(ch, mx, vPerDiv, vOffset);
    return {
      index: idx,
      screenByte: sampleCodeToScreenByte(ch, mid),
      volts: sampleCodeToVolts(ch, mid, vPerDiv, vOffset),
      minVolts: Math.min(vMin, vMax),
      maxVolts: Math.max(vMin, vMax),
    };
  }
  const slice =
    useVisibleSlice && capture.visibleRange
      ? ch.samples.subarray(capture.visibleRange.start, capture.visibleRange.end)
      : ch.samples;
  if (slice.length === 0) return null;
  const idx = Math.round(clamped * (slice.length - 1));
  const raw = slice[idx] ?? SCREEN_CENTER_ADC;
  return { index: idx, screenByte: sampleCodeToScreenByte(ch, raw), volts: sampleCodeToVolts(ch, raw, vPerDiv, vOffset) };
}

export function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `cap_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Convert a screen-coordinate ADC byte (0 = top/positive, 127 = center, 255 = bottom)
 * into volts using the active channel's V/div and V/offset.
 */
export function screenByteToVolts(screenByte: number, vPerDiv: number, vOffset: number): number {
  return vOffset + ((SCREEN_CENTER_ADC - screenByte) * vPerDiv) / PIXELS_PER_DIV;
}

export function sampleCodeToVolts(ch: WaveformChannel, code: number, vPerDiv: number, vOffset: number): number {
  const c = ch.calibration;
  return c ? (code - c.zeroCode) * c.voltsPerCode : screenByteToVolts(code, vPerDiv, vOffset);
}

function sampleCodeToScreenByte(ch: WaveformChannel, code: number): number {
  return ch.calibration ? 255 - code : code;
}

const screenChannels = new WeakMap<WaveformChannel, WaveformChannel>();

/** Project ADC codes to screen coordinates without changing the saved samples. */
export function toScreenChannel(ch: WaveformChannel): WaveformChannel {
  if (!ch.calibration) return ch;
  const existing = screenChannels.get(ch);
  if (existing) return existing;
  const invert = (codes: SampleArray): SampleArray =>
    codes instanceof Float32Array
      ? codes.map((code) => sampleCodeToScreenByte(ch, code))
      : codes.map((code) => sampleCodeToScreenByte(ch, code));
  const screen: WaveformChannel = ch.kind === "raw"
    ? { kind: "raw", samples: invert(ch.samples) }
    : { kind: "envelope", min: invert(ch.max) as Uint8Array, max: invert(ch.min) as Uint8Array };
  screenChannels.set(ch, screen);
  return screen;
}

export function captureZeroOffsetPx(ch: WaveformChannel | null | undefined): number | null {
  if (!ch) return null;
  return ch.calibration ? SCREEN_CENTER_ADC - sampleCodeToScreenByte(ch, ch.calibration.zeroCode) : 0;
}

export function captureTimeSpanS(capture: CaptureItem | null, scale: Pick<ResolvedScale, "tPerDivMs">): number {
  return capture?.timing
    ? Math.max(0, getSampleCount(capture) - 1) * capture.timing.stepS
    : (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;
}

export function captureTimeAtUnitX(
  capture: CaptureItem | null,
  scale: Pick<ResolvedScale, "tPerDivMs">,
  unitX: number,
  timeZeroUnitX?: number | null,
): number {
  const spanS = captureTimeSpanS(capture, scale);
  if (timeZeroUnitX != null && Number.isFinite(timeZeroUnitX)) {
    const t = (unitX - timeZeroUnitX) * spanS;
    return Math.abs(t) <= spanS * 1e-12 ? 0 : t;
  }
  return (capture?.timing?.startS ?? 0) + unitX * spanS;
}

/**
 * Compute the trigger position in unit horizontal coordinates [0..1] (may fall
 * outside [0..1] when trigger is outside the visible window or screen), or null
 * when the capture has no trigger timing metadata (e.g. Roll mode or ASCII dump).
 */
export function captureTriggerUnitX(
  capture: CaptureItem | null,
  scale: Pick<ResolvedScale, "tPerDivMs">,
  useVisibleSlice: boolean,
): number | null {
  if (!capture || capture.kind === "lcd-screenshot" || capture.rollMode) {
    return null;
  }
  if (capture.triggerSample != null && Number.isFinite(capture.triggerSample)) {
    if (useVisibleSlice && capture.visibleRange) {
      const len = capture.visibleRange.end - capture.visibleRange.start;
      return len > 1 ? (capture.triggerSample - capture.visibleRange.start) / (len - 1) : 0.5;
    }
    const totalLen = getSampleCount(capture);
    return totalLen > 1 ? capture.triggerSample / (totalLen - 1) : 0.5;
  }
  if (capture.scopeState != null) {
    const spanS = captureTimeSpanS(capture, scale);
    if (spanS <= 0 || !Number.isFinite(spanS)) return null;
    return 0.5 + capture.scopeState.triggerDelayS / spanS;
  }
  if (capture.timing != null && capture.timing.startS < 0) {
    const spanS = captureTimeSpanS(capture, scale);
    if (spanS <= 0 || !Number.isFinite(spanS)) return null;
    return -capture.timing.startS / spanS;
  }
  return null;
}

export function resolveTimeZeroUnitX(
  capture: CaptureItem | null,
  scale: Pick<ResolvedScale, "tPerDivMs">,
  useVisibleSlice: boolean,
  mode: TimeZeroMode,
): number | null {
  if (mode === "start") return 0;
  return captureTriggerUnitX(capture, scale, useVisibleSlice);
}

/**
 * Resolve the active scale for a capture without ever mutating manual scales.
 */
export function resolveCaptureScale(
  capture: CaptureItem | null,
  manual: ManualScale,
): ResolvedScale {
  manual = capture?.savedScale ?? manual;
  const s = capture?.scopeState ?? null;
  if (!s) {
    const c1 = capture?.ch1?.calibration;
    const c2 = capture?.ch2?.calibration;
    const spanS = captureTimeSpanS(capture, manual);
    return {
      ...manual,
      vPerDivCh1: c1 ? c1.voltsPerCode * PIXELS_PER_DIV : manual.vPerDivCh1,
      vPerDivCh2: c2 ? c2.voltsPerCode * PIXELS_PER_DIV : manual.vPerDivCh2,
      vOffCh1: c1 ? (128 - c1.zeroCode) * c1.voltsPerCode : manual.vOffCh1,
      vOffCh2: c2 ? (128 - c2.zeroCode) * c2.voltsPerCode : manual.vOffCh2,
      tPerDivMs: spanS > 0 ? spanS * 1000 / HORIZONTAL_DIVS : manual.tPerDivMs,
      fromMetadata: Boolean(c1 || c2 || capture?.timing || capture?.savedScale),
      probeCh1: null,
      probeCh2: null,
      couplingCh1: null,
      couplingCh2: null,
    };
  }

  const tPerDivMs =
    s.timebaseNsPerDiv > 0 ? s.timebaseNsPerDiv / 1_000_000 : manual.tPerDivMs;

  return {
    vPerDivCh1: s.ch1 && s.ch1.vdivV > 0 ? s.ch1.vdivV : manual.vPerDivCh1,
    vPerDivCh2: s.ch2 && s.ch2.vdivV > 0 ? s.ch2.vdivV : manual.vPerDivCh2,
    vOffCh1: s.ch1 ? s.ch1.vOffsetV : manual.vOffCh1,
    vOffCh2: s.ch2 ? s.ch2.vOffsetV : manual.vOffCh2,
    tPerDivMs,
    fromMetadata: true,
    probeCh1: s.ch1?.probe ?? null,
    probeCh2: s.ch2?.probe ?? null,
    couplingCh1: s.ch1?.coupling ?? null,
    couplingCh2: s.ch2?.coupling ?? null,
  };
}

export function getSampleCount(capture: CaptureItem): number {
  const len = (ch: WaveformChannel | null): number => {
    if (!ch) return 0;
    return ch.kind === "raw" ? ch.samples.length : ch.min.length;
  };
  return Math.max(len(capture.ch1), len(capture.ch2));
}

export function computeChannelStats(
  ch: WaveformChannel | null,
  vPerDiv: number,
  vOffset: number,
): ChannelStats | null {
  if (!ch) return null;
  if (ch.kind === "raw") {
    if (ch.samples.length === 0) return null;
    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    let sumV = 0;
    let sumSqV = 0;
    for (let i = 0; i < ch.samples.length; i++) {
      const v = sampleCodeToVolts(ch, ch.samples[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      sumV += v;
      sumSqV += v * v;
    }
    const count = ch.samples.length;
    return { count, minV, maxV, avgV: sumV / count, rmsV: Math.sqrt(sumSqV / count) };
  }
  const n = Math.min(ch.min.length, ch.max.length);
  if (n === 0) return null;
  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  let sumV = 0;
  let sumSqV = 0;
  for (let i = 0; i < n; i++) {
    const v1 = sampleCodeToVolts(ch, ch.min[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
    const v2 = sampleCodeToVolts(ch, ch.max[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
    const lo = Math.min(v1, v2);
    const hi = Math.max(v1, v2);
    if (lo < minV) minV = lo;
    if (hi > maxV) maxV = hi;
    if (!ch.calibration) {
      const mid = (v1 + v2) / 2;
      sumV += mid;
      sumSqV += mid * mid;
    }
  }
  return {
    count: n,
    minV,
    maxV,
    avgV: ch.calibration ? NaN : sumV / n,
    rmsV: ch.calibration ? NaN : Math.sqrt(sumSqV / n),
  };
}

// ── Builders from parsed formats ───────────────────────────────────────────

export function captureFromZwShot(
  image: ZwShotImage,
  rawBytes: Uint8Array,
  title = "LCD Screenshot",
): CaptureItem {
  return {
    id: makeId(),
    kind: "lcd-screenshot",
    title,
    createdAt: new Date().toISOString(),
    deviceModel: "DSO3D12",
    rawBytes: rawBytes.slice(),
    ch1: null,
    ch2: null,
    visibleRange: null,
    scopeState: null,
    lcd: {
      width: image.width,
      height: image.height,
      rgba: image.rgba,
      mode: image.mode,
    },
  };
}

export function captureFromZwDump(
  dump: ZwDumpCapture,
  rawBytes: Uint8Array,
  title?: string,
  fixedId?: string,
): CaptureItem {
  const ch1Len = dump.screenCh1.length;
  let visibleRange: { start: number; end: number } | null = null;
  if (dump.full && dump.visibleSamples > 0 && ch1Len > 0) {
    const start = Math.max(0, Math.min(dump.visibleOffset, ch1Len - 1));
    const end = Math.min(ch1Len, start + dump.visibleSamples);
    if (end > start && (start > 0 || end < ch1Len)) {
      visibleRange = { start, end };
    }
  }
  return {
    id: fixedId ?? makeId(),
    kind: "fpga-dump",
    title: title ?? `FPGA ${dump.scopeState.timebaseLabel}/div`,
    createdAt: new Date().toISOString(),
    deviceModel: "DSO3D12",
    rawBytes: rawBytes.slice(),
    ch1: { kind: "raw", samples: dump.screenCh1 },
    ch2: dump.screenCh2 ? { kind: "raw", samples: dump.screenCh2 } : null,
    visibleRange,
    triggerSample: dump.triggerSample,
    scopeState: dump.scopeState,
    lcd: null,
  };
}

export function captureFromZwEnv(
  env: ZwEnvCapture,
  rawBytes: Uint8Array,
  title?: string,
  fixedId?: string,
): CaptureItem {
  return {
    id: fixedId ?? makeId(),
    kind: "live-envelope",
    title: title ?? `Live ${env.scopeState.timebaseLabel}/div`,
    createdAt: new Date().toISOString(),
    deviceModel: "DSO3D12",
    rawBytes: rawBytes.slice(),
    ch1: { kind: "envelope", min: env.ch1Min, max: env.ch1Max },
    ch2:
      env.ch2Min && env.ch2Max
        ? { kind: "envelope", min: env.ch2Min, max: env.ch2Max }
        : null,
    visibleRange: null,
    rollMode: env.roll,
    scopeState: env.scopeState,
    lcd: null,
  };
}

export function captureFromScreenshotPacket(
  packet: ScreenshotPacket,
  rawBytes: Uint8Array,
  title?: string,
): CaptureItem {
  return {
    id: makeId(),
    kind: "gallery-screenshot",
    title: title ?? `Gallery ${packet.scopeState.timebaseLabel}/div`,
    createdAt: new Date().toISOString(),
    deviceModel: DEVICE_VARIANT_LABELS[packet.device],
    rawBytes: rawBytes.slice(),
    ch1: { kind: "envelope", min: packet.ch1Min, max: packet.ch1Max },
    ch2:
      packet.ch2Min && packet.ch2Max
        ? { kind: "envelope", min: packet.ch2Min, max: packet.ch2Max }
        : null,
    visibleRange: null,
    scopeState: packet.scopeState,
    lcd: null,
  };
}

export function captureFromAscii(
  ascii: AsciiCapture,
  rawBytes: Uint8Array,
  title?: string,
): CaptureItem {
  return {
    id: makeId(),
    kind: "ascii-dump",
    title: title ?? `ASCII Dump (${ascii.ch1.length} pts)`,
    createdAt: new Date().toISOString(),
    deviceModel: "DSO3D12",
    rawBytes: rawBytes.slice(),
    ch1: { kind: "raw", samples: ascii.ch1 },
    ch2: ascii.ch2 ? { kind: "raw", samples: ascii.ch2 } : null,
    visibleRange: null,
    scopeState: null,
    lcd: null,
  };
}

export function captureFromZwCapRecord(rec: ZwCapRecord, index: number): CaptureItem {
  let ch1: WaveformChannel | null = null;
  let ch2: WaveformChannel | null = null;

  for (const w of rec.waveforms) {
    const channel: WaveformChannel =
      w.kind === "raw"
        ? { kind: "raw", samples: w.samples }
        : { kind: "envelope", min: w.minCounts, max: w.maxCounts };
    if (w.channel === 1) ch1 = channel;
    else ch2 = channel;
  }

  const kind: CaptureKind =
    rec.sourceFormat === "ScreenshotBinary"
      ? "gallery-screenshot"
      : rec.scopeState
        ? "fpga-dump"
        : "ascii-dump";

  return {
    id: makeId(),
    kind,
    title: rec.scopeState
      ? `Import #${index + 1} (${rec.scopeState.timebaseLabel}/div)`
      : `Import #${index + 1}`,
    createdAt: rec.capturedAt ?? new Date().toISOString(),
    deviceModel: rec.deviceModel ?? "DSO3D12",
    rawBytes: rec.rawPayload,
    ch1,
    ch2,
    visibleRange: null,
    scopeState: rec.scopeState,
    lcd: null,
  };
}

export function capturesToZwCapRecords(captures: readonly CaptureItem[]): ZwCapRecord[] {
  const out: ZwCapRecord[] = [];
  for (const cap of captures) {
    if (cap.kind === "lcd-screenshot" || cap.timing || !cap.ch1) continue;
    const waveforms: ZwCapWaveform[] = [];
    const pushChannel = (ch: WaveformChannel, num: 1 | 2): void => {
      if (ch.kind === "raw") {
        const rawBytes =
          ch.samples instanceof Uint8Array
            ? ch.samples
            : Uint8Array.from(ch.samples, (v) => Math.max(0, Math.min(255, Math.round(v))));
        waveforms.push({
          kind: "raw",
          channel: num,
          samples: rawBytes,
          sampleIntervalS:
            cap.scopeState && cap.scopeState.sampleRateHz > 0
              ? 1 / cap.scopeState.sampleRateHz
              : null,
          voltsPerCount: null,
        });
      } else {
        waveforms.push({
          kind: "envelope",
          channel: num,
          minCounts: ch.min,
          maxCounts: ch.max,
          timePerPixelS:
            cap.scopeState && cap.scopeState.timebaseNsPerDiv > 0
              ? cap.scopeState.timebaseNsPerDiv / PIXELS_PER_DIV / 1e9
              : null,
          voltsPerPixel: null,
          zeroPixel: null,
        });
      }
    };
    pushChannel(cap.ch1, 1);
    if (cap.ch2) pushChannel(cap.ch2, 2);

    out.push({
      schemaVersion: 2,
      sourceFormat:
        cap.kind === "gallery-screenshot" || cap.kind === "live-envelope"
          ? "ScreenshotBinary"
          : "HiddenAsciiDump",
      deviceModel: cap.deviceModel,
      capturedAt: cap.createdAt,
      rawPayload: cap.rawBytes,
      scopeState: cap.scopeState,
      waveforms,
    });
  }
  return out;
}

export function exportCaptureCsv(
  capture: CaptureItem,
  scale: ResolvedScale,
  mathTraces: readonly { csvColumn: string; samples: Float32Array }[] = [],
  timeZeroUnitX?: number | null,
): string {
  const n = getSampleCount(capture);
  if (!n) return "";

  const channels = [
    { name: "ch1", ch: capture.ch1, div: scale.vPerDivCh1, offset: scale.vOffCh1 },
    { name: "ch2", ch: capture.ch2, div: scale.vPerDivCh2, offset: scale.vOffCh2 },
  ];
  const math = mathTraces.filter((m) => m.samples.length === n);
  const headers = channels.flatMap(({ name, ch }) => {
    if (!ch) return [];
    return ch.kind === "raw" ? [name + "_V"] : [name + "_min_V", name + "_max_V"];
  });
  const lines = [["index", "time_s", ...headers, ...math.map((m) => m.csvColumn)].join(",")];
  const spanS = captureTimeSpanS(capture, scale);
  const dt = capture.timing?.stepS ?? (n > 1 ? spanS / (n - 1) : 0);
  const startS =
    timeZeroUnitX != null && Number.isFinite(timeZeroUnitX)
      ? -timeZeroUnitX * spanS
      : (capture.timing?.startS ?? 0);
  for (let i = 0; i < n; i++) {
    const rawT = startS + i * dt;
    const t = Math.abs(rawT) <= 1e-18 ? 0 : rawT;
    const row = [String(i), t.toExponential(6)];
    for (const { ch, div, offset } of channels) {
      if (!ch) continue;
      if (ch.kind === "raw") {
        row.push(sampleCodeToVolts(ch, ch.samples[i] ?? SCREEN_CENTER_ADC, div, offset).toFixed(6));
      } else {
        const a = sampleCodeToVolts(ch, ch.min[i] ?? SCREEN_CENTER_ADC, div, offset);
        const b = sampleCodeToVolts(ch, ch.max[i] ?? SCREEN_CENTER_ADC, div, offset);
        row.push(Math.min(a, b).toFixed(6), Math.max(a, b).toFixed(6));
      }
    }
    for (const trace of math) row.push((trace.samples[i] ?? 0).toFixed(6));
    lines.push(row.join(","));
  }
  return lines.join("\n") + "\n";
}
