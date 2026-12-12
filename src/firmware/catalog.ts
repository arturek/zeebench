import { DSO_APP_HEADER_ADDR, DSO_PERSIST_START, FLS_HEADER_LEN, FLS_HEADER_PAGE_LEN } from "../parsers/fls.ts";

export const MAX_INPUT_BYTES = 1024 * 1024;
export const APP_RUN_ADDR = DSO_APP_HEADER_ADDR + FLS_HEADER_PAGE_LEN;
export const MAX_APP_BYTES = FLS_HEADER_LEN + DSO_PERSIST_START - APP_RUN_ADDR;
export const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export interface PatchBase {
  label: string;
  downloadPageUrl: string;
  baseAppBytes: number;
  baseAppSha256: string;
  patchPath: string;
  patchBytes: number;
  patchSha256: string;
}

export interface PatchRelease {
  id: string;
  label: string;
  notes: string;
  model: "DSO3D12";
  hardwareRevisions: string[];
  sourceUrl: string;
  buildInstructionsUrl: string;
  noticesUrl: string;
  appBytes: number;
  appSha256: string;
  bases: PatchBase[];
}

export interface PatchCatalog {
  schemaVersion: 1;
  patchOrigin: string | null;
  releases: PatchRelease[];
}

export function isReleaseId(id: string): boolean {
  return id.length > 0 && !/[^a-z0-9._-]/.test(id) && id !== "." && id !== "..";
}

export function patchPath(id: string, digest: string): string {
  return `/firmware-patches/${id}/${digest}.zwpatch`;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a patch catalog object");
  }
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Expected a patch catalog list");
  return value;
}

function string(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Invalid ${field}`);
  return value;
}

function httpsUrl(value: unknown, field: string): string {
  const raw = string(value, field);
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (!url || !raw.startsWith("https://") || url.username || url.password ||
      /[\s\\]/.test(raw) || /^https:\/\/[^/]*@/.test(raw.split(/[?#]/, 1)[0]!)) {
    throw new Error(`Invalid HTTPS ${field}`);
  }
  return raw;
}

function digest(value: unknown, field: string): string {
  const hash = string(value, field);
  if (hash.length !== 64 || !SHA256_PATTERN.test(hash)) throw new Error(`Invalid ${field}`);
  return hash;
}

function size(value: unknown, min: number, max: number, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

function parseBase(value: unknown, id: string): PatchBase {
  const base = object(value);
  const patchSha256 = digest(base.patchSha256, "patch SHA-256");
  const path = patchPath(id, patchSha256);
  if (base.patchPath !== path) throw new Error("Patch path must be canonical and content-addressed");
  return {
    label: string(base.label, "base label"),
    downloadPageUrl: httpsUrl(base.downloadPageUrl, "publisher URL"),
    baseAppBytes: size(base.baseAppBytes, FLS_HEADER_LEN + 1, MAX_APP_BYTES, "base app size"),
    baseAppSha256: digest(base.baseAppSha256, "base app SHA-256"),
    patchPath: path,
    patchBytes: size(base.patchBytes, 14, MAX_INPUT_BYTES, "patch size"),
    patchSha256,
  };
}

function parseRelease(value: unknown): PatchRelease {
  const release = object(value);
  const id = string(release.id, "release ID");
  if (!isReleaseId(id)) throw new Error("Invalid release ID");
  if (release.model !== "DSO3D12") throw new Error("Unsupported scope model in catalog");
  const hardwareRevisions = list(release.hardwareRevisions).map((revision) => string(revision, "hardware revision"));
  if (!hardwareRevisions.length || new Set(hardwareRevisions).size !== hardwareRevisions.length) {
    throw new Error("Expected distinct tested hardware revisions");
  }
  const bases = list(release.bases).map((base) => parseBase(base, id));
  if (!bases.length || new Set(bases.map((base) => `${base.baseAppBytes}:${base.baseAppSha256}`)).size !== bases.length) {
    throw new Error("Expected distinct base matches");
  }
  return {
    id,
    label: string(release.label, "release label"),
    notes: string(release.notes, "release notes"),
    model: release.model,
    hardwareRevisions,
    sourceUrl: httpsUrl(release.sourceUrl, "source URL"),
    buildInstructionsUrl: httpsUrl(release.buildInstructionsUrl, "build instructions URL"),
    noticesUrl: httpsUrl(release.noticesUrl, "notices URL"),
    appBytes: size(release.appBytes, FLS_HEADER_LEN + 1, MAX_APP_BYTES, "target app size"),
    appSha256: digest(release.appSha256, "target app SHA-256"),
    bases,
  };
}

export function validatePatchCatalog(value: unknown): PatchCatalog {
  const catalog = object(value);
  if (catalog.schemaVersion !== 1) throw new Error("Unknown firmware patch catalog schema");
  const releases = list(catalog.releases).map(parseRelease);
  if (new Set(releases.map((release) => release.id)).size !== releases.length) {
    throw new Error("Duplicate firmware patch release");
  }
  if (!releases.length && catalog.patchOrigin === null) {
    return { schemaVersion: 1, patchOrigin: null, releases };
  }
  const patchOrigin = httpsUrl(catalog.patchOrigin, "patch origin");
  if (new URL(patchOrigin).origin !== patchOrigin) throw new Error("Expected an exact HTTPS patch origin");
  return { schemaVersion: 1, patchOrigin, releases };
}
