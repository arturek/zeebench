import { describe, expect, it } from "vitest";
import { crc32 } from "../protocol/crc.ts";
import { detectAndParse } from "./detect.ts";
import {
  ZWENV_COLUMNS,
  ZWENV_FLAG_CH2,
  ZWENV_HEADER_LEN,
  ZWENV_STATE_LEN,
  ZWENV_VERSION,
} from "./zwenv.ts";

function makeZwEnv(ch2: boolean, tickMs: number): Uint8Array {
  const waveBytes = ZWENV_COLUMNS * (ch2 ? 4 : 2);
  const payload = new Uint8Array(waveBytes + ZWENV_STATE_LEN);
  payload.fill(120, 0, waveBytes);
  payload[waveBytes + 2] = ch2 ? 1 : 0; // ch2_enabled in DSO3D12 settings
  const out = new Uint8Array(ZWENV_HEADER_LEN + payload.length);
  out.set(new TextEncoder().encode("ZWENV\0\0\0"), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, ZWENV_VERSION, true);
  dv.setUint32(12, ch2 ? ZWENV_FLAG_CH2 : 0, true);
  dv.setUint32(16, ZWENV_COLUMNS, true);
  dv.setUint32(20, ZWENV_STATE_LEN, true);
  dv.setUint32(24, tickMs, true);
  dv.setUint32(28, crc32(payload), true);
  out.set(payload, ZWENV_HEADER_LEN);
  return out;
}

describe("detectAndParse", () => {
  it("auto-detects 1-CH and 2-CH ZWENV containers", () => {
    const env1 = makeZwEnv(false, 1111);
    expect(env1.length).toBe(1172);
    const res1 = detectAndParse(env1);
    expect(res1?.kind).toBe("zwenv");
    if (res1?.kind === "zwenv") {
      expect(res1.env.ch2Enabled).toBe(false);
      expect(res1.env.tickMs).toBe(1111);
      expect(res1.env.ch1Min.length).toBe(300);
    }

    const env2 = makeZwEnv(true, 2222);
    expect(env2.length).toBe(1772);
    const res2 = detectAndParse(env2);
    expect(res2?.kind).toBe("zwenv");
    if (res2?.kind === "zwenv") {
      expect(res2.env.ch2Enabled).toBe(true);
      expect(res2.env.tickMs).toBe(2222);
      expect(res2.env.ch2Max?.length).toBe(300);
    }
  });

  it("returns null for unrecognized arbitrary bytes", () => {
    expect(detectAndParse(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
  });
});
