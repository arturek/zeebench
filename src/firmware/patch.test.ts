import { describe, expect, it } from "vitest";
import { APP_RUN_ADDR, MAX_APP_BYTES, MAX_INPUT_BYTES, patchPath, validatePatchCatalog } from "./catalog.ts";
import { inspectPatchApplication, matchPatchBase } from "./application.ts";
import { decodeZwp1, verifyPatchedApplication } from "./zwp1.ts";
import { encodeZwp1 } from "../../scripts/encode-zwp1.ts";
import { validateFlsFirmware } from "../parsers/fls.ts";
import { samples, syntheticFls, syntheticRelease } from "./patch-fixtures.ts";

function zwp1(output: number, ...operations: number[]) {
  const result = Uint8Array.of(0x5a, 0x57, 0x50, 0x31, 0, 0, 0, 0, ...operations);
  new DataView(result.buffer).setUint32(4, output, true);
  return result;
}

describe("patch catalog", () => {
  it("allows an empty unpublished catalog", () => {
    expect(validatePatchCatalog({ schemaVersion: 1, patchOrigin: null, releases: [] }).releases).toEqual([]);
  });

  it.each(["https://patches.example.test/", "http://patches.example.test", "https://a@patches.example.test",
    "https://@patches.example.test", "https://patches.example.test?query", "https://patches.example.test/#hash"])(
    "rejects a noncanonical origin %s", async (patchOrigin) => {
      const { raw } = await syntheticRelease();
      expect(() => validatePatchCatalog({ ...raw, patchOrigin })).toThrow();
    });

  it("rejects unknown schemas, missing origins, duplicate matches and unsafe paths", async () => {
    const { raw } = await syntheticRelease();
    const release = raw.releases[0]!;
    const base = release.bases[0]!;
    for (const value of [
      { ...raw, schemaVersion: 2 },
      { ...raw, patchOrigin: null },
      { ...raw, releases: [release, release] },
      { ...raw, releases: [{ ...release, bases: [base, base] }] },
      { ...raw, releases: [{ ...release, sourceUrl: "https://a:b@example.test/" }] },
      { ...raw, releases: [{ ...release, bases: [{ ...base, patchPath: base.patchPath.replace("fixture-v1", "%2e%2e") }] }] },
      { ...raw, releases: [{ ...release, bases: [{ ...base, patchSha256: "a".repeat(64) }] }] },
      { ...raw, releases: [{ ...release, id: "..", bases: [{ ...base, patchPath: patchPath("..", base.patchSha256) }] }] },
    ]) expect(() => validatePatchCatalog(value)).toThrow();
  });
});

describe("patch application", () => {
  it("uses the same application fingerprint with and without bundled secboot", async () => {
    const { release } = await syntheticRelease();
    const secboot = syntheticFls(Uint8Array.of(1, 2), 0, 0x08002400);
    const bundled = new Uint8Array([...secboot, ...samples.base]);
    const app = await inspectPatchApplication(bundled, "bundled.fls");
    const alone = await inspectPatchApplication(samples.base, "base.fls", true);
    expect(app.sha256).toBe(alone.sha256);
    expect(app.sha256).not.toBe(app.report.sha256);
    expect(matchPatchBase(release, app)).toBe(release.bases[0]);
    expect(matchPatchBase(release, await inspectPatchApplication(samples.target, "base.fls"))).toBeUndefined();
    await expect(inspectPatchApplication(bundled, "bundled.fls", true)).rejects.toThrow("Unexpected");
  });

  it("rejects ambiguous records without changing direct validation", async () => {
    const dup = new Uint8Array([...samples.base, ...samples.base]);
    expect((await validateFlsFirmware(dup)).safeToFlash).toBe(true);
    await expect(inspectPatchApplication(dup, "duplicate.fls")).rejects.toThrow("exactly one");
  });

  it("checks input caps, address boundaries, header and body JAMCRC", async () => {
    const corruptHeader = samples.base.slice();
    corruptHeader[60] = corruptHeader[60]! ^ 1;
    const corruptBody = samples.base.slice();
    corruptBody[64] = corruptBody[64]! ^ 1;
    await expect(inspectPatchApplication(corruptHeader, "bad")).rejects.toThrow("header JAMCRC");
    await expect(inspectPatchApplication(corruptBody, "bad")).rejects.toThrow("body JAMCRC");
    await expect(inspectPatchApplication(syntheticFls(Uint8Array.of(1), 1, APP_RUN_ADDR + 4), "bad"))
      .rejects.toThrow("layout");
    await expect(inspectPatchApplication(syntheticFls(new Uint8Array(MAX_APP_BYTES - 64)), "boundary", true))
      .resolves.toHaveProperty("stream.length", MAX_APP_BYTES);
    await expect(inspectPatchApplication(syntheticFls(new Uint8Array(MAX_APP_BYTES - 63)), "overflow"))
      .rejects.toThrow("calibration");
    await expect(inspectPatchApplication(new Uint8Array(MAX_INPUT_BYTES + 1), "oversized")).rejects.toThrow("size");
  });

  it("verifies the patch hash, output hash and reconstructed FLS before readiness", async () => {
    const { release, patch } = await syntheticRelease();
    const base = await inspectPatchApplication(samples.base, "base");
    await expect(verifyPatchedApplication(base, patch, release, release.bases[0]!))
      .resolves.toHaveProperty("stream", samples.target);
    const corrupted = patch.slice();
    corrupted[8] = corrupted[8]! ^ 1;
    await expect(verifyPatchedApplication(base, corrupted, release, release.bases[0]!)).rejects.toThrow("Patch size or");
    await expect(verifyPatchedApplication(base, patch, { ...release, appSha256: "0".repeat(64) }, release.bases[0]!))
      .rejects.toThrow("Patched app SHA-256");
    const unsafe = await syntheticRelease(syntheticFls(Uint8Array.of(1, 2), 1, APP_RUN_ADDR + 4));
    await expect(verifyPatchedApplication(base, unsafe.patch, unsafe.release, unsafe.release.bases[0]!))
      .rejects.toThrow("layout");
  });
});

describe("ZWP1", () => {
  it("decodes moved and repeated base ranges with literals", () => {
    const base = Uint8Array.of(1, 2, 3, 4);
    const patch = zwp1(5, 1, 2, 0, 0, 0, 2, 0, 0, 0, 2, 1, 0, 0, 0, 99, 1, 1, 0, 0, 0, 2, 0, 0, 0);
    expect(decodeZwp1(base, patch, 5)).toEqual(Uint8Array.of(3, 4, 99, 2, 3));
  });

  it("generates deterministic exact round trips for growing and shrinking records", () => {
    const moved = new Uint8Array([...samples.base.subarray(32), ...samples.base.subarray(0, 32)]);
    for (const target of [samples.target, moved, samples.base.subarray(25, 115)]) {
      const result = encodeZwp1(samples.base, target);
      expect(result.patch).toEqual(encodeZwp1(samples.base, target).patch);
      expect(result.copiedBytes).toBeGreaterThan(0);
      expect(result.copiedBytes + result.literalBytes).toBe(target.length);
      expect(decodeZwp1(samples.base, result.patch, target.length)).toEqual(target);
    }
  });

  it.each([
    ["header", Uint8Array.of(0x5a)],
    ["unknown opcode", zwp1(1, 7)],
    ["incomplete output", zwp1(1)],
    ["truncated integer", zwp1(1, 1, 1)],
    ["zero copy", zwp1(1, 1, 0, 0, 0, 0, 0, 0, 0, 0)],
    ["zero literal", zwp1(1, 2, 0, 0, 0, 0)],
    ["copy overflow", zwp1(1, 1, 255, 255, 255, 255, 1, 0, 0, 0)],
    ["write overflow", zwp1(1, 2, 255, 255, 255, 255)],
    ["truncated literal", zwp1(1, 2, 1, 0, 0, 0)],
    ["trailing data", zwp1(1, 2, 1, 0, 0, 0, 7, 9)],
    ["output mismatch", zwp1(2, 2, 1, 0, 0, 0, 7)],
  ])("rejects %s", (_, patch) => {
    expect(() => decodeZwp1(Uint8Array.of(1, 2), patch, 1)).toThrow();
  });

  it("refuses out-of-budget output before allocating", () => {
    expect(() => decodeZwp1(samples.base, zwp1(MAX_APP_BYTES + 1), MAX_APP_BYTES + 1)).toThrow("output size");
  });
});
