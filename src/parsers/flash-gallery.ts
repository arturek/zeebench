/**
 * Bulk Gallery screenshot & saved FPGA waveform extractor from Zeeweii persistent flash memory:
 *  - Screenshot index sector: 0x080BF000 (4,096 B)
 *  - Screenshot slots region: 0x080C0000..0x080DF7FF (63 x 2,048 B = 129,024 B)
 *    - Slots 60..62 hold FPGA preview records tagged with a 20 B `ZWFP` trailer at offset 0x700
 *  - Saved FPGA waveform slots (ZeeTweak 5.1+, 3 x 60 KiB = 61,440 B each, `ZWFCAP\0\0` + `ZWDUMP\0\0`):
 *    - Slot 0: 0x08087000..0x08095FFF (outside persistent 0x08096000+ window; present in 1 MB dumps)
 *    - Slot 1: 0x080E0000..0x080EEFFF (inside persistent window)
 *    - Slot 2: 0x080EF000..0x080FDFFF (inside persistent window)
 *
 * Works with live `0x17 PERSIST` USB reads, offline `.zwflsh` backup containers,
 * and raw `.bin` persistent or full 1 MB W806 flash dumps.
 */

import {
  captureFromScreenshotPacket,
  captureFromZwDump,
  type CaptureItem,
} from "../model/capture.ts";
import { asciiMatches } from "../protocol/bytes.ts";
import { crc32 } from "../protocol/crc.ts";
import {
  SCREENSHOT_SIZE,
  SETTINGS_OFFSET,
  parseOscSettings,
  parseScreenshot,
  type DeviceVariant,
  type ScreenshotPacket,
} from "./screenshot.ts";
import { TIMEBASE_LABELS, VDIV_BASE_UV } from "./units.ts";
import { parseZwDump, type ZwDumpCapture } from "./zwdump.ts";
import {
  PERSIST_FLASH_BASE,
  PERSIST_FLASH_LIMIT,
  isZwFlash,
  parseZwFlash,
  type ZwFlashDump,
} from "./zwflsh.ts";

export const GALLERY_INDEX_ADDR = 0x080bf000;
export const GALLERY_INDEX_LEN = 0x001000; // 4,096 B
export const GALLERY_SLOTS_ADDR = 0x080c0000;
export const GALLERY_SLOT_SIZE = SCREENSHOT_SIZE; // 2,048 B
export const GALLERY_MAX_SLOTS = 63;
export const GALLERY_SLOTS_LEN = GALLERY_MAX_SLOTS * GALLERY_SLOT_SIZE; // 129,024 B (0x1F800)
export const GALLERY_REGION_ADDR = GALLERY_INDEX_ADDR;
export const GALLERY_REGION_LEN = GALLERY_INDEX_LEN + GALLERY_SLOTS_LEN; // 133,120 B (0x20800)

export const FPGA_SLOT_COUNT = 3;
export const FPGA_SLOT_SIZE = 0x00f000; // 61,440 B
export const FPGA_SLOT_HEADER_LEN = 64;
export const FPGA_SLOT_COMMIT = 0x45564153; // "SAVE" LE
export const FPGA_SLOT_ADDRS = [0x08087000, 0x080e0000, 0x080ef000] as const;
export const FPGA_PREVIEW_SLOT_BASE = 60;
export const FPGA_PREVIEW_TAG_OFFSET = 0x700;
export const FPGA_PREVIEW_TAG_LEN = 20;
export const GALLERY_WITH_FPGA_REGION_ADDR = GALLERY_INDEX_ADDR;
export const GALLERY_WITH_FPGA_REGION_LEN =
  FPGA_SLOT_ADDRS[2] + FPGA_SLOT_SIZE - GALLERY_INDEX_ADDR; // 258,048 B (0x3F000)

const FPGA_SLOT_MIN_CAPTURE_LEN = 128 + 340 + 2 * 100; // 668 B

export interface ParsedFpgaFlashSlot {
  fpgaSlot: number;
  sequence: number;
  rawZwDumpBytes: Uint8Array;
  dump: ZwDumpCapture;
}

export interface FlashGallerySlot {
  kind: "screenshot" | "fpga";
  /** 0-based flash slot index (0..62; FPGA preview slots use 60..62). */
  slotIndex: number;
  /** 1-based display slot number (1..63). */
  slotNumber: number;
  /** Absolute W806 flash address (full FPGA slot address when `fpgaFullData`, else Gallery slot address). */
  flashAddr: number;
  /** Raw `ZWDUMP\0\0` bytes when `fpgaFullData` is true, else 2048-byte Gallery screenshot record. */
  rawBytes: Uint8Array;
  packet: ScreenshotPacket | null;
  dump?: ZwDumpCapture;
  fpgaSlot?: number;
  fpgaLabel?: string;
  fpgaSequence?: number;
  fpgaFullData?: boolean;
  capture: CaptureItem;
}

export interface FlashGalleryResult {
  sourceLabel: string;
  slotsScanned: number;
  fpgaSlotsScanned: number;
  fpgaFullCount: number;
  slots: FlashGallerySlot[];
  elapsedMs?: number;
}

/**
 * Parse the 20-byte `ZWFP` preview tag at offset `0x700` inside a Gallery
 * preview slot (`60..62`) linking it to a saved FPGA waveform slot (`0..2`).
 */
export function parseFpgaPreviewTag(
  slotBytes: Uint8Array,
): { fpgaSlot: number; sequence: number } | null {
  if (slotBytes.length < FPGA_PREVIEW_TAG_OFFSET + FPGA_PREVIEW_TAG_LEN) return null;
  const off = FPGA_PREVIEW_TAG_OFFSET;
  if (!asciiMatches(slotBytes, off, "ZWFP")) return null;
  const dv = new DataView(slotBytes.buffer, slotBytes.byteOffset + off, FPGA_PREVIEW_TAG_LEN);
  const version = dv.getUint32(4, true);
  const fpgaSlot = dv.getUint32(8, true);
  const sequence = dv.getUint32(12, true);
  const wantCrc = dv.getUint32(16, true);
  if (version !== 1 || fpgaSlot >= FPGA_SLOT_COUNT || sequence === 0) return null;
  const gotCrc = crc32(slotBytes.subarray(off, off + 16));
  if (gotCrc !== wantCrc) return null;
  return { fpgaSlot, sequence };
}

/**
 * Check for a committed legacy FPGA slot header without reading its payload.
 */
export function parseFpgaFlashSlotHeader(
  slotBytes: Uint8Array,
  expectedSlot?: number,
): { fpgaSlot: number; sequence: number; captureLen: number; captureCrc: number } | null {
  if (slotBytes.length < FPGA_SLOT_HEADER_LEN) return null;
  if (
    !asciiMatches(slotBytes, 0, "ZWFCAP") ||
    slotBytes[6] !== 0 ||
    slotBytes[7] !== 0
  ) {
    return null;
  }

  const dv = new DataView(slotBytes.buffer, slotBytes.byteOffset, FPGA_SLOT_HEADER_LEN);
  const version = dv.getUint32(8, true);
  const headerLen = dv.getUint32(12, true);
  const sequence = dv.getUint32(16, true);
  const captureLen = dv.getUint32(20, true);
  const captureCrc = dv.getUint32(24, true);
  const fpgaSlot = dv.getUint32(28, true);
  const headerCrc = dv.getUint32(32, true);
  const commit = dv.getUint32(36, true);

  if (version !== 1 || headerLen !== FPGA_SLOT_HEADER_LEN) return null;
  if (fpgaSlot >= FPGA_SLOT_COUNT) return null;
  if (expectedSlot !== undefined && fpgaSlot !== expectedSlot) return null;
  if (commit !== FPGA_SLOT_COMMIT || sequence === 0) return null;
  if (
    captureLen <= FPGA_SLOT_MIN_CAPTURE_LEN ||
    captureLen > FPGA_SLOT_SIZE - FPGA_SLOT_HEADER_LEN
  ) {
    return null;
  }
  for (let i = 40; i < FPGA_SLOT_HEADER_LEN; i++) {
    if (slotBytes[i] !== 0xff) return null;
  }
  if (crc32(slotBytes.subarray(0, 32)) !== headerCrc) return null;
  return { fpgaSlot, sequence, captureLen, captureCrc };
}

/** Validate a legacy FPGA slot and decode the waveform it contains. */
export function parseFpgaFlashSlot(
  slotBytes: Uint8Array,
  expectedSlot?: number,
): ParsedFpgaFlashSlot | null {
  if (slotBytes.length < FPGA_SLOT_SIZE) return null;
  const header = parseFpgaFlashSlotHeader(slotBytes, expectedSlot);
  if (!header) return null;
  const { fpgaSlot, sequence, captureLen, captureCrc } = header;

  const rawZwDumpBytes = slotBytes.slice(
    FPGA_SLOT_HEADER_LEN,
    FPGA_SLOT_HEADER_LEN + captureLen,
  );
  if (crc32(rawZwDumpBytes) !== captureCrc) return null;

  try {
    const dump = parseZwDump(rawZwDumpBytes);
    return { fpgaSlot, sequence, rawZwDumpBytes, dump };
  } catch {
    return null;
  }
}

/**
 * Validate whether a 2048-byte flash slot holds a real saved Gallery screenshot
 * (rejecting erased 0xFF NOR flash, blank 0x00 memory, and corrupted headers).
 */
export function isValidGallerySlot(
  slot: Uint8Array,
  variant: DeviceVariant = "dso3d12",
): boolean {
  if (slot.length < GALLERY_SLOT_SIZE) return false;

  // Reject erased (all 0xFF) or blank (all 0x00) CH1 waveform bytes
  let allFF = true;
  let allZero = true;
  for (let i = 0; i < 600; i++) {
    const b = slot[i]!;
    if (b !== 0xff) allFF = false;
    if (b !== 0x00) allZero = false;
    if (!allFF && !allZero) break;
  }
  if (allFF || allZero) return false;

  // Check ch2Enabled flag byte is boolean (0 or 1, not erased 0xFF)
  const ch2Flag = slot[SETTINGS_OFFSET + 2] ?? 0xff;
  if (ch2Flag > 1) return false;

  const s = parseOscSettings(slot, variant, SETTINGS_OFFSET);
  if (TIMEBASE_LABELS[s.timebaseIndex] === undefined) return false;
  if (!Number.isFinite(s.timebaseNsPerDiv) || s.timebaseNsPerDiv <= 0 || s.timebaseNsPerDiv > 10_000_000_000) {
    return false;
  }
  if (VDIV_BASE_UV[s.ch1.vdivIndex] === undefined) return false;
  if (!Number.isFinite(s.ch1.voltScaleUv) || s.ch1.voltScaleUv <= 0 || s.ch1.voltScaleUv > 100_000_000) {
    return false;
  }
  if (s.ch1.coupling > 1 || s.ch1.probeMode > 2) return false;
  if (s.ch2.enabled && (s.ch2.coupling > 1 || s.ch2.probeMode > 2)) return false;

  return true;
}

export interface FlashRegionSlice {
  baseAddr: number;
  payload: Uint8Array;
}

/**
 * Extract all valid Gallery waveform slots and saved FPGA slots covered by one
 * or more flash buffers mapped at their respective `baseAddr`s.
 */
export function extractGallerySlotsFromFlashRegions(
  regions: readonly FlashRegionSlice[],
  sourceLabel: string,
  variant: DeviceVariant = "dso3d12",
  elapsedMs?: number,
): FlashGalleryResult {
  const fpgaBySlot = new Map<number, ParsedFpgaFlashSlot>();
  let fpgaSlotsScanned = 0;

  for (let slot = 0; slot < FPGA_SLOT_COUNT; slot++) {
    const addr = FPGA_SLOT_ADDRS[slot]!;
    const region = regions.find(
      (r) => addr >= r.baseAddr && addr + FPGA_SLOT_SIZE <= r.baseAddr + r.payload.length,
    );
    if (!region) continue;
    const offset = addr - region.baseAddr;
    fpgaSlotsScanned++;
    const parsed = parseFpgaFlashSlot(
      region.payload.subarray(offset, offset + FPGA_SLOT_SIZE),
      slot,
    );
    if (parsed) fpgaBySlot.set(slot, parsed);
  }

  const previewByFpgaSlot = new Map<
    number,
    { slotIndex: number; flashAddr: number; rawBytes: Uint8Array; packet: ScreenshotPacket; sequence: number }
  >();
  const normalSlots: FlashGallerySlot[] = [];
  let slotsScanned = 0;

  for (let idx = 0; idx < GALLERY_MAX_SLOTS; idx++) {
    const flashAddr = GALLERY_SLOTS_ADDR + idx * GALLERY_SLOT_SIZE;
    const region = regions.find(
      (r) =>
        flashAddr >= r.baseAddr &&
        flashAddr + GALLERY_SLOT_SIZE <= r.baseAddr + r.payload.length,
    );
    if (!region) continue;
    const offset = flashAddr - region.baseAddr;

    slotsScanned++;
    const slotBytes = region.payload.slice(offset, offset + GALLERY_SLOT_SIZE);
    if (idx >= FPGA_PREVIEW_SLOT_BASE) {
      const tag = parseFpgaPreviewTag(slotBytes);
      if (tag && tag.fpgaSlot === idx - FPGA_PREVIEW_SLOT_BASE && isValidGallerySlot(slotBytes, variant)) {
        const packet = parseScreenshot(slotBytes, variant);
        previewByFpgaSlot.set(tag.fpgaSlot, {
          slotIndex: idx,
          flashAddr,
          rawBytes: slotBytes,
          packet,
          sequence: tag.sequence,
        });
        continue;
      }
    }
    if (!isValidGallerySlot(slotBytes, variant)) continue;

    const packet = parseScreenshot(slotBytes, variant);
    const slotNumber = idx + 1;
    const slotTag = String(slotNumber).padStart(2, "0");
    const title = `Slot #${slotTag} (${packet.scopeState.timebaseLabel}/div)`;
    const capture = captureFromScreenshotPacket(packet, slotBytes, title);

    normalSlots.push({
      kind: "screenshot",
      slotIndex: idx,
      slotNumber,
      flashAddr,
      rawBytes: slotBytes,
      packet,
      capture,
    });
  }

  interface PendingFpgaSlot {
    fpgaSlot: number;
    sequence: number;
    full: ParsedFpgaFlashSlot | null;
    preview: {
      slotIndex: number;
      flashAddr: number;
      rawBytes: Uint8Array;
      packet: ScreenshotPacket;
      sequence: number;
    } | null;
  }

  const pendingFpga: PendingFpgaSlot[] = [];
  for (let fpgaSlot = 0; fpgaSlot < FPGA_SLOT_COUNT; fpgaSlot++) {
    const full = fpgaBySlot.get(fpgaSlot) ?? null;
    const preview = previewByFpgaSlot.get(fpgaSlot) ?? null;
    if (!full && !preview) continue;
    pendingFpga.push({
      fpgaSlot,
      sequence: full ? full.sequence : preview!.sequence,
      full,
      preview,
    });
  }

  pendingFpga.sort((a, b) => ((b.sequence - a.sequence) | 0));

  let fpgaFullCount = 0;
  const fpgaSlots: FlashGallerySlot[] = pendingFpga.map((entry, idx) => {
    const fpgaLabel = `F${idx + 1}`;
    const slotIndex = FPGA_PREVIEW_SLOT_BASE + entry.fpgaSlot;
    const slotNumber = slotIndex + 1;
    if (entry.full) {
      fpgaFullCount++;
      const tb = entry.full.dump.scopeState.timebaseLabel;
      const title = `${fpgaLabel} FPGA (${tb}/div)`;
      const capture = captureFromZwDump(
        entry.full.dump,
        entry.full.rawZwDumpBytes,
        title,
      );
      return {
        kind: "fpga",
        slotIndex,
        slotNumber,
        flashAddr: FPGA_SLOT_ADDRS[entry.fpgaSlot]!,
        rawBytes: entry.full.rawZwDumpBytes,
        packet:
          entry.preview && entry.preview.sequence === entry.full.sequence
            ? entry.preview.packet
            : null,
        dump: entry.full.dump,
        fpgaSlot: entry.fpgaSlot,
        fpgaLabel,
        fpgaSequence: entry.sequence,
        fpgaFullData: true,
        capture,
      };
    }

    const prev = entry.preview!;
    const tb = prev.packet.scopeState.timebaseLabel;
    const title = `${fpgaLabel} Preview (${tb}/div)`;
    const capture = captureFromScreenshotPacket(prev.packet, prev.rawBytes, title);
    return {
      kind: "fpga",
      slotIndex,
      slotNumber,
      flashAddr: prev.flashAddr,
      rawBytes: prev.rawBytes,
      packet: prev.packet,
      fpgaSlot: entry.fpgaSlot,
      fpgaLabel,
      fpgaSequence: entry.sequence,
      fpgaFullData: false,
      capture,
    };
  });

  return {
    sourceLabel,
    slotsScanned,
    fpgaSlotsScanned,
    fpgaFullCount,
    slots: [...fpgaSlots, ...normalSlots],
    elapsedMs,
  };
}

/**
 * Extract all valid Gallery waveform slots and saved FPGA slots covered by a
 * flash buffer mapped at `baseAddr`.
 */
export function extractGallerySlotsFromMappedFlash(
  payload: Uint8Array,
  baseAddr: number,
  sourceLabel: string,
  variant: DeviceVariant = "dso3d12",
  elapsedMs?: number,
): FlashGalleryResult {
  return extractGallerySlotsFromFlashRegions(
    [{ baseAddr, payload }],
    sourceLabel,
    variant,
    elapsedMs,
  );
}

/**
 * Extract all valid Gallery screenshots and saved FPGA slots from a parsed `ZWFLSH` container.
 */
export function extractGallerySlotsFromZwFlash(
  dump: ZwFlashDump,
  sourceLabel = "ZWFLSH Flash Backup",
  variant: DeviceVariant = "dso3d12",
  elapsedMs?: number,
): FlashGalleryResult {
  return extractGallerySlotsFromMappedFlash(dump.payload, dump.addr, sourceLabel, variant, elapsedMs);
}

/**
 * Extract Gallery screenshots and saved FPGA slots from either a `.zwflsh`
 * container or a raw `.bin` flash image.
 */
export function extractGallerySlotsFromBytes(
  bytes: Uint8Array,
  sourceLabel: string,
  variant: DeviceVariant = "dso3d12",
): FlashGalleryResult {
  if (isZwFlash(bytes)) {
    const dump = parseZwFlash(bytes);
    return extractGallerySlotsFromZwFlash(dump, sourceLabel, variant);
  }

  if (bytes.length === FPGA_SLOT_SIZE) {
    const parsed = parseFpgaFlashSlot(bytes);
    if (parsed) {
      const tb = parsed.dump.scopeState.timebaseLabel;
      const fpgaLabel = "F1";
      const capture = captureFromZwDump(
        parsed.dump,
        parsed.rawZwDumpBytes,
        `${fpgaLabel} FPGA (${tb}/div)`,
      );
      return {
        sourceLabel,
        slotsScanned: 0,
        fpgaSlotsScanned: 1,
        fpgaFullCount: 1,
        slots: [
          {
            kind: "fpga",
            slotIndex: FPGA_PREVIEW_SLOT_BASE + parsed.fpgaSlot,
            slotNumber: FPGA_PREVIEW_SLOT_BASE + parsed.fpgaSlot + 1,
            flashAddr: FPGA_SLOT_ADDRS[parsed.fpgaSlot]!,
            rawBytes: parsed.rawZwDumpBytes,
            packet: null,
            dump: parsed.dump,
            fpgaSlot: parsed.fpgaSlot,
            fpgaLabel,
            fpgaSequence: parsed.sequence,
            fpgaFullData: true,
            capture,
          },
        ],
      };
    }
  }

  // Raw .bin heuristic based on standard W806 flash window sizes
  const persistLen = PERSIST_FLASH_LIMIT - PERSIST_FLASH_BASE; // 430,080 B
  let baseAddr: number;
  if (bytes.length === persistLen) {
    baseAddr = PERSIST_FLASH_BASE;
  } else if (bytes.length === GALLERY_WITH_FPGA_REGION_LEN) {
    baseAddr = GALLERY_WITH_FPGA_REGION_ADDR;
  } else if (bytes.length === GALLERY_REGION_LEN) {
    baseAddr = GALLERY_REGION_ADDR;
  } else if (bytes.length === GALLERY_SLOTS_LEN) {
    baseAddr = GALLERY_SLOTS_ADDR;
  } else if (bytes.length === 0x100000) {
    // Full 1 MB W806 flash dump
    baseAddr = 0x08000000;
  } else if (
    bytes.length >= GALLERY_SLOT_SIZE &&
    bytes.length % GALLERY_SLOT_SIZE === 0 &&
    bytes.length <= GALLERY_SLOTS_LEN
  ) {
    baseAddr = GALLERY_SLOTS_ADDR;
  } else {
    throw new Error(
      `Unsupported flash image size (${bytes.length.toLocaleString()} B). Provide a .zwflsh backup, a 430,080 B persistent .bin, a 133,120 B or 258,048 B gallery .bin, or a 1 MB W806 dump.`,
    );
  }

  return extractGallerySlotsFromMappedFlash(bytes, baseAddr, sourceLabel, variant);
}

/** Build a clean filesystem-safe filename slug for a Gallery slot PNG or ZWDUMP. */
export function gallerySlotFilename(slot: FlashGallerySlot, ext = "png"): string {
  const tb = (slot.capture.scopeState?.timebaseLabel ?? "")
    .replace(/µ/g, "u")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  if (slot.kind === "fpga") {
    const tag = (slot.fpgaLabel ?? "f").toLowerCase();
    return `fpga_${tag}_${tb || "cap"}.${ext}`;
  }
  const num = String(slot.slotNumber).padStart(2, "0");
  return `slot_${num}_${tb || "cap"}.${ext}`;
}
