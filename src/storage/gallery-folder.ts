/**
 * Linked Gallery Folder support via the File System Access API.
 *
 * Lets users pick any local directory — including Google Drive for Desktop,
 * Microsoft OneDrive, Dropbox, or ChromeOS Google Drive folders — to store and
 * load captures directly on disk without cloud APIs or external accounts.
 */

import {
  captureFromAscii,
  captureFromScreenshotPacket,
  captureFromZwCapRecord,
  captureFromZwDump,
  captureFromZwEnv,
  captureFromZwShot,
  getSampleCount,
  type CaptureItem,
  type ManualScale,
} from "../model/capture.ts";
import { detectAndParse } from "../parsers/detect.ts";
import type { DeviceVariant } from "../parsers/screenshot.ts";
import {
  MAX_CONTAINER_FILE_BYTES,
  isSrOrZbsArchive,
  parseCaptureContainer,
  serializeCaptureContainer,
} from "../parsers/sr-container.ts";
import { isZwShot } from "../parsers/zwshot.ts";

export type GalleryPermissionState = "granted" | "denied" | "prompt";

export interface GalleryWritableFileStream {
  write(data: BufferSource): Promise<void>;
  close(): Promise<void>;
}

export interface GalleryFileHandle {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<Pick<File, "name" | "size" | "arrayBuffer">>;
  createWritable(): Promise<GalleryWritableFileStream>;
}

export interface GalleryDirectoryEntry {
  readonly kind: "directory";
  readonly name: string;
}

export interface GalleryDirectoryHandle {
  readonly kind: "directory";
  readonly name: string;
  values(): AsyncIterableIterator<GalleryFileHandle | GalleryDirectoryEntry>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<GalleryFileHandle>;
  removeEntry(name: string): Promise<void>;
  queryPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<GalleryPermissionState>;
  requestPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<GalleryPermissionState>;
}

export type GalleryFolderStatus = "unlinked" | "needs-permission" | "connected" | "syncing";

interface WindowWithDirectoryPicker {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read" | "readwrite";
  }) => Promise<GalleryDirectoryHandle>;
}

const RECOGNIZED_EXTENSIONS = [
  ".zbs",
  ".sr",
  ".zwcap",
  ".zwshot",
  ".zwdump",
  ".zwenv",
  ".bin",
  ".txt",
  ".dat",
] as const;

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function hasRecognizedExtension(filename: string): boolean {
  const lower = filename.toLowerCase();
  return RECOGNIZED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function isGalleryFolderSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === "function"
  );
}

export async function pickGalleryFolder(): Promise<GalleryDirectoryHandle | null> {
  const picker =
    typeof window !== "undefined"
      ? (window as WindowWithDirectoryPicker).showDirectoryPicker
      : undefined;
  if (typeof picker !== "function") {
    throw new Error("File System Access API is not supported in this browser");
  }
  try {
    return await picker({ id: "zeebench-gallery", mode: "readwrite" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return null;
    }
    if (err && typeof err === "object" && "name" in err && err.name === "AbortError") {
      return null;
    }
    throw err;
  }
}

export async function queryFolderPermission(
  handle: GalleryDirectoryHandle,
): Promise<GalleryPermissionState> {
  if (typeof handle.queryPermission !== "function") return "granted";
  try {
    return await handle.queryPermission({ mode: "readwrite" });
  } catch {
    return "prompt";
  }
}

export async function requestFolderPermission(
  handle: GalleryDirectoryHandle,
): Promise<GalleryPermissionState> {
  if (typeof handle.requestPermission !== "function") return "granted";
  try {
    return await handle.requestPermission({ mode: "readwrite" });
  } catch {
    return "denied";
  }
}

function formatUtcStamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "capture";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}_` +
    `${pad(d.getUTCHours())}-${pad(d.getUTCMinutes())}-${pad(d.getUTCSeconds())}`
  );
}

function sanitizeTitlePart(title: string): string {
  const cleaned = title
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+|[._]+$/g, "");
  return cleaned.slice(0, 48).replace(/[._]+$/g, "");
}

function extractShortId(id: string): string {
  const alnum = id.replace(/[^a-zA-Z0-9]/g, "");
  return (alnum.slice(-8) || "00000000").toLowerCase();
}

export function buildCaptureFilename(capture: CaptureItem, ext: "zbs" | "zwshot"): string {
  const stamp = formatUtcStamp(capture.createdAt);
  const safeTitle = sanitizeTitlePart(capture.title);
  const shortId = extractShortId(capture.id);
  return safeTitle ? `${stamp}_${safeTitle}_${shortId}.${ext}` : `${stamp}_${shortId}.${ext}`;
}

export function serializeCaptureForFolder(
  capture: CaptureItem,
  manualScale: ManualScale,
): { filename: string; bytes: Uint8Array<ArrayBuffer> } | null {
  if (capture.kind === "lcd-screenshot") {
    if (capture.rawBytes.length === 0 || !isZwShot(capture.rawBytes)) {
      return null;
    }
    const copy = new Uint8Array(capture.rawBytes.byteLength);
    copy.set(capture.rawBytes);
    return {
      filename: capture.folderFilename ?? buildCaptureFilename(capture, "zwshot"),
      bytes: copy,
    };
  }
  if (getSampleCount(capture) === 0) {
    return null;
  }
  const bytes = serializeCaptureContainer(capture, { format: "zbs", manualScale });
  return {
    filename: capture.folderFilename ?? buildCaptureFilename(capture, "zbs"),
    bytes,
  };
}

export interface FolderWriteResult {
  ok: boolean;
  filename?: string;
  skipped?: boolean;
  error?: string;
}

export async function writeCaptureToFolder(
  handle: GalleryDirectoryHandle,
  capture: CaptureItem,
  manualScale: ManualScale,
): Promise<FolderWriteResult> {
  try {
    const serialized = serializeCaptureForFolder(capture, manualScale);
    if (!serialized) {
      return { ok: true, skipped: true };
    }
    const fileHandle = await handle.getFileHandle(serialized.filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(serialized.bytes);
    await writable.close();
    return { ok: true, filename: serialized.filename };
  } catch (err) {
    return { ok: false, error: formatError(err) };
  }
}

export async function deleteCaptureFromFolder(
  handle: GalleryDirectoryHandle,
  filename: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await handle.removeEntry(filename);
    return { ok: true };
  } catch (err) {
    if (err && typeof err === "object" && "name" in err && err.name === "NotFoundError") {
      return { ok: true };
    }
    return { ok: false, error: formatError(err) };
  }
}

export interface FolderScanResult {
  captures: CaptureItem[];
  presentFilenames: Set<string>;
  warnings: string[];
  skippedCount: number;
}

export async function scanGalleryFolder(
  handle: GalleryDirectoryHandle,
  opts: {
    deviceVariant: DeviceVariant;
    existingByFilename?: ReadonlyMap<string, CaptureItem[]>;
  },
): Promise<FolderScanResult> {
  const entries: GalleryFileHandle[] = [];
  for await (const entry of handle.values()) {
    if (entry.kind !== "file") continue;
    if (entry.name.startsWith(".")) continue;
    if (!hasRecognizedExtension(entry.name)) continue;
    entries.push(entry);
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));

  const captures: CaptureItem[] = [];
  const presentFilenames = new Set<string>();
  const warnings: string[] = [];
  let skippedCount = 0;

  for (const entry of entries) {
    const name = entry.name;
    const lower = name.toLowerCase();
    presentFilenames.add(name);

    const existing = opts.existingByFilename?.get(name);
    if (existing && existing.length > 0) {
      for (const item of existing) {
        captures.push(item);
      }
      continue;
    }

    try {
      const file = await entry.getFile();
      if (file.size > MAX_CONTAINER_FILE_BYTES) {
        skippedCount++;
        warnings.push(`Skipped ${name}: exceeds 128 MiB limit.`);
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (lower.endsWith(".zbs") || lower.endsWith(".sr") || isSrOrZbsArchive(bytes)) {
        const items = await parseCaptureContainer(bytes, name, (msg) => warnings.push(msg));
        for (const item of items) {
          captures.push({ ...item, folderFilename: name });
        }
        continue;
      }
      const parsed = detectAndParse(bytes, opts.deviceVariant);
      if (!parsed) {
        skippedCount++;
        continue;
      }
      if (parsed.kind === "zwflsh") {
        presentFilenames.delete(name);
        skippedCount++;
        continue;
      }
      if (parsed.kind === "zwcap") {
        parsed.records.forEach((rec, i) => {
          captures.push({ ...captureFromZwCapRecord(rec, i), folderFilename: name });
        });
      } else if (parsed.kind === "zwshot") {
        captures.push({ ...captureFromZwShot(parsed.image, bytes, name), folderFilename: name });
      } else if (parsed.kind === "zwdump") {
        captures.push({ ...captureFromZwDump(parsed.dump, bytes, name), folderFilename: name });
      } else if (parsed.kind === "zwenv") {
        captures.push({ ...captureFromZwEnv(parsed.env, bytes, name), folderFilename: name });
      } else if (parsed.kind === "screenshot") {
        captures.push({
          ...captureFromScreenshotPacket(parsed.packet, bytes, name),
          folderFilename: name,
        });
      } else if (parsed.kind === "ascii") {
        parsed.captures.forEach((cap, idx) => {
          const title = parsed.captures.length > 1 ? `${name} #${idx + 1}` : name;
          captures.push({ ...captureFromAscii(cap, bytes, title), folderFilename: name });
        });
      }
    } catch (err) {
      warnings.push(`Failed to load ${name}: ${formatError(err)}`);
    }
  }

  captures.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { captures, presentFilenames, warnings, skippedCount };
}

export interface ReconcileFolderResult {
  next: CaptureItem[];
  added: CaptureItem[];
  removedIds: string[];
}

export function reconcileFolderCaptures(
  current: readonly CaptureItem[],
  scan: { captures: readonly CaptureItem[]; presentFilenames: ReadonlySet<string> },
): ReconcileFolderResult {
  const currentIds = new Set(current.map((c) => c.id));
  const localOnly: CaptureItem[] = [];
  const removedIds: string[] = [];

  for (const item of current) {
    if (!item.folderFilename) {
      localOnly.push(item);
    } else if (!scan.presentFilenames.has(item.folderFilename)) {
      removedIds.push(item.id);
    }
  }

  const seenIds = new Set<string>();
  const next: CaptureItem[] = [];
  const added: CaptureItem[] = [];

  for (const item of localOnly) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    next.push(item);
  }
  for (const item of scan.captures) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    next.push(item);
    if (!currentIds.has(item.id)) {
      added.push(item);
    }
  }

  next.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { next, added, removedIds };
}
