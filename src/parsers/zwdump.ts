/**
 * Parser for ZeeTweak 5.x ZWDUMP FPGA waveform capture containers (v3-v5, 128-byte header).
 *
 * Supports RAW (encoding=0) and 1000-sample block codec (encoding=1: mode 0 raw,
 * mode 1 4-bit zigzag delta with 0xF + 8-bit escape), verifies all 5 IEEE CRC-32
 * checksums, and parses the appended DSO3D12 settings (340 B) and CH1/CH2
 * measurements (2 x 100 B).
 */

import { asciiMatches } from "../protocol/bytes.ts";
import { crc32 } from "../protocol/crc.ts";
import {
  oscSettingsToScopeState,
  parseOscSettings,
  parseRawMeasurements,
  type OscSettings,
  type RawMeasurements,
  type ScopeState,
} from "./screenshot.ts";
import { ADC_VALUE_MAX } from "./units.ts";

export const ZWDUMP_HEADER_LEN = 128;
export const ZWDUMP_SETTINGS_LEN = 340;
export const ZWDUMP_MEAS_LEN = 100;
export const ZWDUMP_STATE_LEN = ZWDUMP_SETTINGS_LEN + 2 * ZWDUMP_MEAS_LEN;

export const ZWDUMP_FLAG_CH2 = 0x01;
export const ZWDUMP_FLAG_BUSY = 0x02;
export const ZWDUMP_FLAG_FULL = 0x04;

export const ZWDUMP_ENC_RAW = 0;
export const ZWDUMP_ENC_BLOCKS = 1;
export const ZWDUMP_MODE_RAW = 0;
export const ZWDUMP_MODE_DELTA = 1;
export const ZWDUMP_DELTA_ESCAPE = 0x0f;

export interface ZwDumpCapture {
  version: number;
  flags: number;
  busy: boolean;
  ch2Enabled: boolean;
  full: boolean;
  encoding: "raw" | "blocks";
  sampleRateHz: number;
  timebaseNs: number;
  visibleOffset: number;
  visibleSamples: number;
  recordStart: number;
  triggerSample: number | null;
  /** Raw FPGA ADC samples (high = positive voltage). */
  rawCh1: Uint8Array;
  rawCh2: Uint8Array | null;
  /** Screen-coordinate samples (255 - raw, low = top/positive), matching wm-tools & Gallery. */
  screenCh1: Uint8Array;
  screenCh2: Uint8Array | null;
  settings: OscSettings;
  ch1Meas: RawMeasurements | null;
  ch2Meas: RawMeasurements | null;
  scopeState: ScopeState;
  totalBytes: number;
}

export function isZwDump(data: Uint8Array): boolean {
  return (
    data.length >= ZWDUMP_HEADER_LEN &&
    asciiMatches(data, 0, "ZWDUMP") &&
    data[6] === 0 &&
    data[7] === 0
  );
}

/**
 * Return the total expected byte length of a `ZWDUMP\0\0` container from its
 * 128-byte header, or `null` if the header is incomplete or invalid.
 */
export function expectedZwDumpLength(data: Uint8Array): number | null {
  if (data.length < ZWDUMP_HEADER_LEN || !isZwDump(data)) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const flags = dv.getUint32(12, true);
  const stateLen = dv.getUint32(88, true);
  const encodedLen = dv.getUint32(96, true);
  if (stateLen !== ZWDUMP_STATE_LEN) return null;
  const effectiveEncodedLen = (flags & ZWDUMP_FLAG_BUSY) !== 0 ? 0 : encodedLen;
  return ZWDUMP_HEADER_LEN + effectiveEncodedLen + stateLen;
}

export function decodeFpgaBlocks(
  data: Uint8Array,
  start: number,
  samples: number,
  blockSamples: number,
): { samples: Uint8Array; pos: number } {
  const out = new Uint8Array(samples);
  let pos = start;
  let prev = 0;
  let done = 0;

  while (done < samples) {
    const n = Math.min(blockSamples, samples - done);
    if (pos >= data.length) {
      throw new Error("ZWDUMP encoded stream ends mid-block");
    }
    const mode = data[pos++] ?? 0xff;
    if (mode === ZWDUMP_MODE_RAW) {
      if (pos + n > data.length) {
        throw new Error("ZWDUMP raw block runs past encoded payload");
      }
      out.set(data.subarray(pos, pos + n), done);
      prev = data[pos + n - 1] ?? 0;
      pos += n;
    } else if (mode === ZWDUMP_MODE_DELTA) {
      let acc = 0;
      let nbits = 0;
      for (let i = done; i < done + n; i++) {
        if (nbits < 4) {
          if (pos >= data.length) {
            throw new Error("ZWDUMP delta block runs past encoded payload");
          }
          acc = (acc << 8) | (data[pos++] ?? 0);
          nbits += 8;
        }
        const code = (acc >>> (nbits - 4)) & 0x0f;
        nbits -= 4;

        let sample: number;
        if (code === ZWDUMP_DELTA_ESCAPE) {
          if (nbits < 8) {
            if (pos >= data.length) {
              throw new Error("ZWDUMP delta escape runs past encoded payload");
            }
            acc = (acc << 8) | (data[pos++] ?? 0);
            nbits += 8;
          }
          sample = (acc >>> (nbits - 8)) & 0xff;
          nbits -= 8;
        } else {
          const delta = (code & 1) === 0 ? code >> 1 : -((code + 1) >> 1);
          sample = (prev + delta) & 0xff;
        }
        acc &= (1 << nbits) - 1;
        out[i] = prev = sample;
      }
    } else {
      throw new Error(`Unknown ZWDUMP block mode ${mode}`);
    }
    done += n;
  }

  return { samples: out, pos };
}

function invertToScreen(raw: Uint8Array): Uint8Array {
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = ADC_VALUE_MAX - (raw[i] ?? 0);
  }
  return out;
}

export function parseZwDump(data: Uint8Array): ZwDumpCapture {
  if (data.length < ZWDUMP_HEADER_LEN) {
    throw new Error(`ZWDUMP too short (${data.length} B)`);
  }
  if (!isZwDump(data)) {
    throw new Error("Bad ZWDUMP magic header");
  }

  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const version = dv.getUint32(8, true);
  const flags = dv.getUint32(12, true);
  const samplesCh1 = dv.getUint32(16, true);
  const samplesCh2 = dv.getUint32(20, true);
  const bytesPerSample = dv.getUint32(24, true);
  const sampleRateHz = dv.getUint32(28, true);
  const timebaseNsL = dv.getUint32(32, true);
  const timebaseNsH = dv.getUint32(36, true);
  const crcCh1 = dv.getUint32(40, true);
  const crcCh2 = dv.getUint32(44, true);
  const payloadLen = dv.getUint32(48, true);
  const blockSize = dv.getUint32(52, true);
  const blocks = dv.getUint32(56, true);
  const settingsLen = dv.getUint32(64, true);
  const settingsCrc = dv.getUint32(68, true);
  const measCh1Len = dv.getUint32(72, true);
  const measCh1Crc = dv.getUint32(76, true);
  const measCh2Len = dv.getUint32(80, true);
  const measCh2Crc = dv.getUint32(84, true);
  const stateLen = dv.getUint32(88, true);
  const encoding = dv.getUint32(92, true);
  const encodedLen = dv.getUint32(96, true);
  const blockSamples = dv.getUint32(100, true);

  if (version < 3 || version > 5) {
    throw new Error(`Unsupported ZWDUMP version ${version}`);
  }
  if (bytesPerSample !== 1) {
    throw new Error(`Unsupported ZWDUMP sample width ${bytesPerSample}`);
  }
  if (blockSize !== 1024 || blocks === 0) {
    throw new Error(`Bad ZWDUMP block geometry ${blockSize} x ${blocks}`);
  }
  if (
    settingsLen !== ZWDUMP_SETTINGS_LEN ||
    measCh1Len !== ZWDUMP_MEAS_LEN ||
    measCh2Len !== ZWDUMP_MEAS_LEN ||
    stateLen !== ZWDUMP_STATE_LEN
  ) {
    throw new Error(
      `Unexpected ZWDUMP state geometry (${settingsLen}+${measCh1Len}+${measCh2Len} != ${stateLen})`,
    );
  }

  const busy = (flags & ZWDUMP_FLAG_BUSY) !== 0;
  const ch2Enabled = (flags & ZWDUMP_FLAG_CH2) !== 0;
  const full = (flags & ZWDUMP_FLAG_FULL) !== 0 && !busy;

  let visibleOffset = 0;
  let visibleSamples = samplesCh1;
  let recordStart = 0;
  let triggerSample: number | null = null;

  if (version >= 5 && full) {
    visibleOffset = dv.getInt32(104, true);
    visibleSamples = dv.getUint32(108, true);
    recordStart = dv.getUint32(112, true);
    triggerSample = dv.getUint32(116, true);
  } else if (version >= 4 && full) {
    visibleOffset = dv.getUint32(104, true);
    visibleSamples = dv.getUint32(108, true);
    recordStart = dv.getUint32(112, true);
  }

  const effectiveEncodedLen = busy ? 0 : encodedLen;
  if (ZWDUMP_HEADER_LEN + effectiveEncodedLen + stateLen > data.length) {
    throw new Error("ZWDUMP content runs past buffer end");
  }

  if (!busy) {
    if (encoding === ZWDUMP_ENC_RAW && encodedLen !== payloadLen) {
      throw new Error(`ZWDUMP RAW payload length ${encodedLen} != ${payloadLen}`);
    }
    if (encoding !== ZWDUMP_ENC_RAW && encoding !== ZWDUMP_ENC_BLOCKS) {
      throw new Error(`Unsupported ZWDUMP encoding ${encoding}`);
    }
    const expectedCh2 = ch2Enabled ? samplesCh1 : 0;
    if (samplesCh2 !== expectedCh2) {
      throw new Error(`ZWDUMP CH2 sample count ${samplesCh2} != ${expectedCh2}`);
    }
    if (payloadLen !== samplesCh1 + samplesCh2) {
      throw new Error(`ZWDUMP payload length ${payloadLen} != ${samplesCh1} + ${samplesCh2}`);
    }
  }

  const payload = data.subarray(ZWDUMP_HEADER_LEN, ZWDUMP_HEADER_LEN + effectiveEncodedLen);
  const stateStart = ZWDUMP_HEADER_LEN + effectiveEncodedLen;
  const settingsBuf = data.subarray(stateStart, stateStart + settingsLen);
  const measCh1Buf = data.subarray(stateStart + settingsLen, stateStart + settingsLen + measCh1Len);
  const measCh2Buf = data.subarray(
    stateStart + settingsLen + measCh1Len,
    stateStart + stateLen,
  );

  if (crc32(settingsBuf) !== settingsCrc) {
    throw new Error("ZWDUMP settings CRC32 mismatch");
  }
  if (crc32(measCh1Buf) !== measCh1Crc) {
    throw new Error("ZWDUMP CH1 measurements CRC32 mismatch");
  }
  if (crc32(measCh2Buf) !== measCh2Crc) {
    throw new Error("ZWDUMP CH2 measurements CRC32 mismatch");
  }

  let rawCh1: Uint8Array = new Uint8Array(0);
  let rawCh2: Uint8Array | null = null;

  if (!busy) {
    if (encoding === ZWDUMP_ENC_BLOCKS) {
      const d1 = decodeFpgaBlocks(payload, 0, samplesCh1, blockSamples);
      rawCh1 = d1.samples;
      let pos = d1.pos;
      if (ch2Enabled && samplesCh2 > 0) {
        const d2 = decodeFpgaBlocks(payload, pos, samplesCh2, blockSamples);
        rawCh2 = d2.samples;
        pos = d2.pos;
      }
      if (pos !== payload.length) {
        throw new Error(`ZWDUMP decoded ${pos} of ${payload.length} encoded bytes`);
      }
    } else {
      rawCh1 = payload.slice(0, samplesCh1);
      if (ch2Enabled && samplesCh2 > 0) {
        rawCh2 = payload.slice(samplesCh1, samplesCh1 + samplesCh2);
      }
    }

    if (crc32(rawCh1) !== crcCh1) {
      throw new Error("ZWDUMP CH1 CRC32 mismatch");
    }
    if (rawCh2 && crc32(rawCh2) !== crcCh2) {
      throw new Error("ZWDUMP CH2 CRC32 mismatch");
    }
  }

  const settings = parseOscSettings(settingsBuf, "dso3d12", 0);
  const ch1Meas = parseRawMeasurements(measCh1Buf, 0);
  const ch2Meas = ch2Enabled ? parseRawMeasurements(measCh2Buf, 0) : null;
  const scopeState = oscSettingsToScopeState(
    settings,
    ch1Meas,
    ch2Meas,
    sampleRateHz > 0 ? sampleRateHz : undefined,
  );

  return {
    version,
    flags,
    busy,
    ch2Enabled,
    full,
    encoding: encoding === ZWDUMP_ENC_BLOCKS ? "blocks" : "raw",
    sampleRateHz,
    timebaseNs: timebaseNsL + timebaseNsH * 0x100000000,
    visibleOffset,
    visibleSamples,
    recordStart,
    triggerSample,
    rawCh1,
    rawCh2,
    screenCh1: invertToScreen(rawCh1),
    screenCh2: rawCh2 ? invertToScreen(rawCh2) : null,
    settings,
    ch1Meas,
    ch2Meas,
    scopeState,
    totalBytes: data.length,
  };
}
