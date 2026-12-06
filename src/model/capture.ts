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
  | "ascii-dump"
  | "lcd-screenshot";

export type WaveformChannel =
  | {
      kind: "raw";
      /** Screen-coordinate samples (0 = top/positive, 127 = 0V center, 255 = bottom/negative). */
      samples: Uint8Array;
    }
  | {
      kind: "envelope";
      /** Screen-coordinate per-pixel min/max arrays (300 px). */
      min: Uint8Array;
      max: Uint8Array;
    };

export interface LcdImageData {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  mode: "raw" | "rle";
}

export interface CaptureItem {
  id: string;
  kind: CaptureKind;
  title: string;
  createdAt: string;
  deviceModel: string;
  rawBytes: Uint8Array;
  ch1: WaveformChannel | null;
  ch2: WaveformChannel | null;
  /** Optional visible screen slice inside a full-record FPGA dump. */
  visibleRange: { start: number; end: number } | null;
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
}

export interface SampleReadout {
  index: number;
  screenByte: number;
  volts: number;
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
    return { index: idx, screenByte: mid, volts: screenByteToVolts(mid, vPerDiv, vOffset) };
  }
  const slice =
    useVisibleSlice && capture.visibleRange
      ? ch.samples.subarray(capture.visibleRange.start, capture.visibleRange.end)
      : ch.samples;
  if (slice.length === 0) return null;
  const idx = Math.round(clamped * (slice.length - 1));
  const raw = slice[idx] ?? SCREEN_CENTER_ADC;
  return { index: idx, screenByte: raw, volts: screenByteToVolts(raw, vPerDiv, vOffset) };
}

function makeId(): string {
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

/**
 * Resolve the active scale for a capture without ever mutating manual scales.
 */
export function resolveCaptureScale(
  capture: CaptureItem | null,
  manual: ManualScale,
): ResolvedScale {
  const s = capture?.scopeState ?? null;
  if (!s) {
    return {
      ...manual,
      fromMetadata: false,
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
    for (let i = 0; i < ch.samples.length; i++) {
      const v = screenByteToVolts(ch.samples[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      sumV += v;
    }
    return { count: ch.samples.length, minV, maxV, avgV: sumV / ch.samples.length };
  }
  const n = Math.min(ch.min.length, ch.max.length);
  if (n === 0) return null;
  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  let sumV = 0;
  for (let i = 0; i < n; i++) {
    const v1 = screenByteToVolts(ch.min[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
    const v2 = screenByteToVolts(ch.max[i] ?? SCREEN_CENTER_ADC, vPerDiv, vOffset);
    const lo = Math.min(v1, v2);
    const hi = Math.max(v1, v2);
    if (lo < minV) minV = lo;
    if (hi > maxV) maxV = hi;
    sumV += (v1 + v2) / 2;
  }
  return { count: n, minV, maxV, avgV: sumV / n };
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
    if (cap.kind === "lcd-screenshot" || !cap.ch1) continue;
    const waveforms: ZwCapWaveform[] = [];
    const pushChannel = (ch: WaveformChannel, num: 1 | 2): void => {
      if (ch.kind === "raw") {
        waveforms.push({
          kind: "raw",
          channel: num,
          samples: ch.samples,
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
): string {
  const n = getSampleCount(capture);
  if (n === 0 || !capture.ch1) {
    return "";
  }
  const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;
  const dt = n > 1 ? totalTimeS / (n - 1) : 0;
  const activeMath = mathTraces.filter((m) => m.samples.length === n);
  const mathHeader = activeMath.map((m) => `,${m.csvColumn}`).join("");

  if (capture.ch1.kind === "envelope") {
    const hasCh2 = capture.ch2?.kind === "envelope";
    const lines: string[] = [
      (hasCh2
        ? "index,time_s,ch1_min_V,ch1_max_V,ch2_min_V,ch2_max_V"
        : "index,time_s,ch1_min_V,ch1_max_V") + mathHeader,
    ];
    for (let i = 0; i < n; i++) {
      const t = (i * dt).toExponential(6);
      const c1Lo = screenByteToVolts(
        capture.ch1.max[i] ?? SCREEN_CENTER_ADC,
        scale.vPerDivCh1,
        scale.vOffCh1,
      );
      const c1Hi = screenByteToVolts(
        capture.ch1.min[i] ?? SCREEN_CENTER_ADC,
        scale.vPerDivCh1,
        scale.vOffCh1,
      );
      const mSuffix = activeMath.map((m) => `,${(m.samples[i] ?? 0).toFixed(6)}`).join("");
      if (hasCh2 && capture.ch2?.kind === "envelope") {
        const c2Lo = screenByteToVolts(
          capture.ch2.max[i] ?? SCREEN_CENTER_ADC,
          scale.vPerDivCh2,
          scale.vOffCh2,
        );
        const c2Hi = screenByteToVolts(
          capture.ch2.min[i] ?? SCREEN_CENTER_ADC,
          scale.vPerDivCh2,
          scale.vOffCh2,
        );
        lines.push(
          `${i},${t},${c1Lo.toFixed(6)},${c1Hi.toFixed(6)},${c2Lo.toFixed(6)},${c2Hi.toFixed(6)}${mSuffix}`,
        );
      } else {
        lines.push(`${i},${t},${c1Lo.toFixed(6)},${c1Hi.toFixed(6)}${mSuffix}`);
      }
    }
    return lines.join("\n") + "\n";
  }

  const hasCh2 = capture.ch2?.kind === "raw";
  const lines: string[] = [(hasCh2 ? "index,time_s,ch1_V,ch2_V" : "index,time_s,ch1_V") + mathHeader];
  for (let i = 0; i < n; i++) {
    const t = (i * dt).toExponential(6);
    const v1 = screenByteToVolts(
      capture.ch1.samples[i] ?? SCREEN_CENTER_ADC,
      scale.vPerDivCh1,
      scale.vOffCh1,
    );
    const mSuffix = activeMath.map((m) => `,${(m.samples[i] ?? 0).toFixed(6)}`).join("");
    if (hasCh2 && capture.ch2?.kind === "raw") {
      const v2 = screenByteToVolts(
        capture.ch2.samples[i] ?? SCREEN_CENTER_ADC,
        scale.vPerDivCh2,
        scale.vOffCh2,
      );
      lines.push(`${i},${t},${v1.toFixed(6)},${v2.toFixed(6)}${mSuffix}`);
    } else {
      lines.push(`${i},${t},${v1.toFixed(6)}${mSuffix}`);
    }
  }
  return lines.join("\n") + "\n";
}
