/**
 * Parser for ZeeTweak 5.x ZWENV fast live envelope containers (v1, 32-byte header).
 *
 * Wire layout:
 *   Header (32 B LE):
 *     0..7   "ZWENV\0\0\0"
 *     8..11  version = 1 (u32)
 *     12..15 flags (u32: 0x01 CH2, 0x02 BUSY, 0x04 ROLL, 0x08 ZOOM)
 *     16..19 columns = 300 (u32)
 *     20..23 state_len = 540 (u32)
 *     24..27 tick_ms (u32, monotonic scope tick)
 *     28..31 payload_crc32 (u32, IEEE CRC-32 over all bytes after the 32 B header)
 *   Payload:
 *     ch1Min[columns], ch1Max[columns]
 *     if (flags & 0x01): ch2Min[columns], ch2Max[columns]
 *     state[540]: 340 B DSO3D12 global_settings + 100 B CH1 meas + 100 B CH2 meas
 *
 * Waveform coordinates are 0..255 inverted screen coordinates (identical to
 * 2048-byte Gallery screenshots: 0 = top/positive, 128 = center, 255 = bottom).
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

export const ZWENV_HEADER_LEN = 32;
export const ZWENV_VERSION = 1;
export const ZWENV_COLUMNS = 300;
export const ZWENV_SETTINGS_LEN = 340;
export const ZWENV_MEAS_LEN = 100;
export const ZWENV_STATE_LEN = ZWENV_SETTINGS_LEN + 2 * ZWENV_MEAS_LEN; // 540

export const ZWENV_FLAG_CH2 = 0x01;
export const ZWENV_FLAG_BUSY = 0x02;
export const ZWENV_FLAG_ROLL = 0x04;
export const ZWENV_FLAG_ZOOM = 0x08;

export interface ZwEnvCapture {
  version: number;
  flags: number;
  ch2Enabled: boolean;
  busy: boolean;
  roll: boolean;
  zoom: boolean;
  columns: number;
  stateLen: number;
  tickMs: number;
  payloadCrc32: number;
  /** Screen-coordinate CH1 min/max envelope bytes (0 = top/positive, 255 = bottom). */
  ch1Min: Uint8Array;
  ch1Max: Uint8Array;
  /** Screen-coordinate CH2 min/max envelope bytes when CH2 flag is set. */
  ch2Min: Uint8Array | null;
  ch2Max: Uint8Array | null;
  settings: OscSettings;
  ch1Meas: RawMeasurements | null;
  ch2Meas: RawMeasurements | null;
  scopeState: ScopeState;
  totalBytes: number;
}

export function isZwEnv(data: Uint8Array): boolean {
  return (
    data.length >= ZWENV_HEADER_LEN &&
    asciiMatches(data, 0, "ZWENV") &&
    data[5] === 0 &&
    data[6] === 0 &&
    data[7] === 0
  );
}

export function parseZwEnv(data: Uint8Array): ZwEnvCapture {
  if (data.length < ZWENV_HEADER_LEN) {
    throw new Error(`ZWENV too short (${data.length} B)`);
  }
  if (!isZwEnv(data)) {
    throw new Error("Bad ZWENV magic header");
  }

  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const version = dv.getUint32(8, true);
  const flags = dv.getUint32(12, true);
  const columns = dv.getUint32(16, true);
  const stateLen = dv.getUint32(20, true);
  const tickMs = dv.getUint32(24, true);
  const wantCrc = dv.getUint32(28, true);

  if (version !== ZWENV_VERSION) {
    throw new Error(`Unsupported ZWENV version ${version} (expected ${ZWENV_VERSION})`);
  }

  const ch2Enabled = (flags & ZWENV_FLAG_CH2) !== 0;
  const busy = (flags & ZWENV_FLAG_BUSY) !== 0;
  const roll = (flags & ZWENV_FLAG_ROLL) !== 0;
  const zoom = (flags & ZWENV_FLAG_ZOOM) !== 0;

  if (columns !== ZWENV_COLUMNS && !(busy && columns === 0)) {
    throw new Error(`Unexpected ZWENV column count ${columns} (expected ${ZWENV_COLUMNS})`);
  }
  if (stateLen !== ZWENV_STATE_LEN) {
    throw new Error(`Unexpected ZWENV state length ${stateLen} (expected ${ZWENV_STATE_LEN})`);
  }

  const waveBytes = columns * (ch2Enabled ? 4 : 2);
  const payloadLen = waveBytes + stateLen;
  const expectedTotal = ZWENV_HEADER_LEN + payloadLen;
  if (data.length < expectedTotal) {
    throw new Error(`ZWENV truncated: ${data.length} B < ${expectedTotal} B`);
  }

  const payload = data.subarray(ZWENV_HEADER_LEN, expectedTotal);
  const gotCrc = crc32(payload);
  if (gotCrc !== wantCrc) {
    throw new Error(
      `ZWENV payload CRC32 mismatch: got 0x${gotCrc.toString(16)}, expected 0x${wantCrc.toString(16)}`,
    );
  }

  const ch1Min = payload.slice(0, columns);
  const ch1Max = payload.slice(columns, 2 * columns);
  const ch2Min = ch2Enabled ? payload.slice(2 * columns, 3 * columns) : null;
  const ch2Max = ch2Enabled ? payload.slice(3 * columns, 4 * columns) : null;

  const stateBuf = payload.subarray(waveBytes, waveBytes + stateLen);
  const settingsBuf = stateBuf.subarray(0, ZWENV_SETTINGS_LEN);
  const measCh1Buf = stateBuf.subarray(ZWENV_SETTINGS_LEN, ZWENV_SETTINGS_LEN + ZWENV_MEAS_LEN);
  const measCh2Buf = stateBuf.subarray(ZWENV_SETTINGS_LEN + ZWENV_MEAS_LEN, ZWENV_STATE_LEN);

  const settings = parseOscSettings(settingsBuf, "dso3d12", 0);
  const ch1Meas = parseRawMeasurements(measCh1Buf, 0);
  const ch2Meas = ch2Enabled ? parseRawMeasurements(measCh2Buf, 0) : null;
  const scopeState = oscSettingsToScopeState(settings, ch1Meas, ch2Meas);

  return {
    version,
    flags,
    ch2Enabled,
    busy,
    roll,
    zoom,
    columns,
    stateLen,
    tickMs,
    payloadCrc32: gotCrc,
    ch1Min,
    ch1Max,
    ch2Min,
    ch2Max,
    settings,
    ch1Meas,
    ch2Meas,
    scopeState,
    totalBytes: expectedTotal,
  };
}
