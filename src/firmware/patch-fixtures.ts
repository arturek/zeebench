import { APP_RUN_ADDR, patchPath, validatePatchCatalog } from "./catalog.ts";
import { DSO_APP_HEADER_ADDR, FLS_MAGIC, sha256Hex } from "../parsers/fls.ts";
import { jamCrc32 } from "../protocol/crc.ts";

export function syntheticFls(body: Uint8Array, type = 1, run = APP_RUN_ADDR) {
  const record = new Uint8Array(64 + body.length);
  record.set(body, 64);
  const view = new DataView(record.buffer);
  view.setUint32(0, FLS_MAGIC, true);
  view.setUint16(4, type, true);
  view.setUint32(8, run, true);
  view.setUint32(12, body.length, true);
  view.setUint32(16, type === 0 ? 0x08002000 : DSO_APP_HEADER_ADDR, true);
  view.setUint32(24, jamCrc32(body), true);
  view.setUint32(60, jamCrc32(record.subarray(0, 60)), true);
  return record;
}

export const samples = {
  base: syntheticFls(Uint8Array.from({ length: 64 }, (_, offset) => offset + 1)),
  target: syntheticFls(Uint8Array.from({ length: 80 }, (_, offset) => offset % 64 + 1)),
};

export async function syntheticRelease(target = samples.target) {
  // A single literal operation keeps decoder tests independent of the release tooling.
  const patch = new Uint8Array(13 + target.length);
  patch.set([0x5a, 0x57, 0x50, 0x31]);
  const header = new DataView(patch.buffer);
  header.setUint32(4, target.length, true);
  patch[8] = 2;
  header.setUint32(9, target.length, true);
  patch.set(target, 13);
  const hash = await sha256Hex(patch);
  const raw = {
    schemaVersion: 1,
    patchOrigin: "https://patches.example.test",
    releases: [{
      id: "fixture-v1", label: "Fixture firmware", notes: "Synthetic only", model: "DSO3D12",
      hardwareRevisions: ["Fixture A"], sourceUrl: "https://example.test/commit/1",
      buildInstructionsUrl: "https://example.test/build", noticesUrl: "https://example.test/notices",
      appBytes: target.length, appSha256: await sha256Hex(target),
      bases: [{
        label: "Fixture base", downloadPageUrl: "https://example.test/base",
        baseAppBytes: samples.base.length, baseAppSha256: await sha256Hex(samples.base),
        patchPath: patchPath("fixture-v1", hash), patchBytes: patch.length, patchSha256: hash,
      }],
    }],
  };
  const catalog = validatePatchCatalog(raw);
  return { raw, release: catalog.releases[0]!, origin: raw.patchOrigin, patch };
}
