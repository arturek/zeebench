/**
 * WinnerMicro W806 `.fls` firmware container parser & safety validator.
 *
 * Enforces mandatory DSO3D12 flash memory map safety guardrails before any
 * flashing operation:
 *  - Validates magic (0xA0FFFF9F), 64-byte header JAMCRC-32, and body JAMCRC-32
 *  - Selects ONLY the application image (type=1, headerAddr=0x08010000) so
 *    secboot is never touched even if bundled in the .fls file
 *  - Refuses any image whose flash span goes below 0x08010000 or overlaps
 *    persistent calibration/UUID/settings storage (>= 0x08096000) or flash end
 */

import { jamCrc32 } from "../protocol/crc.ts";

export const FLS_MAGIC = 0xa0ffff9f;
export const FLS_HEADER_LEN = 0x40; // 64 bytes
export const FLS_HEADER_PAGE_LEN = 0x400; // 1 KB header page on flash
export const FLS_SECTOR_SIZE = 0x1000; // 4 KB flash sector

export const FLS_TYPE_SECBOOT = 0;
export const FLS_TYPE_APP = 1;

// DSO3D12 W806 1 MB flash memory map boundaries
export const DSO_FLASH_BASE = 0x08000000;
export const DSO_APP_HEADER_ADDR = 0x08010000;
export const DSO_LEGACY_FPGA_SLOT0_ADDR = 0x08087000;
export const DSO_PERSIST_START = 0x08096000;
export const DSO_BOOT_TAIL_ADDR = 0x080ff000;
export const DSO_FLASH_END = 0x08100000;

export interface FlsRecord {
  index: number;
  fileOffset: number;
  imageType: number;
  imageTypeLabel: string;
  attrs: number;
  runAddr: number;
  runLen: number;
  headerAddr: number;
  upgradeAddr: number;
  bodyCrc: number;
  updateNo: number;
  version: string;
  flags: number;
  nextBoot: number;
  headerCrc: number;
  headerCrcOk: boolean;
  bodyCrcOk: boolean;
  spanStart: number;
  spanEnd: number;
  firstSector: number;
  lastSector: number;
  /** Exact 64-byte header + body bytes for this record. */
  stream: Uint8Array;
}

export interface FlsValidationReport {
  fileName: string;
  fileSize: number;
  sha256: string;
  records: FlsRecord[];
  appRecord: FlsRecord | null;
  safeToFlash: boolean;
  errors: string[];
  warnings: string[];
}

export function isFlsContainer(data: Uint8Array): boolean {
  if (data.length < FLS_HEADER_LEN) return false;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return dv.getUint32(0, true) === FLS_MAGIC;
}

function decodeNullTerminatedAscii(bytes: Uint8Array): string {
  let end = bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) {
      end = i;
      break;
    }
  }
  const clean: number[] = [];
  for (let i = 0; i < end; i++) {
    const b = bytes[i] ?? 0;
    if (b >= 0x20 && b <= 0x7e) clean.push(b);
  }
  return new TextDecoder("ascii").decode(Uint8Array.from(clean)).trim();
}

function hexAddr(addr: number): string {
  return `0x${(addr >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function parseFlsRecords(blob: Uint8Array): FlsRecord[] {
  if (blob.length === 0) {
    throw new Error("Firmware file is empty");
  }
  const records: FlsRecord[] = [];
  let offset = 0;

  while (offset < blob.length) {
    const remaining = blob.length - offset;
    if (remaining < FLS_HEADER_LEN) {
      throw new Error(
        `Trailing ${remaining} bytes at offset 0x${offset.toString(16)} are shorter than a 64-byte W806 header`,
      );
    }

    const dv = new DataView(blob.buffer, blob.byteOffset + offset, FLS_HEADER_LEN);
    const magic = dv.getUint32(0, true);
    if (magic !== FLS_MAGIC) {
      throw new Error(
        `Invalid W806 container magic 0x${magic.toString(16).padStart(8, "0")} at offset 0x${offset.toString(16)} (expected 0xA0FFFF9F)`,
      );
    }

    const imageType = dv.getUint16(4, true);
    const attrs = dv.getUint16(6, true);
    const runAddr = dv.getUint32(8, true);
    const runLen = dv.getUint32(12, true);
    const headerAddr = dv.getUint32(16, true);
    const upgradeAddr = dv.getUint32(20, true);
    const bodyCrc = dv.getUint32(24, true);
    const updateNo = dv.getUint32(28, true);
    const version = decodeNullTerminatedAscii(blob.subarray(offset + 32, offset + 48));
    const flags = dv.getUint32(48, true);
    const nextBoot = dv.getUint32(56, true);
    const headerCrc = dv.getUint32(60, true);

    const recordLen = FLS_HEADER_LEN + runLen;
    if (offset + recordLen > blob.length) {
      throw new Error(
        `Record #${records.length} declares ${runLen} body bytes, but file ends ${remaining - FLS_HEADER_LEN} bytes after header`,
      );
    }

    const headerCrcCalc = jamCrc32(blob.subarray(offset, offset + 0x3c));
    const stream = blob.slice(offset, offset + recordLen);
    const bodyCrcCalc = jamCrc32(stream.subarray(FLS_HEADER_LEN));

    const spanStart = Math.min(headerAddr, runAddr);
    const spanEnd = Math.max(headerAddr + FLS_HEADER_PAGE_LEN, runAddr + runLen);
    const firstSector = Math.max(0, Math.floor((spanStart - DSO_FLASH_BASE) / FLS_SECTOR_SIZE));
    const lastSector = Math.max(0, Math.floor((spanEnd - 1 - DSO_FLASH_BASE) / FLS_SECTOR_SIZE));

    const imageTypeLabel =
      imageType === FLS_TYPE_SECBOOT
        ? "secboot"
        : imageType === FLS_TYPE_APP
          ? "app"
          : `type_${imageType}`;

    records.push({
      index: records.length,
      fileOffset: offset,
      imageType,
      imageTypeLabel,
      attrs,
      runAddr,
      runLen,
      headerAddr,
      upgradeAddr,
      bodyCrc,
      updateNo,
      version,
      flags,
      nextBoot,
      headerCrc,
      headerCrcOk: headerCrcCalc === headerCrc,
      bodyCrcOk: bodyCrcCalc === bodyCrc,
      spanStart,
      spanEnd,
      firstSector,
      lastSector,
      stream,
    });

    offset += recordLen;
  }

  return records;
}

/**
 * Parse and strictly validate a `.fls` firmware image for DSO3D12 safety.
 */
export async function validateFlsFirmware(
  blob: Uint8Array,
  fileName = "firmware.fls",
): Promise<FlsValidationReport> {
  const sha256 = await sha256Hex(blob);
  const errors: string[] = [];
  const warnings: string[] = [];
  let records: FlsRecord[] = [];

  try {
    records = parseFlsRecords(blob);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return {
      fileName,
      fileSize: blob.length,
      sha256,
      records: [],
      appRecord: null,
      safeToFlash: false,
      errors,
      warnings,
    };
  }

  for (const rec of records) {
    if (!rec.headerCrcOk) {
      errors.push(`Record #${rec.index} (${rec.imageTypeLabel}): header JAMCRC-32 mismatch`);
    }
    if (!rec.bodyCrcOk) {
      errors.push(`Record #${rec.index} (${rec.imageTypeLabel}): body JAMCRC-32 mismatch`);
    }
  }

  const appRecord =
    records.find((r) => r.imageType === FLS_TYPE_APP && r.headerAddr === DSO_APP_HEADER_ADDR) ??
    null;

  if (!appRecord) {
    errors.push(
      `No DSO3D12 application record (type=1 at ${hexAddr(DSO_APP_HEADER_ADDR)}) found in file`,
    );
  } else {
    if (appRecord.runLen === 0) {
      errors.push("Application record has empty 0-byte body");
    }
    if (appRecord.spanStart < DSO_APP_HEADER_ADDR) {
      errors.push(
        `App span starts at ${hexAddr(appRecord.spanStart)}, below ${hexAddr(DSO_APP_HEADER_ADDR)} (would overwrite secboot)`,
      );
    }
    if (appRecord.spanEnd > DSO_FLASH_END) {
      errors.push(
        `App span ends at ${hexAddr(appRecord.spanEnd)}, past 1 MB flash end ${hexAddr(DSO_FLASH_END)}`,
      );
    } else if (appRecord.spanEnd > DSO_BOOT_TAIL_ADDR) {
      errors.push(
        `App span ends at ${hexAddr(appRecord.spanEnd)}, overlapping bootloader tail ${hexAddr(DSO_BOOT_TAIL_ADDR)}`,
      );
    } else if (appRecord.spanEnd > DSO_PERSIST_START) {
      errors.push(
        `App span ends at ${hexAddr(appRecord.spanEnd)}, overlapping persistent calibration & settings at ${hexAddr(DSO_PERSIST_START)}`,
      );
    } else if (appRecord.spanEnd > DSO_LEGACY_FPGA_SLOT0_ADDR) {
      warnings.push(
        `App span ends at ${hexAddr(appRecord.spanEnd)}, extending past ${hexAddr(DSO_LEGACY_FPGA_SLOT0_ADDR)} into legacy ZeeTweak 5.1 FPGA Slot 0. Boot the scope normally first to check if you need to save or export any capture there before flashing; calibration, settings, screenshots, and upper FPGA slots are unaffected.`,
      );
    }
  }

  if (records.some((r) => r.imageType === FLS_TYPE_SECBOOT)) {
    warnings.push(
      "File also contains a secboot record — only the validated app image (0x08010000) will be flashed to protect the bootloader.",
    );
  }

  return {
    fileName,
    fileSize: blob.length,
    sha256,
    records,
    appRecord,
    safeToFlash: errors.length === 0 && appRecord !== null,
    errors,
    warnings,
  };
}
