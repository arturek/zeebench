/**
 * Bulk Gallery screenshot extractor from Zeeweii persistent flash memory:
 *  - Screenshot index sector: 0x080BF000 (4,096 B)
 *  - Screenshot slots region: 0x080C0000..0x080DF7FF (63 x 2,048 B = 129,024 B)
 *
 * Works with live `0x17 PERSIST` USB reads, offline `.zwflsh` backup containers,
 * and raw `.bin` persistent or full 1 MB W806 flash dumps.
 */

import { captureFromScreenshotPacket, type CaptureItem } from "../model/capture.ts";
import {
  SCREENSHOT_SIZE,
  SETTINGS_OFFSET,
  parseOscSettings,
  parseScreenshot,
  type DeviceVariant,
  type ScreenshotPacket,
} from "./screenshot.ts";
import { TIMEBASE_LABELS, VDIV_BASE_UV } from "./units.ts";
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

export interface FlashGallerySlot {
  /** 0-based flash slot index (0..62). */
  slotIndex: number;
  /** 1-based display slot number (1..63). */
  slotNumber: number;
  /** Absolute W806 flash address (0x080C0000 + slotIndex * 0x800). */
  flashAddr: number;
  /** Exact 2048-byte Gallery screenshot record. */
  rawBytes: Uint8Array;
  packet: ScreenshotPacket;
  capture: CaptureItem;
}

export interface FlashGalleryResult {
  sourceLabel: string;
  slotsScanned: number;
  slots: FlashGallerySlot[];
  elapsedMs?: number;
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

/**
 * Extract all valid Gallery waveform slots covered by a flash buffer mapped at `baseAddr`.
 */
export function extractGallerySlotsFromMappedFlash(
  payload: Uint8Array,
  baseAddr: number,
  sourceLabel: string,
  variant: DeviceVariant = "dso3d12",
  elapsedMs?: number,
): FlashGalleryResult {
  const slots: FlashGallerySlot[] = [];
  let slotsScanned = 0;

  for (let idx = 0; idx < GALLERY_MAX_SLOTS; idx++) {
    const flashAddr = GALLERY_SLOTS_ADDR + idx * GALLERY_SLOT_SIZE;
    const offset = flashAddr - baseAddr;
    if (offset < 0 || offset + GALLERY_SLOT_SIZE > payload.length) continue;

    slotsScanned++;
    const slotBytes = payload.slice(offset, offset + GALLERY_SLOT_SIZE);
    if (!isValidGallerySlot(slotBytes, variant)) continue;

    const packet = parseScreenshot(slotBytes, variant);
    const slotNumber = idx + 1;
    const slotTag = String(slotNumber).padStart(2, "0");
    const title = `Slot #${slotTag} (${packet.scopeState.timebaseLabel}/div)`;
    const capture = captureFromScreenshotPacket(packet, slotBytes, title);

    slots.push({
      slotIndex: idx,
      slotNumber,
      flashAddr,
      rawBytes: slotBytes,
      packet,
      capture,
    });
  }

  return { sourceLabel, slotsScanned, slots, elapsedMs };
}

/**
 * Extract all valid Gallery screenshots from a parsed `ZWFLSH` container.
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
 * Extract Gallery screenshots from either a `.zwflsh` container or a raw `.bin` flash image.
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

  // Raw .bin heuristic based on standard W806 flash window sizes
  const persistLen = PERSIST_FLASH_LIMIT - PERSIST_FLASH_BASE; // 430,080 B
  let baseAddr: number;
  if (bytes.length === persistLen) {
    baseAddr = PERSIST_FLASH_BASE;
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
      `Unsupported flash image size (${bytes.length.toLocaleString()} B). Provide a .zwflsh backup, a 430,080 B persistent .bin, a 133,120 B gallery .bin, or a 1 MB W806 dump.`,
    );
  }

  return extractGallerySlotsFromMappedFlash(bytes, baseAddr, sourceLabel, variant);
}

/** Build a clean filesystem-safe filename slug for a Gallery slot PNG. */
export function gallerySlotFilename(slot: FlashGallerySlot): string {
  const num = String(slot.slotNumber).padStart(2, "0");
  const tb = slot.packet.scopeState.timebaseLabel
    .replace(/µ/g, "u")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  return `slot_${num}_${tb || "cap"}.png`;
}
