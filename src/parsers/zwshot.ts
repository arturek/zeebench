/**
 * Parser for ZeeTweak 5.x ZWSHOT LCD screenshot containers (v7, 64-byte header).
 *
 * Supports RAW (mode=0) and RLE (mode=1) indexed 8-bit framebuffers with
 * 256-entry RGB565 little-endian palettes, verified by IEEE CRC-32.
 */

import { asciiMatches } from "../protocol/bytes.ts";
import { crc32 } from "../protocol/crc.ts";

export const ZWSHOT_HEADER_LEN = 64;
export const ZWSHOT_VERSION = 7;
export const ZWSHOT_MODE_RAW = 0;
export const ZWSHOT_MODE_RLE = 1;

export interface ZwShotImage {
  version: number;
  width: number;
  height: number;
  mode: "raw" | "rle";
  encodedBytes: number;
  totalBytes: number;
  rgba: Uint8ClampedArray;
  framebuffer: Uint8Array;
  palette: Uint8Array;
}

export function isZwShot(data: Uint8Array): boolean {
  return (
    data.length >= ZWSHOT_HEADER_LEN &&
    asciiMatches(data, 0, "ZWSHOT") &&
    data[6] === 0 &&
    data[7] === 0
  );
}

export function decodeZwShotRle(encoded: Uint8Array, expectedLen: number): Uint8Array {
  if ((encoded.length & 1) !== 0) {
    throw new Error(`ZWSHOT RLE payload has odd length (${encoded.length})`);
  }
  const out = new Uint8Array(expectedLen);
  let pos = 0;
  for (let i = 0; i < encoded.length; i += 2) {
    const count = encoded[i] ?? 0;
    const value = encoded[i + 1] ?? 0;
    if (count === 0) {
      throw new Error(`ZWSHOT RLE run at byte ${i} has zero count`);
    }
    if (pos + count > expectedLen) {
      throw new Error(`ZWSHOT RLE decodes past ${expectedLen} bytes`);
    }
    out.fill(value, pos, pos + count);
    pos += count;
  }
  if (pos !== expectedLen) {
    throw new Error(`ZWSHOT RLE decoded ${pos} bytes, expected ${expectedLen}`);
  }
  return out;
}

export function parseZwShot(data: Uint8Array): ZwShotImage {
  if (data.length < ZWSHOT_HEADER_LEN) {
    throw new Error(`ZWSHOT too short (${data.length} B)`);
  }
  if (!isZwShot(data)) {
    throw new Error("Bad ZWSHOT magic header");
  }

  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const version = dv.getUint32(8, true);
  const width = dv.getUint32(12, true);
  const height = dv.getUint32(16, true);
  const fbLen = dv.getUint32(20, true);
  const palLen = dv.getUint32(24, true);
  const payloadLen = dv.getUint32(28, true);
  const fbCrc = dv.getUint32(32, true);
  const palCrc = dv.getUint32(36, true);
  const blockSize = dv.getUint32(40, true);
  const totalBlocks = dv.getUint32(44, true);
  const mode = dv.getUint32(48, true);
  const encLen = dv.getUint32(52, true);

  if (version !== ZWSHOT_VERSION) {
    throw new Error(`Unsupported ZWSHOT version ${version} (expected ${ZWSHOT_VERSION})`);
  }
  if ((blockSize !== 128 && blockSize !== 1024) || totalBlocks === 0) {
    throw new Error(`Bad ZWSHOT block geometry ${blockSize} x ${totalBlocks}`);
  }
  if (width === 0 || height === 0 || fbLen !== width * height) {
    throw new Error(`Bad ZWSHOT geometry ${width}x${height} (fb=${fbLen})`);
  }
  if (palLen === 0 || palLen > 4096 || (palLen & 1) !== 0) {
    throw new Error(`Bad ZWSHOT palette length ${palLen}`);
  }
  if (payloadLen !== palLen + fbLen) {
    throw new Error(`ZWSHOT payload length ${payloadLen} != pal ${palLen} + fb ${fbLen}`);
  }
  if (mode === ZWSHOT_MODE_RAW) {
    if (encLen !== payloadLen) {
      throw new Error(`ZWSHOT RAW length ${encLen} != ${payloadLen}`);
    }
  } else if (mode === ZWSHOT_MODE_RLE) {
    if (encLen === 0 || encLen > payloadLen) {
      throw new Error(`Bad ZWSHOT RLE encoded length ${encLen}`);
    }
  } else {
    throw new Error(`Unsupported ZWSHOT payload mode ${mode}`);
  }

  const contentLen = ZWSHOT_HEADER_LEN + encLen;
  if (data.length < contentLen) {
    throw new Error(`ZWSHOT truncated: ${data.length} B < ${contentLen} B`);
  }

  const encoded = data.subarray(ZWSHOT_HEADER_LEN, contentLen);
  const payload = mode === ZWSHOT_MODE_RLE ? decodeZwShotRle(encoded, payloadLen) : encoded;

  const palette = payload.slice(0, palLen);
  const framebuffer = payload.slice(palLen, palLen + fbLen);

  if (crc32(palette) !== palCrc) {
    throw new Error("ZWSHOT palette CRC32 mismatch");
  }
  if (crc32(framebuffer) !== fbCrc) {
    throw new Error("ZWSHOT framebuffer CRC32 mismatch");
  }

  // Convert RGB565 LE palette to 8-bit RGB LUT
  const lut = new Uint8Array(256 * 3);
  const entries = Math.min(256, palLen >> 1);
  for (let i = 0; i < entries; i++) {
    const lo = palette[i * 2] ?? 0;
    const hi = palette[i * 2 + 1] ?? 0;
    const rgb565 = lo | (hi << 8);
    const r5 = (rgb565 >> 11) & 0x1f;
    const g6 = (rgb565 >> 5) & 0x3f;
    const b5 = rgb565 & 0x1f;
    lut[i * 3] = Math.floor((r5 * 255 + 15) / 31);
    lut[i * 3 + 1] = Math.floor((g6 * 255 + 31) / 63);
    lut[i * 3 + 2] = Math.floor((b5 * 255 + 15) / 31);
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < framebuffer.length; i++) {
    const idx = (framebuffer[i] ?? 0) * 3;
    const p = i * 4;
    rgba[p] = lut[idx] ?? 0;
    rgba[p + 1] = lut[idx + 1] ?? 0;
    rgba[p + 2] = lut[idx + 2] ?? 0;
    rgba[p + 3] = 255;
  }

  return {
    version,
    width,
    height,
    mode: mode === ZWSHOT_MODE_RLE ? "rle" : "raw",
    encodedBytes: encLen,
    totalBytes: data.length,
    rgba,
    framebuffer,
    palette,
  };
}
