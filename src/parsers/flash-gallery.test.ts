import { describe, expect, it } from "vitest";
import { crc32 } from "../protocol/crc.ts";
import {
  FPGA_PREVIEW_SLOT_BASE,
  FPGA_PREVIEW_TAG_OFFSET,
  FPGA_SLOT_ADDRS,
  FPGA_SLOT_COMMIT,
  FPGA_SLOT_HEADER_LEN,
  FPGA_SLOT_SIZE,
  GALLERY_MAX_SLOTS,
  GALLERY_REGION_ADDR,
  GALLERY_REGION_LEN,
  GALLERY_SLOTS_ADDR,
  GALLERY_SLOT_SIZE,
  GALLERY_WITH_FPGA_REGION_ADDR,
  GALLERY_WITH_FPGA_REGION_LEN,
  extractGallerySlotsFromBytes,
  extractGallerySlotsFromFlashRegions,
  gallerySlotFilename,
  isValidGallerySlot,
  parseFpgaFlashSlot,
  parseFpgaFlashSlotHeader,
  parseFpgaPreviewTag,
} from "./flash-gallery.ts";
import { SETTINGS_OFFSET } from "./screenshot.ts";
import { buildZipArchive } from "./zip.ts";
import {
  ZWDUMP_ENC_RAW,
  ZWDUMP_FLAG_FULL,
  ZWDUMP_HEADER_LEN,
  ZWDUMP_MEAS_LEN,
  ZWDUMP_SETTINGS_LEN,
  ZWDUMP_STATE_LEN,
} from "./zwdump.ts";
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

function makeTestZwDump(timebaseIndex = 17, timebaseNs = 500_000, sampleCount = 1200): Uint8Array {
  const ch1 = new Uint8Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    ch1[i] = Math.round(128 + 40 * Math.sin((2 * Math.PI * i) / 100));
  }
  const settings = new Uint8Array(ZWDUMP_SETTINGS_LEN);
  const sdv = new DataView(settings.buffer);
  sdv.setUint8(2, 0);
  sdv.setUint8(16, timebaseIndex);
  sdv.setBigUint64(20, BigInt(timebaseNs), true);
  sdv.setUint32(68, 1_000_000, true);
  const meas1 = new Uint8Array(ZWDUMP_MEAS_LEN);
  const meas2 = new Uint8Array(ZWDUMP_MEAS_LEN);

  const total = ZWDUMP_HEADER_LEN + ch1.length + ZWDUMP_STATE_LEN;
  const out = new Uint8Array(total);
  out.set(new TextEncoder().encode("ZWDUMP\0\0"), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, 5, true);
  dv.setUint32(12, ZWDUMP_FLAG_FULL, true);
  dv.setUint32(16, ch1.length, true);
  dv.setUint32(20, 0, true);
  dv.setUint32(24, 1, true);
  dv.setUint32(28, 20_000_000, true);
  dv.setUint32(32, timebaseNs, true);
  dv.setUint32(36, 0, true);
  dv.setUint32(40, crc32(ch1), true);
  dv.setUint32(44, 0, true);
  dv.setUint32(48, ch1.length, true);
  dv.setUint32(52, 1024, true);
  dv.setUint32(56, Math.max(1, Math.ceil(total / 1024)), true);
  dv.setUint32(64, ZWDUMP_SETTINGS_LEN, true);
  dv.setUint32(68, crc32(settings), true);
  dv.setUint32(72, ZWDUMP_MEAS_LEN, true);
  dv.setUint32(76, crc32(meas1), true);
  dv.setUint32(80, ZWDUMP_MEAS_LEN, true);
  dv.setUint32(84, crc32(meas2), true);
  dv.setUint32(88, ZWDUMP_STATE_LEN, true);
  dv.setUint32(92, ZWDUMP_ENC_RAW, true);
  dv.setUint32(96, ch1.length, true);
  dv.setUint32(100, 1000, true);
  dv.setInt32(104, 0, true);
  dv.setUint32(108, 300, true);
  dv.setUint32(112, 0, true);
  dv.setUint32(116, Math.floor(sampleCount / 2), true);
  out.set(ch1, ZWDUMP_HEADER_LEN);
  const stOff = ZWDUMP_HEADER_LEN + ch1.length;
  out.set(settings, stOff);
  out.set(meas1, stOff + ZWDUMP_SETTINGS_LEN);
  out.set(meas2, stOff + ZWDUMP_SETTINGS_LEN + ZWDUMP_MEAS_LEN);
  return out;
}

function makeFpgaFlashSlot(slot: number, sequence: number, zwDump: Uint8Array): Uint8Array {
  const buf = new Uint8Array(FPGA_SLOT_SIZE).fill(0xff);
  buf.set(new TextEncoder().encode("ZWFCAP\0\0"), 0);
  const dv = new DataView(buf.buffer);
  dv.setUint32(8, 1, true);
  dv.setUint32(12, FPGA_SLOT_HEADER_LEN, true);
  dv.setUint32(16, sequence, true);
  dv.setUint32(20, zwDump.length, true);
  dv.setUint32(24, crc32(zwDump), true);
  dv.setUint32(28, slot, true);
  dv.setUint32(32, crc32(buf.subarray(0, 32)), true);
  dv.setUint32(36, FPGA_SLOT_COMMIT, true);
  buf.set(zwDump, FPGA_SLOT_HEADER_LEN);
  return buf;
}

function makePreviewSlot(fpgaSlot: number, sequence: number, timebaseIndex = 17, timebaseNs = 500_000): Uint8Array {
  const buf = makeValidSlot(timebaseIndex, timebaseNs, false);
  const off = FPGA_PREVIEW_TAG_OFFSET;
  buf.set(new TextEncoder().encode("ZWFP"), off);
  const dv = new DataView(buf.buffer, off, 20);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, fpgaSlot, true);
  dv.setUint32(12, sequence, true);
  dv.setUint32(16, crc32(buf.subarray(off, off + 16)), true);
  return buf;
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
    expect(res.slots[0]!.packet?.scopeState.timebaseLabel).toBe("500µs");
    expect(res.slots[0]!.capture.ch2).not.toBeNull();
    expect(gallerySlotFilename(res.slots[0]!)).toBe("slot_01_500us.png");

    expect(res.slots[1]!.slotNumber).toBe(10);
    expect(res.slots[1]!.packet?.scopeState.timebaseLabel).toBe("1µs");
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

  it("checks legacy Slot 0 headers before fetching or offering a full backup", () => {
    const dump = makeTestZwDump(18, 1_000_000);
    const slot = makeFpgaFlashSlot(0, 42, dump);
    const header = slot.subarray(0, FPGA_SLOT_HEADER_LEN);
    expect(parseFpgaFlashSlotHeader(header, 0)?.captureLen).toBe(dump.length);
    expect(parseFpgaFlashSlotHeader(header, 1)).toBeNull();
    expect(parseFpgaFlashSlotHeader(header.subarray(1), 0)).toBeNull();
    slot[FPGA_SLOT_HEADER_LEN] = slot[FPGA_SLOT_HEADER_LEN]! ^ 1;
    expect(parseFpgaFlashSlot(slot, 0)).toBeNull();
    header[16] = header[16]! ^ 1;
    expect(parseFpgaFlashSlotHeader(header, 0)).toBeNull();
  });

  it("validates ZWFCAP FPGA flash slots and ZWFP preview tags", () => {
    const dump = makeTestZwDump(18, 1_000_000);
    const validSlot = makeFpgaFlashSlot(1, 42, dump);
    const parsed = parseFpgaFlashSlot(validSlot, 1);
    expect(parsed).not.toBeNull();
    if (!parsed) throw new Error("Expected parsed FPGA slot");
    expect(parsed.fpgaSlot).toBe(1);
    expect(parsed.sequence).toBe(42);
    expect(parsed.dump.rawCh1.length).toBe(1200);

    // Wrong expected slot
    expect(parseFpgaFlashSlot(validSlot, 2)).toBeNull();

    // Invalidated commit word (0)
    const invalidated = validSlot.slice();
    invalidated.fill(0, 36, 40);
    expect(parseFpgaFlashSlot(invalidated, 1)).toBeNull();

    // Bad payload CRC
    const badCrc = validSlot.slice();
    badCrc[FPGA_SLOT_HEADER_LEN + 5] = (badCrc[FPGA_SLOT_HEADER_LEN + 5] ?? 0) ^ 0xff;
    expect(parseFpgaFlashSlot(badCrc, 1)).toBeNull();

    // Preview tag validation
    const preview = makePreviewSlot(0, 15, 17, 500_000);
    expect(parseFpgaPreviewTag(preview)).toEqual({ fpgaSlot: 0, sequence: 15 });
    const badPreview = preview.slice();
    badPreview[FPGA_PREVIEW_TAG_OFFSET + 19] = (badPreview[FPGA_PREVIEW_TAG_OFFSET + 19] ?? 0) ^ 0xff;
    expect(parseFpgaPreviewTag(badPreview)).toBeNull();
  });

  it("extracts F1-F3 FPGA slots from GALLERY_WITH_FPGA_REGION and 1 MB .bin dumps", () => {
    // 1) Extended gallery region (0x080BF000..0x080FE000): Slot 0 preview-only (seq 10), Slot 1 full (seq 30), Slot 2 full (seq 20), plus normal slot #1
    const region = new Uint8Array(GALLERY_WITH_FPGA_REGION_LEN).fill(0xff);
    const normalOff = GALLERY_SLOTS_ADDR - GALLERY_WITH_FPGA_REGION_ADDR;
    region.set(makeValidSlot(9, 1_000, false), normalOff);
    region.set(makePreviewSlot(0, 10, 17, 500_000), normalOff + (FPGA_PREVIEW_SLOT_BASE + 0) * GALLERY_SLOT_SIZE);
    region.set(makePreviewSlot(1, 30, 18, 1_000_000), normalOff + (FPGA_PREVIEW_SLOT_BASE + 1) * GALLERY_SLOT_SIZE);
    region.set(makePreviewSlot(2, 20, 19, 2_000_000), normalOff + (FPGA_PREVIEW_SLOT_BASE + 2) * GALLERY_SLOT_SIZE);

    const dump1 = makeTestZwDump(18, 1_000_000, 1500);
    const dump2 = makeTestZwDump(19, 2_000_000, 1800);
    region.set(makeFpgaFlashSlot(1, 30, dump1), FPGA_SLOT_ADDRS[1] - GALLERY_WITH_FPGA_REGION_ADDR);
    region.set(makeFpgaFlashSlot(2, 20, dump2), FPGA_SLOT_ADDRS[2] - GALLERY_WITH_FPGA_REGION_ADDR);

    const zw = wrapZwFlash(region, GALLERY_WITH_FPGA_REGION_ADDR);
    const res = extractGallerySlotsFromBytes(zw, "gallery_fpga.zwflsh");
    expect(res.fpgaSlotsScanned).toBe(2);
    expect(res.fpgaFullCount).toBe(2);
    expect(res.slots.length).toBe(4);

    // Sorted newest-first: F1 (seq 30, full), F2 (seq 20, full), F3 (seq 10, preview), then Slot #01
    expect(res.slots[0]!.kind).toBe("fpga");
    expect(res.slots[0]!.fpgaLabel).toBe("F1");
    expect(res.slots[0]!.fpgaFullData).toBe(true);
    expect(res.slots[0]!.dump?.rawCh1.length).toBe(1500);
    expect(gallerySlotFilename(res.slots[0]!, "zwdump")).toBe("fpga_f1_1ms.zwdump");
    expect(gallerySlotFilename(res.slots[0]!)).toBe("fpga_f1_1ms.png");

    expect(res.slots[1]!.kind).toBe("fpga");
    expect(res.slots[1]!.fpgaLabel).toBe("F2");
    expect(res.slots[1]!.fpgaFullData).toBe(true);
    expect(res.slots[1]!.dump?.rawCh1.length).toBe(1800);

    expect(res.slots[2]!.kind).toBe("fpga");
    expect(res.slots[2]!.fpgaLabel).toBe("F3");
    expect(res.slots[2]!.fpgaFullData).toBe(false);
    expect(res.slots[2]!.packet).not.toBeNull();

    expect(res.slots[3]!.kind).toBe("screenshot");
    expect(res.slots[3]!.slotNumber).toBe(1);

    // 2) Full 1 MB .bin dump includes Slot 0 (0x08087000) as full FPGA data
    const full1Mb = new Uint8Array(0x100000).fill(0xff);
    const dump0 = makeTestZwDump(17, 500_000, 2000);
    full1Mb.set(makeFpgaFlashSlot(0, 40, dump0), FPGA_SLOT_ADDRS[0] - 0x08000000);
    full1Mb.set(makeFpgaFlashSlot(1, 30, dump1), FPGA_SLOT_ADDRS[1] - 0x08000000);
    const res1Mb = extractGallerySlotsFromBytes(full1Mb, "full.bin");
    expect(res1Mb.fpgaSlotsScanned).toBe(3);
    expect(res1Mb.fpgaFullCount).toBe(2);
    expect(res1Mb.slots[0]!.fpgaLabel).toBe("F1");
    expect(res1Mb.slots[0]!.dump?.rawCh1.length).toBe(2000);
    expect(res1Mb.slots[1]!.fpgaLabel).toBe("F2");
  });

  it("merges GALLERY_WITH_FPGA_REGION and separate Slot 0 region via extractGallerySlotsFromFlashRegions", () => {
    const region = new Uint8Array(GALLERY_WITH_FPGA_REGION_LEN).fill(0xff);
    const normalOff = GALLERY_SLOTS_ADDR - GALLERY_WITH_FPGA_REGION_ADDR;
    region.set(makePreviewSlot(0, 50, 17, 500_000), normalOff + (FPGA_PREVIEW_SLOT_BASE + 0) * GALLERY_SLOT_SIZE);
    region.set(makePreviewSlot(1, 30, 18, 1_000_000), normalOff + (FPGA_PREVIEW_SLOT_BASE + 1) * GALLERY_SLOT_SIZE);
    region.set(makePreviewSlot(2, 20, 19, 2_000_000), normalOff + (FPGA_PREVIEW_SLOT_BASE + 2) * GALLERY_SLOT_SIZE);

    const dump0 = makeTestZwDump(17, 500_000, 2100);
    const dump1 = makeTestZwDump(18, 1_000_000, 1500);
    const dump2 = makeTestZwDump(19, 2_000_000, 1800);
    region.set(makeFpgaFlashSlot(1, 30, dump1), FPGA_SLOT_ADDRS[1] - GALLERY_WITH_FPGA_REGION_ADDR);
    region.set(makeFpgaFlashSlot(2, 20, dump2), FPGA_SLOT_ADDRS[2] - GALLERY_WITH_FPGA_REGION_ADDR);

    const slot0Region = makeFpgaFlashSlot(0, 50, dump0);

    const merged = extractGallerySlotsFromFlashRegions(
      [
        { baseAddr: GALLERY_WITH_FPGA_REGION_ADDR, payload: region },
        { baseAddr: FPGA_SLOT_ADDRS[0], payload: slot0Region },
      ],
      "Merged USB Flash",
    );

    expect(merged.fpgaSlotsScanned).toBe(3);
    expect(merged.fpgaFullCount).toBe(3);
    expect(merged.slots.length).toBe(3);
    expect(merged.slots.every((s) => s.kind === "fpga" && s.fpgaFullData)).toBe(true);
    expect(merged.slots[0]!.fpgaLabel).toBe("F1");
    expect(merged.slots[0]!.dump?.rawCh1.length).toBe(2100);
    expect(merged.slots[1]!.fpgaLabel).toBe("F2");
    expect(merged.slots[1]!.dump?.rawCh1.length).toBe(1500);
    expect(merged.slots[2]!.fpgaLabel).toBe("F3");
    expect(merged.slots[2]!.dump?.rawCh1.length).toBe(1800);
  });
});
