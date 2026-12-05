/**
 * Parser for Zeeweii stock firmware ASCII debug dumps ("Long-press Save").
 *
 * Format:
 *   --------CH1--------\r\n
 *   NNN \0NNN \0...
 *   [optional]
 *   --------CH2--------\r\n
 *   NNN \0NNN \0...
 *
 * All parsed channels are normalized to screen-coordinate convention
 * (255 - raw: 0 = top of screen / positive, 128 = 0V center, 255 = bottom),
 * matching wm-tools schema v2 and 2048-byte Gallery screenshots.
 */

import { ADC_VALUE_MAX } from "./units.ts";

const CH1_MARKER = new TextEncoder().encode("--------CH1--------");
const CH2_MARKER = new TextEncoder().encode("--------CH2--------");
const META_MARKER = new TextEncoder().encode("---DSO3D12-META---");

export interface AsciiCapture {
  /** CH1 samples in screen-coordinate convention (255 - raw). */
  ch1: Uint8Array;
  /** Optional CH2 samples in screen-coordinate convention (255 - raw). */
  ch2: Uint8Array | null;
}

function findSubslice(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  if (needle.length === 0 || haystack.length - from < needle.length) return -1;
  const limit = haystack.length - needle.length;
  const first = needle[0];
  for (let i = from; i <= limit; i++) {
    if (haystack[i] !== first) continue;
    let match = true;
    for (let j = 1; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return -1;
}

function startsWithAt(data: Uint8Array, offset: number, needle: Uint8Array): boolean {
  if (offset + needle.length > data.length) return false;
  for (let i = 0; i < needle.length; i++) {
    if (data[offset + i] !== needle[i]) return false;
  }
  return true;
}

function skipMarkerEol(data: Uint8Array, offset: number): number {
  let i = offset;
  if (i < data.length && data[i] === 0x0d) i++;
  if (i < data.length && data[i] === 0x0a) i++;
  return i;
}

function findNextBoundary(data: Uint8Array, from: number): number {
  let best = data.length;
  const p1 = findSubslice(data, CH1_MARKER, from);
  if (p1 >= 0 && p1 < best) best = p1;
  const p2 = findSubslice(data, CH2_MARKER, from);
  if (p2 >= 0 && p2 < best) best = p2;
  const pm = findSubslice(data, META_MARKER, from);
  if (pm >= 0 && pm < best) best = pm;
  return best;
}

function decodeAsciiSamples(data: Uint8Array, start: number, end: number): Uint8Array {
  const values: number[] = [];
  let acc = 0;
  let haveDigit = false;

  for (let i = start; i < end; i++) {
    const b = data[i] ?? 0;
    if (b >= 0x30 && b <= 0x39) {
      acc = acc * 10 + (b - 0x30);
      haveDigit = true;
    } else if (b === 0x20 || b === 0x00 || b === 0x0d || b === 0x0a || b === 0x09) {
      if (haveDigit) {
        if (acc <= ADC_VALUE_MAX) {
          values.push(ADC_VALUE_MAX - acc);
        }
        acc = 0;
        haveDigit = false;
      }
    } else {
      acc = 0;
      haveDigit = false;
    }
  }
  if (haveDigit && acc <= ADC_VALUE_MAX) {
    values.push(ADC_VALUE_MAX - acc);
  }
  return Uint8Array.from(values);
}

export function isAsciiDump(data: Uint8Array): boolean {
  return findSubslice(data, CH1_MARKER, 0) >= 0;
}

export function parseAsciiCaptures(data: Uint8Array): AsciiCapture[] {
  const captures: AsciiCapture[] = [];
  let cursor = 0;

  while (true) {
    const ch1Start = findSubslice(data, CH1_MARKER, cursor);
    if (ch1Start < 0) break;

    const ch1Body = skipMarkerEol(data, ch1Start + CH1_MARKER.length);
    const ch1End = findNextBoundary(data, ch1Body);
    const ch1 = decodeAsciiSamples(data, ch1Body, ch1End);

    let nextCursor = ch1End;
    let ch2: Uint8Array | null = null;
    if (startsWithAt(data, ch1End, CH2_MARKER)) {
      const ch2Body = skipMarkerEol(data, ch1End + CH2_MARKER.length);
      const ch2End = findNextBoundary(data, ch2Body);
      ch2 = decodeAsciiSamples(data, ch2Body, ch2End);
      nextCursor = ch2End;
    }

    captures.push({ ch1, ch2 });
    cursor = nextCursor;
  }

  if (captures.length === 0) {
    throw new Error("No --------CH1-------- marker found in ASCII dump");
  }
  return captures;
}
