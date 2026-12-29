import { describe, expect, it } from "vitest";
import { concatBytes } from "../protocol/bytes.ts";
import { jamCrc32 } from "../protocol/crc.ts";
import {
  DSO_APP_HEADER_ADDR,
  DSO_LEGACY_FPGA_SLOT0_ADDR,
  DSO_PERSIST_START,
  FLS_HEADER_LEN,
  FLS_MAGIC,
  FLS_TYPE_APP,
  FLS_TYPE_SECBOOT,
  isFlsContainer,
  validateFlsFirmware,
} from "./fls.ts";

function buildFlsRecord(opts: {
  imageType: number;
  headerAddr: number;
  runAddr: number;
  body: Uint8Array;
  version?: string;
}): Uint8Array {
  const out = new Uint8Array(FLS_HEADER_LEN + opts.body.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, FLS_MAGIC, true);
  dv.setUint16(4, opts.imageType, true);
  dv.setUint16(6, 0, true);
  dv.setUint32(8, opts.runAddr, true);
  dv.setUint32(12, opts.body.length, true);
  dv.setUint32(16, opts.headerAddr, true);
  dv.setUint32(20, 0, true);
  dv.setUint32(24, jamCrc32(opts.body), true);
  dv.setUint32(28, 1, true);
  if (opts.version) {
    out.set(new TextEncoder().encode(opts.version).subarray(0, 15), 32);
  }
  dv.setUint32(60, jamCrc32(out.subarray(0, 0x3c)), true);
  out.set(opts.body, FLS_HEADER_LEN);
  return out;
}

describe("W806 .fls firmware validator", () => {
  it("accepts a valid multi-record [secboot + app] .fls and selects ONLY the app image", async () => {
    const secboot = buildFlsRecord({
      imageType: FLS_TYPE_SECBOOT,
      headerAddr: 0x08002000,
      runAddr: 0x08002400,
      body: new Uint8Array(2048).fill(0xaa),
      version: "secboot",
    });
    const appBody = new Uint8Array(4096).fill(0x55);
    const app = buildFlsRecord({
      imageType: FLS_TYPE_APP,
      headerAddr: DSO_APP_HEADER_ADDR,
      runAddr: DSO_APP_HEADER_ADDR + 0x400,
      body: appBody,
      version: "v5.0-custom",
    });

    const blob = concatBytes([secboot, app]);
    expect(isFlsContainer(blob)).toBe(true);

    const report = await validateFlsFirmware(blob, "custom.fls");
    expect(report.safeToFlash).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.records.length).toBe(2);
    expect(report.appRecord?.imageType).toBe(FLS_TYPE_APP);
    expect(report.appRecord?.version).toBe("v5.0-custom");
    expect(report.appRecord?.stream.length).toBe(FLS_HEADER_LEN + appBody.length);
    expect(report.warnings.some((w) => /secboot/i.test(w))).toBe(true);
  });

  it("warns without blocking when an app image extends past 0x08087000 into legacy FPGA Slot 0", async () => {
    const bodyAtLimit = new Uint8Array(DSO_LEGACY_FPGA_SLOT0_ADDR - (DSO_APP_HEADER_ADDR + 0x400));
    const appAtLimit = buildFlsRecord({
      imageType: FLS_TYPE_APP,
      headerAddr: DSO_APP_HEADER_ADDR,
      runAddr: DSO_APP_HEADER_ADDR + 0x400,
      body: bodyAtLimit,
    });
    const reportAtLimit = await validateFlsFirmware(appAtLimit, "at-slot0.fls");
    expect(reportAtLimit.safeToFlash).toBe(true);
    expect(reportAtLimit.warnings.some((w) => /0x08087000/i.test(w))).toBe(false);

    const bodyPastLimit = new Uint8Array(DSO_LEGACY_FPGA_SLOT0_ADDR - (DSO_APP_HEADER_ADDR + 0x400) + 0x1000);
    const appPastLimit = buildFlsRecord({
      imageType: FLS_TYPE_APP,
      headerAddr: DSO_APP_HEADER_ADDR,
      runAddr: DSO_APP_HEADER_ADDR + 0x400,
      body: bodyPastLimit,
    });
    const reportPastLimit = await validateFlsFirmware(appPastLimit, "past-slot0.fls");
    expect(reportPastLimit.safeToFlash).toBe(true);
    expect(reportPastLimit.warnings.some((w) => /0x08087000/i.test(w) && /boot the scope normally/i.test(w))).toBe(true);
  });

  it("refuses an app image overlapping persistent calibration storage (>= 0x08096000)", async () => {
    const oversizedLen = DSO_PERSIST_START - (DSO_APP_HEADER_ADDR + 0x400) + 16;
    const app = buildFlsRecord({
      imageType: FLS_TYPE_APP,
      headerAddr: DSO_APP_HEADER_ADDR,
      runAddr: DSO_APP_HEADER_ADDR + 0x400,
      body: new Uint8Array(oversizedLen),
    });

    const report = await validateFlsFirmware(app, "oversized.fls");
    expect(report.safeToFlash).toBe(false);
    expect(report.errors.some((e) => /persistent calibration/i.test(e))).toBe(true);
  });

  it("refuses corrupted header or body JAMCRC-32", async () => {
    const app = buildFlsRecord({
      imageType: FLS_TYPE_APP,
      headerAddr: DSO_APP_HEADER_ADDR,
      runAddr: DSO_APP_HEADER_ADDR + 0x400,
      body: new Uint8Array(512).fill(0x11),
    });
    app[FLS_HEADER_LEN + 10] = (app[FLS_HEADER_LEN + 10] ?? 0) ^ 0xff; // corrupt body

    const report = await validateFlsFirmware(app, "corrupt.fls");
    expect(report.safeToFlash).toBe(false);
    expect(report.errors.some((e) => /body JAMCRC-32/i.test(e))).toBe(true);
  });
});
