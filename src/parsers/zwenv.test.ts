import { describe, expect, it } from "vitest";
import { captureFromZwEnv } from "../model/capture.ts";
import { crc32 } from "../protocol/crc.ts";
import {
  ZWENV_COLUMNS,
  ZWENV_FLAG_BUSY,
  ZWENV_FLAG_CH2,
  ZWENV_FLAG_ROLL,
  ZWENV_FLAG_ZOOM,
  ZWENV_HEADER_LEN,
  ZWENV_MEAS_LEN,
  ZWENV_SETTINGS_LEN,
  ZWENV_STATE_LEN,
  ZWENV_VERSION,
  isZwEnv,
  parseZwEnv,
} from "./zwenv.ts";

function buildTestZwEnv(opts?: {
  ch2?: boolean;
  busy?: boolean;
  roll?: boolean;
  zoom?: boolean;
  columns?: number;
  tickMs?: number;
  ch1MinVal?: number;
  ch1MaxVal?: number;
  ch2MinVal?: number;
  ch2MaxVal?: number;
}): Uint8Array {
  const ch2 = opts?.ch2 ?? false;
  const busy = opts?.busy ?? false;
  const roll = opts?.roll ?? false;
  const zoom = opts?.zoom ?? false;
  const columns = opts?.columns ?? ZWENV_COLUMNS;
  const tickMs = opts?.tickMs ?? 123_456;

  let flags = 0;
  if (ch2) flags |= ZWENV_FLAG_CH2;
  if (busy) flags |= ZWENV_FLAG_BUSY;
  if (roll) flags |= ZWENV_FLAG_ROLL;
  if (zoom) flags |= ZWENV_FLAG_ZOOM;

  const ch1Min = new Uint8Array(columns).fill(opts?.ch1MinVal ?? 80);
  const ch1Max = new Uint8Array(columns).fill(opts?.ch1MaxVal ?? 175);
  const ch2Min = ch2 ? new Uint8Array(columns).fill(opts?.ch2MinVal ?? 95) : null;
  const ch2Max = ch2 ? new Uint8Array(columns).fill(opts?.ch2MaxVal ?? 160) : null;

  const settings = new Uint8Array(ZWENV_SETTINGS_LEN);
  const sdv = new DataView(settings.buffer);
  sdv.setUint8(2, ch2 ? 1 : 0); // ch2_enabled
  sdv.setUint8(16, 18); // timebase_index = 1ms
  sdv.setBigUint64(20, 1_000_000n, true); // timebase_ns_per_div = 1ms
  sdv.setUint32(52, 200_000, true); // sampleRateHwHz = 20 MSa/s (*100)
  sdv.setUint32(68, 1_000_000, true); // ch1 volt_scale_uv = 1 V/div
  sdv.setUint32(132, 500_000, true); // ch2 volt_scale_uv = 500 mV/div

  const meas1 = new Uint8Array(ZWENV_MEAS_LEN);
  const m1dv = new DataView(meas1.buffer);
  m1dv.setBigInt64(0, 3_300_000n, true); // pkPkUv = 3.3 V
  m1dv.setBigInt64(88, 1_000_000_000n, true); // freqUhz = 1 kHz

  const meas2 = new Uint8Array(ZWENV_MEAS_LEN);
  const m2dv = new DataView(meas2.buffer);
  m2dv.setBigInt64(0, 1_650_000n, true); // pkPkUv = 1.65 V

  const waveBytes = columns * (ch2 ? 4 : 2);
  const payload = new Uint8Array(waveBytes + ZWENV_STATE_LEN);
  payload.set(ch1Min, 0);
  payload.set(ch1Max, columns);
  if (ch2Min && ch2Max) {
    payload.set(ch2Min, 2 * columns);
    payload.set(ch2Max, 3 * columns);
  }
  payload.set(settings, waveBytes);
  payload.set(meas1, waveBytes + ZWENV_SETTINGS_LEN);
  payload.set(meas2, waveBytes + ZWENV_SETTINGS_LEN + ZWENV_MEAS_LEN);

  const out = new Uint8Array(ZWENV_HEADER_LEN + payload.length);
  out.set(new TextEncoder().encode("ZWENV\0\0\0"), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, ZWENV_VERSION, true);
  dv.setUint32(12, flags, true);
  dv.setUint32(16, columns, true);
  dv.setUint32(20, ZWENV_STATE_LEN, true);
  dv.setUint32(24, tickMs, true);
  dv.setUint32(28, crc32(payload), true);
  out.set(payload, ZWENV_HEADER_LEN);
  return out;
}

describe("ZWENV fast live envelope parser", () => {
  it("parses a 1-CH 1,172-byte ZWENV container with settings and measurements", () => {
    const buf = buildTestZwEnv({ ch2: false, tickMs: 42_000, ch1MinVal: 70, ch1MaxVal: 185 });
    expect(buf.length).toBe(1172);
    expect(isZwEnv(buf)).toBe(true);

    const env = parseZwEnv(buf);
    expect(env.version).toBe(1);
    expect(env.ch2Enabled).toBe(false);
    expect(env.busy).toBe(false);
    expect(env.roll).toBe(false);
    expect(env.zoom).toBe(false);
    expect(env.columns).toBe(300);
    expect(env.stateLen).toBe(540);
    expect(env.tickMs).toBe(42_000);
    expect(env.ch1Min.length).toBe(300);
    expect(env.ch1Max.length).toBe(300);
    expect(env.ch1Min[0]).toBe(70);
    expect(env.ch1Max[299]).toBe(185);
    expect(env.ch2Min).toBeNull();
    expect(env.ch2Max).toBeNull();
    expect(env.scopeState.timebaseLabel).toBe("1ms");
    expect(env.scopeState.ch1?.vdivV).toBeCloseTo(1.0);
    expect(env.scopeState.ch1?.measurements?.pkPkV).toBeCloseTo(3.3);
    expect(env.scopeState.ch1?.measurements?.freqHz).toBeCloseTo(1000);
    expect(env.scopeState.ch2).toBeNull();

    const item = captureFromZwEnv(env, buf);
    expect(item.kind).toBe("live-envelope");
    expect(item.ch1?.kind).toBe("envelope");
    expect(item.ch2).toBeNull();
  });

  it("parses a 2-CH 1,772-byte ZWENV container with ROLL and ZOOM flags", () => {
    const buf = buildTestZwEnv({
      ch2: true,
      roll: true,
      zoom: true,
      tickMs: 987_654,
      ch2MinVal: 100,
      ch2MaxVal: 150,
    });
    expect(buf.length).toBe(1772);
    expect(isZwEnv(buf)).toBe(true);

    const env = parseZwEnv(buf);
    expect(env.ch2Enabled).toBe(true);
    expect(env.roll).toBe(true);
    expect(env.zoom).toBe(true);
    expect(env.ch2Min?.length).toBe(300);
    expect(env.ch2Max?.length).toBe(300);
    expect(env.ch2Min?.[0]).toBe(100);
    expect(env.ch2Max?.[299]).toBe(150);
    expect(env.scopeState.ch2?.vdivV).toBeCloseTo(0.5);
    expect(env.scopeState.ch2?.measurements?.pkPkV).toBeCloseTo(1.65);

    const item = captureFromZwEnv(env, buf, undefined, "fixed-live-id");
    expect(item.id).toBe("fixed-live-id");
    expect(item.ch2?.kind).toBe("envelope");
  });

  it("parses BUSY flag cleanly", () => {
    const buf = buildTestZwEnv({ busy: true });
    const env = parseZwEnv(buf);
    expect(env.busy).toBe(true);
    expect(env.columns).toBe(300);
  });

  it("rejects corrupted payload CRC32, bad magic, bad version, and truncated buffers", () => {
    const valid = buildTestZwEnv({ ch2: true });

    // Corrupt a waveform byte
    const badCrc = valid.slice();
    badCrc[ZWENV_HEADER_LEN + 10] = (badCrc[ZWENV_HEADER_LEN + 10] ?? 0) ^ 0xff;
    expect(() => parseZwEnv(badCrc)).toThrow(/CRC32 mismatch/i);

    // Corrupt a state byte
    const badStateCrc = valid.slice();
    badStateCrc[badStateCrc.length - 1] = (badStateCrc[badStateCrc.length - 1] ?? 0) ^ 0x01;
    expect(() => parseZwEnv(badStateCrc)).toThrow(/CRC32 mismatch/i);

    // Bad version
    const badVer = valid.slice();
    new DataView(badVer.buffer).setUint32(8, 2, true);
    expect(() => parseZwEnv(badVer)).toThrow(/version/i);

    // Bad magic
    const badMagic = valid.slice();
    badMagic[4] = 0x58; // ZWENX
    expect(isZwEnv(badMagic)).toBe(false);
    expect(() => parseZwEnv(badMagic)).toThrow(/magic/i);

    // Truncated buffer
    expect(() => parseZwEnv(valid.subarray(0, 500))).toThrow(/truncated/i);
    expect(() => parseZwEnv(valid.subarray(0, 16))).toThrow(/too short/i);
  });
});
