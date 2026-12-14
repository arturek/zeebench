/**
 * Parser for ZeeTweak 5.x ZWFLSH persistent flash backup containers (v1, 32-byte header)
 * plus SHA-256 manifest builder for persistent memory regions.
 */

import { asciiMatches } from "../protocol/bytes.ts";
import { crc32 } from "../protocol/crc.ts";

export const ZWFLSH_HEADER_LEN = 32;
export const ZWFLSH_VERSION = 1;
export const PERSIST_FLASH_BASE = 0x08096000;
export const PERSIST_FLASH_LIMIT = 0x080ff000;

export interface PersistRegionDef {
  addr: number;
  length: number;
  label: string;
}

export const PERSIST_REGIONS: readonly PersistRegionDef[] = [
  { addr: 0x08096000, length: 0x001000, label: "factory info / UUID" },
  { addr: 0x08097000, length: 0x000400, label: "settings record" },
  { addr: 0x08098000, length: 0x000400, label: "scope calibration" },
  { addr: 0x08098400, length: 0x000400, label: "DMM calibration" },
  { addr: 0x080bf000, length: 0x001000, label: "screenshot index" },
  { addr: 0x080c0000, length: 0x01f800, label: "screenshots (63 x 0x800)" },
  { addr: 0x080e0000, length: 0x00f000, label: "saved FPGA waveform slot 2" },
  { addr: 0x080ef000, length: 0x00f000, label: "saved FPGA waveform slot 3" },
];

export interface ZwFlashDump {
  version: number;
  addr: number;
  length: number;
  flashBase: number;
  flashSize: number;
  crc32: number;
  payload: Uint8Array;
}

export interface PersistManifestRegion {
  label: string;
  addrHex: string;
  length: number;
  crc32Hex: string;
  sha256: string;
}

export interface PersistManifest {
  format: "ZWFLSH";
  version: number;
  createdAt: string;
  addrHex: string;
  length: number;
  flashBaseHex: string;
  flashSize: number;
  crc32Hex: string;
  sha256: string;
  regions: PersistManifestRegion[];
}

export function isZwFlash(data: Uint8Array): boolean {
  return (
    data.length >= ZWFLSH_HEADER_LEN &&
    asciiMatches(data, 0, "ZWFLSH") &&
    data[6] === 0 &&
    data[7] === 0
  );
}

export function parseZwFlash(data: Uint8Array): ZwFlashDump {
  if (data.length < ZWFLSH_HEADER_LEN) {
    throw new Error(`ZWFLSH too short (${data.length} B)`);
  }
  if (!isZwFlash(data)) {
    throw new Error("Bad ZWFLSH magic header");
  }

  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const version = dv.getUint32(8, true);
  const addr = dv.getUint32(12, true);
  const length = dv.getUint32(16, true);
  const flashBase = dv.getUint32(20, true);
  const flashSize = dv.getUint32(24, true);
  const wantCrc = dv.getUint32(28, true);

  if (version !== ZWFLSH_VERSION) {
    throw new Error(`Unsupported ZWFLSH version ${version}`);
  }
  if (length === 0 || ZWFLSH_HEADER_LEN + length > data.length) {
    throw new Error(`ZWFLSH length ${length} exceeds buffer size ${data.length}`);
  }

  const payload = data.slice(ZWFLSH_HEADER_LEN, ZWFLSH_HEADER_LEN + length);
  const gotCrc = crc32(payload);
  if (gotCrc !== wantCrc) {
    throw new Error(
      `ZWFLSH CRC32 mismatch: got 0x${gotCrc.toString(16)}, expected 0x${wantCrc.toString(16)}`,
    );
  }

  return { version, addr, length, flashBase, flashSize, crc32: gotCrc, payload };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function buildPersistManifest(dump: ZwFlashDump): Promise<PersistManifest> {
  const regions: PersistManifestRegion[] = [];
  for (const reg of PERSIST_REGIONS) {
    const start = reg.addr - dump.addr;
    const end = start + reg.length;
    if (start < 0 || end > dump.payload.length) continue;
    const slice = dump.payload.subarray(start, end);
    regions.push({
      label: reg.label,
      addrHex: `0x${reg.addr.toString(16).toUpperCase().padStart(8, "0")}`,
      length: reg.length,
      crc32Hex: `0x${crc32(slice).toString(16).toUpperCase().padStart(8, "0")}`,
      sha256: await sha256Hex(slice),
    });
  }

  return {
    format: "ZWFLSH",
    version: dump.version,
    createdAt: new Date().toISOString(),
    addrHex: `0x${dump.addr.toString(16).toUpperCase().padStart(8, "0")}`,
    length: dump.length,
    flashBaseHex: `0x${dump.flashBase.toString(16).toUpperCase().padStart(8, "0")}`,
    flashSize: dump.flashSize,
    crc32Hex: `0x${dump.crc32.toString(16).toUpperCase().padStart(8, "0")}`,
    sha256: await sha256Hex(dump.payload),
    regions,
  };
}
