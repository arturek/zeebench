/**
 * Clean-room uncompressed ZIP (Store, method 0) archive builder for exporting
 * multiple rendered PNG images in a single browser download without popup blocks.
 *
 * Uses IEEE CRC-32 from `src/protocol/crc.ts` and follows the standard PKZIP format.
 */

import { crc32 } from "../protocol/crc.ts";

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

function dosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Package `entries` into a standard PKZIP Store (method 0) archive.
 */
export function buildZipArchive(
  entries: readonly ZipEntryInput[],
  timestamp = new Date(),
): Uint8Array {
  const enc = new TextEncoder();
  const { dosTime, dosDate } = dosDateTime(timestamp);

  const prepared = entries.map((e) => ({
    nameBytes: enc.encode(e.name),
    data: e.data,
    crc: crc32(e.data) >>> 0,
  }));

  let localTotal = 0;
  let cdTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.data.length;
    cdTotal += 46 + item.nameBytes.length;
  }

  const out = new Uint8Array(localTotal + cdTotal + 22);
  const dv = new DataView(out.buffer);
  const offsets: number[] = [];

  // Local file headers + file data
  let pos = 0;
  for (const item of prepared) {
    offsets.push(pos);
    dv.setUint32(pos, 0x04034b50, true); // Local file header signature
    dv.setUint16(pos + 4, 20, true); // Version needed (2.0)
    dv.setUint16(pos + 6, 0x0800, true); // UTF-8 filename flag
    dv.setUint16(pos + 8, 0, true); // Compression method 0 (Store)
    dv.setUint16(pos + 10, dosTime, true);
    dv.setUint16(pos + 12, dosDate, true);
    dv.setUint32(pos + 14, item.crc, true);
    dv.setUint32(pos + 18, item.data.length, true);
    dv.setUint32(pos + 22, item.data.length, true);
    dv.setUint16(pos + 26, item.nameBytes.length, true);
    dv.setUint16(pos + 28, 0, true); // Extra field length
    pos += 30;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
    out.set(item.data, pos);
    pos += item.data.length;
  }

  // Central directory headers
  const cdOffset = pos;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i]!;
    dv.setUint32(pos, 0x02014b50, true); // Central directory signature
    dv.setUint16(pos + 4, 20, true); // Version made by
    dv.setUint16(pos + 6, 20, true); // Version needed
    dv.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
    dv.setUint16(pos + 10, 0, true); // Store
    dv.setUint16(pos + 12, dosTime, true);
    dv.setUint16(pos + 14, dosDate, true);
    dv.setUint32(pos + 16, item.crc, true);
    dv.setUint32(pos + 20, item.data.length, true);
    dv.setUint32(pos + 24, item.data.length, true);
    dv.setUint16(pos + 28, item.nameBytes.length, true);
    dv.setUint16(pos + 30, 0, true); // Extra length
    dv.setUint16(pos + 32, 0, true); // Comment length
    dv.setUint16(pos + 34, 0, true); // Disk number start
    dv.setUint16(pos + 36, 0, true); // Internal file attributes
    dv.setUint32(pos + 38, 0, true); // External file attributes
    dv.setUint32(pos + 42, offsets[i]!, true); // Local header offset
    pos += 46;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
  }

  // End of Central Directory Record (EOCD)
  dv.setUint32(pos, 0x06054b50, true);
  dv.setUint16(pos + 4, 0, true); // Disk number
  dv.setUint16(pos + 6, 0, true); // Disk with CD
  dv.setUint16(pos + 8, prepared.length, true);
  dv.setUint16(pos + 10, prepared.length, true);
  dv.setUint32(pos + 12, cdTotal, true);
  dv.setUint32(pos + 16, cdOffset, true);
  dv.setUint16(pos + 20, 0, true); // Comment length

  return out;
}
