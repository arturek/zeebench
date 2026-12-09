import { describe, expect, it } from "vitest";
import { captureFromZwDump, captureFromZwEnv } from "../model/capture.ts";
import { UNIT_VIEW } from "../plot/decimate.ts";
import { crc32 } from "../protocol/crc.ts";
import { buildZipArchive, readStoredZip } from "./zip.ts";
import {
  deserializeWaveformHistory,
  serializeWaveformHistory,
  type HistoryView,
} from "./waveform-history.ts";
import {
  parseZwDump,
  ZWDUMP_FLAG_FULL,
  ZWDUMP_HEADER_LEN,
  ZWDUMP_MEAS_LEN,
  ZWDUMP_SETTINGS_LEN,
  ZWDUMP_STATE_LEN,
} from "./zwdump.ts";
import { parseZwEnv, ZWENV_COLUMNS, ZWENV_HEADER_LEN, ZWENV_STATE_LEN } from "./zwenv.ts";

const view: HistoryView = {
  yt: { x: { lo: 0.2, hi: 0.8 }, y: UNIT_VIEW.y },
  xy: UNIT_VIEW,
  fft: UNIT_VIEW,
  ch1ShiftPx: 25,
  ch2ShiftPx: -25,
};

function makeEnvelope() {
  const waveBytes = ZWENV_COLUMNS * 2;
  const bytes = new Uint8Array(ZWENV_HEADER_LEN + waveBytes + ZWENV_STATE_LEN);
  bytes.set(new TextEncoder().encode("ZWENV\0\0\0"));
  bytes.fill(80, ZWENV_HEADER_LEN, ZWENV_HEADER_LEN + ZWENV_COLUMNS);
  bytes.fill(170, ZWENV_HEADER_LEN + ZWENV_COLUMNS, ZWENV_HEADER_LEN + waveBytes);
  const header = new DataView(bytes.buffer);
  header.setUint32(8, 1, true);
  header.setUint32(16, ZWENV_COLUMNS, true);
  header.setUint32(20, ZWENV_STATE_LEN, true);
  header.setUint32(28, crc32(bytes.subarray(ZWENV_HEADER_LEN)), true);
  return { ...captureFromZwEnv(parseZwEnv(bytes), bytes), createdAt: "2026-12-09T12:00:00.001Z" };
}

function makeFullCapture() {
  const samples = 60_000;
  const bytes = new Uint8Array(ZWDUMP_HEADER_LEN + samples + ZWDUMP_STATE_LEN);
  bytes.set(new TextEncoder().encode("ZWDUMP\0\0"));
  const stateOffset = ZWDUMP_HEADER_LEN + samples;
  bytes.fill(80, ZWDUMP_HEADER_LEN, stateOffset);
  const header = new DataView(bytes.buffer);
  header.setUint32(stateOffset + 68, 1_000_000, true);
  const measurementCrc = crc32(new Uint8Array(ZWDUMP_MEAS_LEN));
  const fields: Record<number, number> = {
    8: 5, 12: ZWDUMP_FLAG_FULL, 16: samples, 24: 1, 28: 20_000_000, 32: 1_000_000,
    40: crc32(bytes.subarray(ZWDUMP_HEADER_LEN, stateOffset)), 48: samples, 52: 1024, 56: 59,
    64: ZWDUMP_SETTINGS_LEN, 68: crc32(bytes.subarray(stateOffset, stateOffset + ZWDUMP_SETTINGS_LEN)),
    72: ZWDUMP_MEAS_LEN, 76: measurementCrc, 80: ZWDUMP_MEAS_LEN, 84: measurementCrc,
    88: ZWDUMP_STATE_LEN, 96: samples, 104: 12, 108: 300, 116: 120,
  };
  for (const [offset, value] of Object.entries(fields)) header.setUint32(Number(offset), value, true);
  return { ...captureFromZwDump(parseZwDump(bytes), bytes), createdAt: "2026-12-09T12:00:01.002Z" };
}

describe("waveform history ZIP", () => {
  it("round-trips native files, order, timestamps, calibration and shared view", () => {
    const frames = [makeEnvelope(), makeFullCapture()];
    const zip = serializeWaveformHistory({ frames, selectedIndex: 0, view });
    const entries = readStoredZip(zip, 3);
    expect([...entries.keys()]).toEqual(["history.json", "frame-001.zwenv", "frame-002.zwdump"]);
    expect(entries.get("frame-001.zwenv")).toEqual(frames[0]!.rawBytes);
    expect(entries.get("frame-002.zwdump")).toEqual(frames[1]!.rawBytes);

    const history = deserializeWaveformHistory(zip);
    expect(history.selectedIndex).toBe(0);
    expect(history.view).toEqual(view);
    expect(history.frames).toEqual(frames.map((frame) => ({ ...frame, id: expect.any(String) })));
    expect(history.frames[1]?.visibleRange).toEqual({ start: 12, end: 312 });
  });

  it("rejects corrupted ZIP contents and unrelated ZIPs", () => {
    const zip = serializeWaveformHistory({ frames: [makeEnvelope()], selectedIndex: 0, view });
    const entries = readStoredZip(zip, 2);
    // The returned entry is a view into the archive. Flip a frame byte without updating its CRC.
    const frame = entries.get("frame-001.zwenv")!;
    frame[32] = frame[32]! ^ 1;
    expect(() => deserializeWaveformHistory(zip)).toThrow("Invalid ZIP entry frame-001.zwenv");
    expect(() => deserializeWaveformHistory(buildZipArchive([{ name: "other.bin", data: new Uint8Array([0]) }])))
      .toThrow("Missing or invalid history.json");
  });
});
