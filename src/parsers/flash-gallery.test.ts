import { describe, expect, it } from "vitest";
import { crc32 } from "../protocol/crc.ts";
import {
  GALLERY_MAX_SLOTS,
  GALLERY_REGION_ADDR,
  GALLERY_REGION_LEN,
  GALLERY_SLOTS_ADDR,
  GALLERY_SLOT_SIZE,
  extractGallerySlotsFromBytes,
  gallerySlotFilename,
  isValidGallerySlot,
} from "./flash-gallery.ts";
import { SETTINGS_OFFSET } from "./screenshot.ts";
import { buildZipArchive } from "./zip.ts";
import { PERSIST_FLASH_BASE, ZWFLSH_HEADER_LEN, ZWFLSH_VERSION } from "./zwflsh.ts";

function makeValidSlot(timebaseIndex = 17, timebaseNs = 500_000, ch2Enabled = true): Uint8Array {
  const buf = new Uint8Array(GALLERY_SLOT_SIZE);
  // Populate synthetic CH1 & CH2 envelopes
  for (let i = 0; i < 300; i++) {
    const y1 = Math.round(127 - 40 * Math.sin((2 * Math.PI * i) / 50));
    buf[i] = y1 - 2; // ch1 min
    buf[300 + i] = y1 + 2; // ch1 max
    const y2 = Math.round(127 + 25 * Math.cos((2 * Math.PI * i) / 50));
    buf[600 + i] = y2 - 1;
    buf[900 + i] = y2 + 1;
  }

  const dv = new DataView(buf.buffer);
  const at = (abs: number) => SETTINGS_OFFSET + (abs - SETTINGS_OFFSET);
  dv.setUint8(at(1200), 1); // runState = Run
  dv.setUint8(at(1202), ch2Enabled ? 1 : 0);
  dv.setUint8(at(1216), timebaseIndex);
  dv.setBigUint64(at(1220), BigInt(timebaseNs), true);
  dv.setUint8(at(1266), 10); // CH1 1V/div
  dv.setUint32(at(1268), 1_000_000, true);
  dv.setUint8(at(1304), 0); // DC
  dv.setUint8(at(1305), 0); // x1
  dv.setUint8(at(1328), 9); // CH2 500mV/div
  dv.setUint32(at(1332), 500_000, true);
  dv.setUint8(at(1368), 0);
  dv.setUint8(at(1369), 0);
  return buf;
}

function wrapZwFlash(payload: Uint8Array, addr: number): Uint8Array {
  const out = new Uint8Array(ZWFLSH_HEADER_LEN + payload.length);
  out.set(new TextEncoder().encode("ZWFLSH\0\0"), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, ZWFLSH_VERSION, true);
  dv.setUint32(12, addr, true);
  dv.setUint32(16, payload.length, true);
  dv.setUint32(20, 0x08000000, true);
  dv.setUint32(24, 0x00100000, true);
  dv.setUint32(28, crc32(payload), true);
  out.set(payload, ZWFLSH_HEADER_LEN);
  return out;
}

describe("Bulk Flash Gallery extractor & ZIP Store exporter", () => {
  it("rejects erased (0xFF) and blank (0x00) slots while accepting valid Gallery slots", () => {
    expect(isValidGallerySlot(new Uint8Array(GALLERY_SLOT_SIZE).fill(0xff))).toBe(false);
    expect(isValidGallerySlot(new Uint8Array(GALLERY_SLOT_SIZE).fill(0x00))).toBe(false);
    expect(isValidGallerySlot(makeValidSlot())).toBe(true);
  });

  it("extracts occupied slots from both gallery-only ZWFLSH and full raw persistent .bin", () => {
    // 1) Gallery-only ZWFLSH (0x080BF000..0x080DF800) with slots #1 and #10 populated, rest erased 0xFF
    const region = new Uint8Array(GALLERY_REGION_LEN).fill(0xff);
    const slot0Offset = GALLERY_SLOTS_ADDR - GALLERY_REGION_ADDR;
    region.set(makeValidSlot(17, 500_000, true), slot0Offset + 0 * GALLERY_SLOT_SIZE);
    region.set(makeValidSlot(9, 1_000, false), slot0Offset + 9 * GALLERY_SLOT_SIZE);

    const zw = wrapZwFlash(region, GALLERY_REGION_ADDR);
    const res = extractGallerySlotsFromBytes(zw, "test.zwflsh");
    expect(res.slotsScanned).toBe(GALLERY_MAX_SLOTS);
    expect(res.slots.length).toBe(2);
    expect(res.slots[0]!.slotNumber).toBe(1);
    expect(res.slots[0]!.packet.scopeState.timebaseLabel).toBe("500µs");
    expect(res.slots[0]!.capture.ch2).not.toBeNull();
    expect(gallerySlotFilename(res.slots[0]!)).toBe("slot_01_500us.png");

    expect(res.slots[1]!.slotNumber).toBe(10);
    expect(res.slots[1]!.packet.scopeState.timebaseLabel).toBe("1µs");
    expect(res.slots[1]!.capture.ch2).toBeNull();
    expect(gallerySlotFilename(res.slots[1]!)).toBe("slot_10_1us.png");

    // 2) Full 430,080 B raw persistent .bin starting at 0x08096000
    const fullPersist = new Uint8Array(0x080ff000 - PERSIST_FLASH_BASE).fill(0xff);
    const fullSlotOff = GALLERY_SLOTS_ADDR - PERSIST_FLASH_BASE;
    fullPersist.set(makeValidSlot(18, 1_000_000, true), fullSlotOff + 62 * GALLERY_SLOT_SIZE);
    const resBin = extractGallerySlotsFromBytes(fullPersist, "backup.bin");
    expect(resBin.slotsScanned).toBe(GALLERY_MAX_SLOTS);
    expect(resBin.slots.length).toBe(1);
    expect(resBin.slots[0]!.slotNumber).toBe(63);
    expect(resBin.slots[0]!.flashAddr).toBe(GALLERY_SLOTS_ADDR + 62 * GALLERY_SLOT_SIZE);
  });

  it("packages multiple files into a valid PKZIP Store archive with CRC-32 headers", () => {
    const f1 = new TextEncoder().encode("PNG-DATA-ONE");
    const f2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const zip = buildZipArchive([
      { name: "slot_01_500us.png", data: f1 },
      { name: "slot_02_1ms.png", data: f2 },
    ]);

    const dv = new DataView(zip.buffer);
    // First local file header signature PK\x03\x04
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint32(14, true)).toBe(crc32(f1) >>> 0);
    expect(dv.getUint32(18, true)).toBe(f1.length);

    // End of Central Directory signature PK\x05\x06 at tail - 22
    const eocd = zip.length - 22;
    expect(dv.getUint32(eocd, true)).toBe(0x06054b50);
    expect(dv.getUint16(eocd + 8, true)).toBe(2); // 2 entries
    expect(dv.getUint16(eocd + 10, true)).toBe(2);

    // Central directory starts with PK\x01\x02
    const cdOffset = dv.getUint32(eocd + 16, true);
    expect(dv.getUint32(cdOffset, true)).toBe(0x02014b50);
  });
});
