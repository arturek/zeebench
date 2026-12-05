import { describe, expect, it } from "vitest";
import { crc32 } from "../protocol/crc.ts";
import {
  PERSIST_FLASH_BASE,
  ZWFLSH_HEADER_LEN,
  ZWFLSH_VERSION,
  buildPersistManifest,
  isZwFlash,
  parseZwFlash,
} from "./zwflsh.ts";

describe("ZWFLSH persistent flash backup parser", () => {
  it("verifies CRC32 and builds a SHA-256 manifest for covered regions", async () => {
    const payload = new Uint8Array(0x2800); // covers factory info, settings, scope cal, DMM cal
    for (let i = 0; i < payload.length; i++) payload[i] = i & 0xff;

    const buf = new Uint8Array(ZWFLSH_HEADER_LEN + payload.length);
    buf.set(new TextEncoder().encode("ZWFLSH\0\0"), 0);
    const dv = new DataView(buf.buffer);
    dv.setUint32(8, ZWFLSH_VERSION, true);
    dv.setUint32(12, PERSIST_FLASH_BASE, true);
    dv.setUint32(16, payload.length, true);
    dv.setUint32(20, 0x08000000, true); // flashBase
    dv.setUint32(24, 0x00100000, true); // flashSize
    dv.setUint32(28, crc32(payload), true);
    buf.set(payload, ZWFLSH_HEADER_LEN);

    expect(isZwFlash(buf)).toBe(true);
    const parsed = parseZwFlash(buf);
    expect(parsed.length).toBe(payload.length);
    expect(parsed.flashBase).toBe(0x08000000);
    expect(parsed.flashSize).toBe(0x00100000);

    const manifest = await buildPersistManifest(parsed);
    expect(manifest.regions.length).toBe(4);
    expect(manifest.flashBaseHex).toBe("0x08000000");
    expect(manifest.regions[0]?.label).toBe("factory info / UUID");
    expect(manifest.sha256.length).toBe(64);
  });
});
