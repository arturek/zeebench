import {
  DSO_APP_HEADER_ADDR, DSO_PERSIST_START, FLS_TYPE_APP, FLS_TYPE_SECBOOT,
  sha256Hex, validateFlsFirmware, type FlsValidationReport,
} from "../parsers/fls.ts";
import { APP_RUN_ADDR, MAX_APP_BYTES, MAX_INPUT_BYTES, type PatchBase, type PatchRelease } from "./catalog.ts";

export async function inspectPatchApplication(bytes: Uint8Array, name: string, standalone = false) {
  if (bytes.length > (standalone ? MAX_APP_BYTES : MAX_INPUT_BYTES)) {
    throw new Error("Firmware exceeds the size limit");
  }
  return patchApplicationFromReport(await validateFlsFirmware(bytes, name), standalone);
}

export async function patchApplicationFromReport(report: FlsValidationReport, standalone = false) {
  if (report.fileSize > (standalone ? MAX_APP_BYTES : MAX_INPUT_BYTES)) {
    throw new Error("Firmware exceeds the size limit");
  }
  const app = report.appRecord;
  if (!report.safeToFlash || !app) throw new Error(report.errors.join("; "));
  if (report.records.filter((record) => record.imageType === FLS_TYPE_APP).length !== 1) {
    throw new Error("Expected exactly one application record");
  }
  if (standalone ? report.records.length !== 1 :
      report.records.some((record) => record.imageType !== FLS_TYPE_APP && record.imageType !== FLS_TYPE_SECBOOT)) {
    throw new Error("Unexpected firmware record");
  }
  if (app.headerAddr !== DSO_APP_HEADER_ADDR || app.runAddr !== APP_RUN_ADDR ||
      app.spanEnd > DSO_PERSIST_START || app.stream.length > MAX_APP_BYTES) {
    throw new Error("Application record is outside the expected DSO3D12 layout");
  }
  const sha256 = standalone || report.records.length === 1 ? report.sha256 : await sha256Hex(app.stream);
  return { report, stream: app.stream, sha256 };
}

export type PatchApplication = Awaited<ReturnType<typeof inspectPatchApplication>>;

export function matchPatchBase(release: PatchRelease, app: PatchApplication): PatchBase | undefined {
  return release.bases.find((base) => base.baseAppBytes === app.stream.length && base.baseAppSha256 === app.sha256);
}

/** Find the matching base entry across releases, checking the preferred release first. */
export function matchPatchRelease(
  releases: readonly PatchRelease[],
  app: PatchApplication,
  preferred?: PatchRelease,
): { release: PatchRelease; base: PatchBase } | undefined {
  if (preferred) {
    const base = matchPatchBase(preferred, app);
    if (base) return { release: preferred, base };
  }
  for (const release of releases) {
    if (release === preferred) continue;
    const base = matchPatchBase(release, app);
    if (base) return { release, base };
  }
  return undefined;
}
