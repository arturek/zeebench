import { sha256Hex } from "../parsers/fls.ts";
import { inspectPatchApplication, matchPatchBase, type PatchApplication } from "./application.ts";
import { MAX_APP_BYTES, MAX_INPUT_BYTES, type PatchBase, type PatchRelease } from "./catalog.ts";

export const ZWP1_MAGIC = 0x3150575a;
export const ZWP1_COPY = 1;
export const ZWP1_LITERAL = 2;

export function decodeZwp1(base: Uint8Array, patch: Uint8Array, appBytes: number): Uint8Array {
  if (base.length > MAX_APP_BYTES || patch.length > MAX_INPUT_BYTES || patch.length < 8) {
    throw new Error("Invalid ZWP1 input size");
  }
  const view = new DataView(patch.buffer, patch.byteOffset, patch.byteLength);
  if (view.getUint32(0, true) !== ZWP1_MAGIC) throw new Error("Invalid ZWP1 header");
  if (appBytes < 1 || appBytes > MAX_APP_BYTES || view.getUint32(4, true) !== appBytes) {
    throw new Error("Unexpected ZWP1 output size");
  }
  const output = new Uint8Array(appBytes);
  let inputOffset = 8;
  let outputOffset = 0;
  const readUint32 = () => {
    if (patch.length - inputOffset < 4) throw new Error("Truncated ZWP1 operation");
    const value = view.getUint32(inputOffset, true);
    inputOffset += 4;
    return value;
  };
  while (outputOffset < output.length) {
    const opcode = patch[inputOffset++];
    if (opcode !== ZWP1_COPY && opcode !== ZWP1_LITERAL) throw new Error("Missing or unknown ZWP1 opcode");
    const baseOffset = opcode === ZWP1_COPY ? readUint32() : 0;
    const length = readUint32();
    if (!length || length > output.length - outputOffset) throw new Error("Invalid ZWP1 operation length");
    if (opcode === ZWP1_COPY) {
      if (baseOffset > base.length || length > base.length - baseOffset) throw new Error("Invalid ZWP1 copy range");
      output.set(base.subarray(baseOffset, baseOffset + length), outputOffset);
    } else {
      if (length > patch.length - inputOffset) throw new Error("Truncated ZWP1 literal");
      output.set(patch.subarray(inputOffset, inputOffset + length), outputOffset);
      inputOffset += length;
    }
    outputOffset += length;
  }
  if (inputOffset !== patch.length) throw new Error("Trailing ZWP1 data");
  return output;
}

export async function verifyPatchedApplication(
  base: PatchApplication, patch: Uint8Array, release: PatchRelease, expected: PatchBase,
) {
  if (matchPatchBase(release, base) !== expected) throw new Error("Base firmware no longer matches this release");
  if (patch.length > MAX_INPUT_BYTES || patch.length !== expected.patchBytes ||
      await sha256Hex(patch) !== expected.patchSha256) {
    throw new Error("Patch size or SHA-256 mismatch");
  }
  const output = decodeZwp1(base.stream, patch, release.appBytes);
  if (await sha256Hex(output) !== release.appSha256) throw new Error("Patched app SHA-256 mismatch");
  return inspectPatchApplication(output, `${release.id}.fls`, true);
}
