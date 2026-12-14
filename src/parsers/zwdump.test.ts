import { describe, expect, it } from "vitest";
import { crc32 } from "../protocol/crc.ts";
import {
  ZWDUMP_DELTA_ESCAPE,
  ZWDUMP_ENC_BLOCKS,
  ZWDUMP_ENC_RAW,
  ZWDUMP_FLAG_BUSY,
  ZWDUMP_FLAG_CH2,
  ZWDUMP_FLAG_FULL,
  ZWDUMP_HEADER_LEN,
  ZWDUMP_MEAS_LEN,
  ZWDUMP_MODE_DELTA,
  ZWDUMP_SETTINGS_LEN,
  ZWDUMP_STATE_LEN,
  expectedZwDumpLength,
  isZwDump,
  parseZwDump,
} from "./zwdump.ts";

function encodeDeltaBlock(samples: Uint8Array): Uint8Array {
  const bytes: number[] = [ZWDUMP_MODE_DELTA];
  let acc = 0;
  let nbits = 0;
  let prev = 0;

  const pushBits = (val: number, width: number): void => {
    acc = (acc << width) | (val & ((1 << width) - 1));
    nbits += width;
    while (nbits >= 8) {
      bytes.push((acc >>> (nbits - 8)) & 0xff);
      nbits -= 8;
      acc &= (1 << nbits) - 1;
    }
  };

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    let delta = s - prev;
    if (delta > 127) delta -= 256;
    if (delta < -128) delta += 256;

    if (delta >= -7 && delta <= 7) {
      const code = delta >= 0 ? delta * 2 : -delta * 2 - 1;
      pushBits(code, 4);
    } else {
      pushBits(ZWDUMP_DELTA_ESCAPE, 4);
      pushBits(s, 8);
    }
    prev = s;
  }
  if (nbits > 0) {
    bytes.push((acc << (8 - nbits)) & 0xff);
  }
  return Uint8Array.from(bytes);
}

function buildZwDump(opts: {
  ch1: Uint8Array;
  ch2?: Uint8Array;
  encoding: number;
  busy?: boolean;
}): Uint8Array {
  const { ch1, ch2, encoding, busy = false } = opts;
  const ch2En = Boolean(ch2);
  let flags = ZWDUMP_FLAG_FULL;
  if (ch2En) flags |= ZWDUMP_FLAG_CH2;
  if (busy) flags |= ZWDUMP_FLAG_BUSY;

  const settings = new Uint8Array(ZWDUMP_SETTINGS_LEN);
  const sdv = new DataView(settings.buffer);
  sdv.setUint8(2, ch2En ? 1 : 0); // ch2_enabled (1202 - 1200)
  sdv.setUint8(16, 18); // timebase_index = 1ms (1216 - 1200)
  sdv.setBigUint64(20, 1_000_000n, true); // timebase_ns_per_div
  sdv.setUint32(68, 1_000_000, true); // ch1 volt_scale_uv = 1V/div

  const meas1 = new Uint8Array(ZWDUMP_MEAS_LEN);
  const meas2 = new Uint8Array(ZWDUMP_MEAS_LEN);

  let payload: Uint8Array;
  if (busy) {
    payload = new Uint8Array(0);
  } else if (encoding === ZWDUMP_ENC_BLOCKS) {
    const b1 = encodeDeltaBlock(ch1);
    if (ch2) {
      const b2 = encodeDeltaBlock(ch2);
      payload = new Uint8Array(b1.length + b2.length);
      payload.set(b1, 0);
      payload.set(b2, b1.length);
    } else {
      payload = b1;
    }
  } else {
    payload = new Uint8Array(ch1.length + (ch2?.length ?? 0));
    payload.set(ch1, 0);
    if (ch2) payload.set(ch2, ch1.length);
  }

  const total = ZWDUMP_HEADER_LEN + payload.length + ZWDUMP_STATE_LEN;
  const out = new Uint8Array(total);
  out.set(new TextEncoder().encode("ZWDUMP\0\0"), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, 5, true); // version 5
  dv.setUint32(12, flags, true);
  dv.setUint32(16, busy ? 0 : ch1.length, true);
  dv.setUint32(20, busy || !ch2 ? 0 : ch2.length, true);
  dv.setUint32(24, 1, true); // bytes_per_sample
  dv.setUint32(28, 20_000_000, true); // 20 MSa/s
  dv.setUint32(32, 1_000_000, true); // timebase_ns_l
  dv.setUint32(36, 0, true);
  dv.setUint32(40, busy ? 0 : crc32(ch1), true);
  dv.setUint32(44, busy || !ch2 ? 0 : crc32(ch2), true);
  dv.setUint32(48, busy ? 0 : ch1.length + (ch2?.length ?? 0), true);
  dv.setUint32(52, 1024, true);
  dv.setUint32(56, Math.max(1, Math.ceil(total / 1024)), true);
  dv.setUint32(60, 0, true);
  dv.setUint32(64, ZWDUMP_SETTINGS_LEN, true);
  dv.setUint32(68, crc32(settings), true);
  dv.setUint32(72, ZWDUMP_MEAS_LEN, true);
  dv.setUint32(76, crc32(meas1), true);
  dv.setUint32(80, ZWDUMP_MEAS_LEN, true);
  dv.setUint32(84, crc32(meas2), true);
  dv.setUint32(88, ZWDUMP_STATE_LEN, true);
  dv.setUint32(92, encoding, true);
  dv.setUint32(96, payload.length, true);
  dv.setUint32(100, 1000, true);
  dv.setInt32(104, 10, true); // visibleOffset
  dv.setUint32(108, Math.max(1, ch1.length - 10), true); // visibleSamples
  dv.setUint32(112, 0, true); // recordStart
  dv.setUint32(116, Math.floor(ch1.length / 2), true); // triggerSample

  out.set(payload, ZWDUMP_HEADER_LEN);
  const stOff = ZWDUMP_HEADER_LEN + payload.length;
  out.set(settings, stOff);
  out.set(meas1, stOff + ZWDUMP_SETTINGS_LEN);
  out.set(meas2, stOff + ZWDUMP_SETTINGS_LEN + ZWDUMP_MEAS_LEN);
  return out;
}

describe("ZWDUMP FPGA waveform parser", () => {
  it("decodes dual-channel 4-bit zigzag delta-block ZWDUMP v5 with escapes", () => {
    const ch1 = Uint8Array.from([128, 130, 127, 250, 10, 12, 15, 14, 100, 101, 102, 103]);
    const ch2 = Uint8Array.from([60, 61, 62, 200, 199, 198, 5, 6, 7, 8, 9, 10]);
    const buf = buildZwDump({ ch1, ch2, encoding: ZWDUMP_ENC_BLOCKS });
    expect(isZwDump(buf)).toBe(true);

    const parsed = parseZwDump(buf);
    expect(parsed.busy).toBe(false);
    expect(parsed.ch2Enabled).toBe(true);
    expect(parsed.encoding).toBe("blocks");
    expect(Array.from(parsed.rawCh1)).toEqual(Array.from(ch1));
    expect(Array.from(parsed.rawCh2 ?? [])).toEqual(Array.from(ch2));
    // Screen coordinates are inverted (255 - raw)
    expect(parsed.screenCh1[0]).toBe(255 - 128);
    expect(parsed.scopeState.timebaseLabel).toBe("1ms");
    expect(parsed.sampleRateHz).toBe(20_000_000);
  });

  it("handles RAW encoding and BUSY flag", () => {
    const ch1 = Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
    const rawBuf = buildZwDump({ ch1, encoding: ZWDUMP_ENC_RAW });
    const parsedRaw = parseZwDump(rawBuf);
    expect(Array.from(parsedRaw.rawCh1)).toEqual(Array.from(ch1));

    const busyBuf = buildZwDump({ ch1, encoding: ZWDUMP_ENC_RAW, busy: true });
    const parsedBusy = parseZwDump(busyBuf);
    expect(parsedBusy.busy).toBe(true);
    expect(parsedBusy.rawCh1.length).toBe(0);
  });

  it("rejects corrupted settings CRC32", () => {
    const ch1 = Uint8Array.from([128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139]);
    const buf = buildZwDump({ ch1, encoding: ZWDUMP_ENC_RAW });
    const settingsByteIdx = ZWDUMP_HEADER_LEN + ch1.length + 5;
    buf[settingsByteIdx] = (buf[settingsByteIdx] ?? 0) ^ 0xff;
    expect(() => parseZwDump(buf)).toThrow(/settings CRC32/i);
  });

  it("computes expectedZwDumpLength from header for RAW, block, and BUSY containers", () => {
    const ch1 = Uint8Array.from([128, 130, 127, 250, 10, 12, 15, 14, 100, 101, 102, 103]);
    const ch2 = Uint8Array.from([60, 61, 62, 200, 199, 198, 5, 6, 7, 8, 9, 10]);

    const rawBuf = buildZwDump({ ch1, encoding: ZWDUMP_ENC_RAW });
    expect(expectedZwDumpLength(rawBuf)).toBe(rawBuf.length);
    expect(expectedZwDumpLength(rawBuf.subarray(0, ZWDUMP_HEADER_LEN))).toBe(rawBuf.length);

    const blkBuf = buildZwDump({ ch1, ch2, encoding: ZWDUMP_ENC_BLOCKS });
    expect(expectedZwDumpLength(blkBuf)).toBe(blkBuf.length);

    const busyBuf = buildZwDump({ ch1, encoding: ZWDUMP_ENC_RAW, busy: true });
    expect(expectedZwDumpLength(busyBuf)).toBe(ZWDUMP_HEADER_LEN + ZWDUMP_STATE_LEN);

    expect(expectedZwDumpLength(rawBuf.subarray(0, 64))).toBeNull();
    expect(expectedZwDumpLength(new Uint8Array(ZWDUMP_HEADER_LEN))).toBeNull();
  });
});
