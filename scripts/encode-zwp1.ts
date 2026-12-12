import { MAX_APP_BYTES, MAX_INPUT_BYTES } from "../src/firmware/catalog.ts";
import { ZWP1_COPY, ZWP1_LITERAL, ZWP1_MAGIC } from "../src/firmware/zwp1.ts";

const MATCH_BYTES = 8;
const MAX_CANDIDATES = 32;

type Operation =
  | { kind: "copy"; offset: number; length: number }
  | { kind: "literal"; offset: number; length: number };

export function encodeZwp1(base: Uint8Array, target: Uint8Array) {
  if (base.length > MAX_APP_BYTES || !target.length || target.length > MAX_APP_BYTES) {
    throw new Error("Invalid application size");
  }
  const baseView = new DataView(base.buffer, base.byteOffset, base.byteLength);
  const targetView = new DataView(target.buffer, target.byteOffset, target.byteLength);
  const firstAt = new Map<number, number>();
  const nextAt = new Int32Array(base.length).fill(-1);
  // Retain repeated fingerprints in ascending offset order so moved code can extend
  // beyond a common instruction sequence. Cap candidate work on repetitive binaries.
  const key = (view: DataView, offset: number) =>
    view.getUint32(offset, true) * 0x100000 + (view.getUint32(offset + 4, true) % 0xfffff);
  for (let offset = base.length - MATCH_BYTES; offset >= 0; offset--) {
    const fingerprint = key(baseView, offset);
    nextAt[offset] = firstAt.get(fingerprint) ?? -1;
    firstAt.set(fingerprint, offset);
  }
  const operations: Operation[] = [];
  let literalStart = 0;
  let position = 0;
  while (position + MATCH_BYTES <= target.length) {
    let bestOffset = 0;
    let bestLength = 0;
    const consider = (candidate: number) => {
      if (candidate + MATCH_BYTES > base.length ||
          baseView.getUint32(candidate, true) !== targetView.getUint32(position, true) ||
          baseView.getUint32(candidate + 4, true) !== targetView.getUint32(position + 4, true)) return;
      let length = MATCH_BYTES;
      while (candidate + length < base.length && position + length < target.length &&
          base[candidate + length] === target[position + length]) length++;
      if (length > bestLength || (length === bestLength && candidate < bestOffset)) {
        bestOffset = candidate;
        bestLength = length;
      }
    };
    consider(position);
    let indexed = firstAt.get(key(targetView, position)) ?? -1;
    for (let checked = 0; indexed >= 0 && checked < MAX_CANDIDATES; checked++) {
      if (indexed !== position) consider(indexed);
      if (bestLength === target.length - position && bestOffset <= indexed) break;
      indexed = nextAt[indexed]!;
    }
    if (!bestLength) {
      position++;
      continue;
    }
    if (position > literalStart) {
      operations.push({ kind: "literal", offset: literalStart, length: position - literalStart });
    }
    operations.push({ kind: "copy", offset: bestOffset, length: bestLength });
    position += bestLength;
    literalStart = position;
  }
  if (literalStart < target.length) {
    operations.push({ kind: "literal", offset: literalStart, length: target.length - literalStart });
  }
  const patchSize = operations.reduce((size, op) => size + (op.kind === "copy" ? 9 : 5 + op.length), 8);
  if (patchSize > MAX_INPUT_BYTES) throw new Error("Generated patch exceeds the download size limit");
  const patch = new Uint8Array(patchSize);
  const view = new DataView(patch.buffer);
  view.setUint32(0, ZWP1_MAGIC, true);
  view.setUint32(4, target.length, true);
  let offset = 8;
  let copiedBytes = 0;
  const literalSpans: { targetOffset: number; bytes: number }[] = [];
  for (const op of operations) {
    if (op.kind === "copy") {
      patch[offset] = ZWP1_COPY;
      view.setUint32(offset + 1, op.offset, true);
      view.setUint32(offset + 5, op.length, true);
      offset += 9;
      copiedBytes += op.length;
    } else {
      patch[offset] = ZWP1_LITERAL;
      view.setUint32(offset + 1, op.length, true);
      patch.set(target.subarray(op.offset, op.offset + op.length), offset + 5);
      offset += 5 + op.length;
      literalSpans.push({ targetOffset: op.offset, bytes: op.length });
    }
  }
  return {
    patch, copiedBytes, literalBytes: target.length - copiedBytes,
    largestLiteralSpans: literalSpans.sort((a, b) => b.bytes - a.bytes).slice(0, 10),
  };
}
