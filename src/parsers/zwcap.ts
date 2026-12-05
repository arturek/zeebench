/**
 * `.zwcap` CBOR container format — fully interoperable with wm-tools (`dso-parser`).
 *
 * File layout:
 *   Bytes 0..7 : Magic header "ZWCAP\x00\x01\x00"
 *   Bytes 8..  : CBOR-encoded CaptureRecord[]
 */

import { decode, encode } from "cborg";
import { bytesEqual } from "../protocol/bytes.ts";
import type { ChannelMeasurements, ChannelState, ScopeState } from "./screenshot.ts";
import { ADC_VALUE_MAX } from "./units.ts";

export const ZWCAP_MAGIC = new Uint8Array([0x5a, 0x57, 0x43, 0x41, 0x50, 0x00, 0x01, 0x00]);

export type ZwCapSourceFormat = "HiddenAsciiDump" | "ScreenshotBinary";

export type ZwCapWaveform =
  | {
      kind: "raw";
      channel: 1 | 2;
      /** Screen-coordinate samples (0 = top/positive, 255 = bottom/negative). */
      samples: Uint8Array;
      sampleIntervalS: number | null;
      voltsPerCount: number | null;
    }
  | {
      kind: "envelope";
      channel: 1 | 2;
      minCounts: Uint8Array;
      maxCounts: Uint8Array;
      timePerPixelS: number | null;
      voltsPerPixel: number | null;
      zeroPixel: number | null;
    };

export interface ZwCapRecord {
  schemaVersion: number;
  sourceFormat: ZwCapSourceFormat;
  deviceModel: string | null;
  capturedAt: string | null;
  rawPayload: Uint8Array;
  scopeState: ScopeState | null;
  waveforms: ZwCapWaveform[];
}

export function isZwCap(data: Uint8Array): boolean {
  return data.length >= ZWCAP_MAGIC.length && bytesEqual(data.subarray(0, 8), ZWCAP_MAGIC);
}

// ── CBOR wire mapping (matches Rust serde/ciborium representation) ─────────

interface WireChannelMeasurements {
  freq_hz: number;
  period_s: number;
  pk_pk_v: number;
  amplitude_v: number;
  max_v: number;
  min_v: number;
  top_v: number;
  base_v: number;
  avg_v: number;
  rms_v: number;
  pos_width_s: number;
  neg_width_s: number;
  pos_duty_pct: number;
  neg_duty_pct: number;
}

interface WireChannelState {
  vdiv_v: number;
  coupling: string;
  probe: string;
  v_offset_v: number;
  measurements: WireChannelMeasurements | null;
}

interface WireScopeState {
  timebase_label: string;
  timebase_ns_per_div: number;
  sample_rate_hz: number;
  buffer_depth: number;
  trigger_source: string;
  trigger_mode: string;
  trigger_edge: string;
  trigger_level_v: number;
  trigger_delay_s: number;
  ch1: WireChannelState | null;
  ch2: WireChannelState | null;
  cursors_x_enable: boolean;
  cursors_y_enable: boolean;
  cursor_x1_frac: number;
  cursor_x2_frac: number;
  cursor_y1_frac: number;
  cursor_y2_frac: number;
  active_channel?: number;
}

type WireWaveform =
  | {
      RawSamples: {
        channel: number;
        counts: number[];
        sample_interval_s: number | null;
        volts_per_count: number | null;
      };
    }
  | {
      DisplayEnvelope: {
        channel: number;
        min_counts: number[] | Uint8Array;
        max_counts: number[] | Uint8Array;
        time_per_pixel_s: number | null;
        volts_per_pixel: number | null;
        zero_pixel: number | null;
      };
    };

interface WireCaptureRecord {
  schema_version: number;
  source_format: ZwCapSourceFormat;
  device_model: string | null;
  captured_at: string | null;
  raw_payload: number[] | Uint8Array;
  scope_state: WireScopeState | null;
  waveforms: WireWaveform[];
}

function toBytes(input: number[] | Uint8Array | undefined): Uint8Array {
  if (!input) return new Uint8Array(0);
  if (input instanceof Uint8Array) return input.slice();
  const out = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) {
    out[i] = Math.max(0, Math.min(255, input[i] ?? 0));
  }
  return out;
}

function parseProbeModeFromLabel(probe: string): number {
  if (probe.includes("100")) return 2;
  if (probe.includes("10")) return 1;
  return 0;
}

function wireToMeas(m: WireChannelMeasurements | null | undefined): ChannelMeasurements | null {
  if (!m) return null;
  return {
    freqHz: m.freq_hz,
    periodS: m.period_s,
    pkPkV: m.pk_pk_v,
    amplitudeV: m.amplitude_v,
    maxV: m.max_v,
    minV: m.min_v,
    topV: m.top_v,
    baseV: m.base_v,
    avgV: m.avg_v,
    rmsV: m.rms_v,
    posWidthS: m.pos_width_s,
    negWidthS: m.neg_width_s,
    posDutyPct: m.pos_duty_pct,
    negDutyPct: m.neg_duty_pct,
  };
}

function measToWire(m: ChannelMeasurements | null): WireChannelMeasurements | null {
  if (!m) return null;
  return {
    freq_hz: m.freqHz,
    period_s: m.periodS,
    pk_pk_v: m.pkPkV,
    amplitude_v: m.amplitudeV,
    max_v: m.maxV,
    min_v: m.minV,
    top_v: m.topV,
    base_v: m.baseV,
    avg_v: m.avgV,
    rms_v: m.rmsV,
    pos_width_s: m.posWidthS,
    neg_width_s: m.negWidthS,
    pos_duty_pct: m.posDutyPct,
    neg_duty_pct: m.negDutyPct,
  };
}

function wireToChState(c: WireChannelState | null | undefined): ChannelState | null {
  if (!c) return null;
  return {
    vdivV: c.vdiv_v,
    coupling: c.coupling,
    probe: c.probe,
    probeMode: parseProbeModeFromLabel(c.probe),
    vOffsetV: c.v_offset_v,
    zeroVoltPixels: 0,
    measurements: wireToMeas(c.measurements),
  };
}

function chStateToWire(c: ChannelState | null): WireChannelState | null {
  if (!c) return null;
  return {
    vdiv_v: c.vdivV,
    coupling: c.coupling,
    probe: c.probe,
    v_offset_v: c.vOffsetV,
    measurements: measToWire(c.measurements),
  };
}

function wireToScopeState(s: WireScopeState | null | undefined): ScopeState | null {
  if (!s) return null;
  return {
    timebaseLabel: s.timebase_label,
    timebaseNsPerDiv: s.timebase_ns_per_div,
    sampleRateHz: s.sample_rate_hz,
    bufferDepth: s.buffer_depth,
    triggerSource: s.trigger_source,
    triggerMode: s.trigger_mode,
    triggerEdge: s.trigger_edge,
    triggerLevelV: s.trigger_level_v,
    triggerDelayS: s.trigger_delay_s,
    ch1: wireToChState(s.ch1),
    ch2: wireToChState(s.ch2),
    cursorsXEnable: s.cursors_x_enable,
    cursorsYEnable: s.cursors_y_enable,
    cursorX1Frac: s.cursor_x1_frac,
    cursorX2Frac: s.cursor_x2_frac,
    cursorY1Frac: s.cursor_y1_frac,
    cursorY2Frac: s.cursor_y2_frac,
    activeChannel: s.active_channel ?? 0,
  };
}

function scopeStateToWire(s: ScopeState | null): WireScopeState | null {
  if (!s) return null;
  return {
    timebase_label: s.timebaseLabel,
    timebase_ns_per_div: s.timebaseNsPerDiv,
    sample_rate_hz: s.sampleRateHz,
    buffer_depth: s.bufferDepth,
    trigger_source: s.triggerSource,
    trigger_mode: s.triggerMode,
    trigger_edge: s.triggerEdge,
    trigger_level_v: s.triggerLevelV,
    trigger_delay_s: s.triggerDelayS,
    ch1: chStateToWire(s.ch1),
    ch2: chStateToWire(s.ch2),
    cursors_x_enable: s.cursorsXEnable,
    cursors_y_enable: s.cursorsYEnable,
    cursor_x1_frac: s.cursorX1Frac,
    cursor_x2_frac: s.cursorX2Frac,
    cursor_y1_frac: s.cursorY1Frac,
    cursor_y2_frac: s.cursorY2Frac,
    active_channel: s.activeChannel,
  };
}

export function serializeZwCap(records: readonly ZwCapRecord[]): Uint8Array {
  const wire: WireCaptureRecord[] = records.map((rec) => ({
    schema_version: rec.schemaVersion,
    source_format: rec.sourceFormat,
    device_model: rec.deviceModel,
    captured_at: rec.capturedAt,
    raw_payload: Array.from(rec.rawPayload),
    scope_state: scopeStateToWire(rec.scopeState),
    waveforms: rec.waveforms.map((w): WireWaveform => {
      if (w.kind === "raw") {
        return {
          RawSamples: {
            channel: w.channel,
            counts: Array.from(w.samples),
            sample_interval_s: w.sampleIntervalS,
            volts_per_count: w.voltsPerCount,
          },
        };
      }
      return {
        DisplayEnvelope: {
          channel: w.channel,
          min_counts: Array.from(w.minCounts),
          max_counts: Array.from(w.maxCounts),
          time_per_pixel_s: w.timePerPixelS,
          volts_per_pixel: w.voltsPerPixel,
          zero_pixel: w.zeroPixel,
        },
      };
    }),
  }));

  const encoded = encode(wire);
  const out = new Uint8Array(ZWCAP_MAGIC.length + encoded.length);
  out.set(ZWCAP_MAGIC, 0);
  out.set(encoded, ZWCAP_MAGIC.length);
  return out;
}

export function deserializeZwCap(data: Uint8Array): ZwCapRecord[] {
  if (!isZwCap(data)) {
    throw new Error("Not a valid .zwcap file (bad magic header)");
  }
  const decoded = decode(data.subarray(ZWCAP_MAGIC.length)) as unknown;
  if (!Array.isArray(decoded)) {
    throw new Error("Invalid .zwcap CBOR root (expected array of records)");
  }

  return (decoded as WireCaptureRecord[]).map((rec) => {
    const schemaVersion = rec.schema_version ?? 1;
    const legacyAsciiCh1 = schemaVersion <= 1 && rec.source_format === "HiddenAsciiDump";

    const waveforms: ZwCapWaveform[] = (rec.waveforms ?? []).map((w) => {
      if ("RawSamples" in w) {
        const ch = w.RawSamples.channel === 2 ? 2 : 1;
        const samples = toBytes(w.RawSamples.counts);
        if (legacyAsciiCh1 && ch === 1) {
          for (let i = 0; i < samples.length; i++) {
            samples[i] = ADC_VALUE_MAX - (samples[i] ?? 0);
          }
        }
        return {
          kind: "raw",
          channel: ch,
          samples,
          sampleIntervalS: w.RawSamples.sample_interval_s ?? null,
          voltsPerCount: w.RawSamples.volts_per_count ?? null,
        };
      }
      const env = w.DisplayEnvelope;
      return {
        kind: "envelope",
        channel: env.channel === 2 ? 2 : 1,
        minCounts: toBytes(env.min_counts),
        maxCounts: toBytes(env.max_counts),
        timePerPixelS: env.time_per_pixel_s ?? null,
        voltsPerPixel: env.volts_per_pixel ?? null,
        zeroPixel: env.zero_pixel ?? null,
      };
    });

    return {
      schemaVersion: 2,
      sourceFormat: rec.source_format ?? "HiddenAsciiDump",
      deviceModel: rec.device_model ?? null,
      capturedAt: rec.captured_at ?? null,
      rawPayload: toBytes(rec.raw_payload),
      scopeState: wireToScopeState(rec.scope_state),
      waveforms,
    };
  });
}
