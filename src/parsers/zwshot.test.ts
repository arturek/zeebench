import { describe, expect, it } from "vitest";
import { crc32 } from "../protocol/crc.ts";
import {
  ZWSHOT_HEADER_LEN,
  ZWSHOT_MODE_RAW,
  ZWSHOT_MODE_RLE,
  ZWSHOT_VERSION,
  isZwShot,
  parseZwShot,
} from "./zwshot.ts";

function buildZwShot(width: number, height: number, mode: number): Uint8Array {
  const palLen = 512; // 256 * RGB565
  const fbLen = width * height;
  const pal = new Uint8Array(palLen);
  // Color 0 = black (0x0000), Color 1 = pure red (0xF800), Color 2 = pure green (0x07E0)
  pal[2] = 0x00;
  pal[3] = 0xf8;
  pal[4] = 0xe0;
  pal[5] = 0x07;

  const fb = new Uint8Array(fbLen);
  fb.fill(1, 0, Math.floor(fbLen / 2));
  fb.fill(2, Math.floor(fbLen / 2));

  const rawPayload = new Uint8Array(palLen + fbLen);
  rawPayload.set(pal, 0);
  rawPayload.set(fb, palLen);

  let encoded = rawPayload;
  if (mode === ZWSHOT_MODE_RLE) {
    const rle: number[] = [];
    let i = 0;
    while (i < rawPayload.length) {
      const val = rawPayload[i] ?? 0;
      let run = 1;
      while (run < 255 && i + run < rawPayload.length && rawPayload[i + run] === val) {
        run++;
      }
      rle.push(run, val);
      i += run;
    }
    encoded = Uint8Array.from(rle);
  }

  const out = new Uint8Array(ZWSHOT_HEADER_LEN + encoded.length);
  out.set(new TextEncoder().encode("ZWSHOT\0\0"), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, ZWSHOT_VERSION, true);
  dv.setUint32(12, width, true);
  dv.setUint32(16, height, true);
  dv.setUint32(20, fbLen, true);
  dv.setUint32(24, palLen, true);
  dv.setUint32(28, rawPayload.length, true);
  dv.setUint32(32, crc32(fb), true);
  dv.setUint32(36, crc32(pal), true);
  dv.setUint32(40, 1024, true);
  dv.setUint32(44, Math.ceil(out.length / 1024), true);
  dv.setUint32(48, mode, true);
  dv.setUint32(52, encoded.length, true);
  out.set(encoded, ZWSHOT_HEADER_LEN);
  return out;
}

describe("ZWSHOT LCD screenshot parser", () => {
  it("decodes RAW ZWSHOT and converts RGB565 accurately", () => {
    const raw = buildZwShot(4, 2, ZWSHOT_MODE_RAW);
    expect(isZwShot(raw)).toBe(true);
    const img = parseZwShot(raw);
    expect(img.width).toBe(4);
    expect(img.height).toBe(2);
    expect(img.mode).toBe("raw");
    // Pixel 0 -> color 1 (pure red)
    expect(Array.from(img.rgba.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    // Pixel 4 -> color 2 (pure green)
    expect(Array.from(img.rgba.subarray(16, 20))).toEqual([0, 255, 0, 255]);
  });

  it("decodes RLE ZWSHOT identically to RAW", () => {
    const rle = buildZwShot(8, 4, ZWSHOT_MODE_RLE);
    const img = parseZwShot(rle);
    expect(img.mode).toBe("rle");
    expect(img.framebuffer.length).toBe(32);
    expect(Array.from(img.rgba.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(img.rgba.subarray(16 * 4, 16 * 4 + 4))).toEqual([0, 255, 0, 255]);
  });

  it("rejects corrupted framebuffer CRC32", () => {
    const raw = buildZwShot(4, 2, ZWSHOT_MODE_RAW);
    raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 0x01;
    expect(() => parseZwShot(raw)).toThrow(/framebuffer CRC32/i);
  });
});
