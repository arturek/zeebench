/**
 * Linked Gallery Folder support via the File System Access API.
 *
 * Lets users pick any local directory — including Google Drive for Desktop,
 * Microsoft OneDrive, Dropbox, or ChromeOS Google Drive folders — to store and
 * load captures directly on disk without cloud APIs or external accounts.
 *
 * Supports one level of project subdirectories, capture renaming, and moving
 * captures between projects and the root folder.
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

export interface GalleryDirectoryHandle {
  readonly kind: "directory";
  readonly name: string;
  values(): AsyncIterableIterator<GalleryFileHandle | GalleryDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<GalleryFileHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<GalleryDirectoryHandle>;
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

function isNotFoundError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && "name" in err && err.name === "NotFoundError");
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

export function sanitizeProjectName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") return "";
  return cleaned.slice(0, 64).replace(/[.\s]+$/g, "");
}

export function sanitizeUserFilenameStem(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") return "";
  return cleaned.slice(0, 80).replace(/[.\s]+$/g, "");
}

export function splitFolderPath(relativePath: string): { project?: string; basename: string } {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const slash = normalized.indexOf("/");
  if (slash <= 0) {
    return { basename: normalized };
  }
  const project = normalized.slice(0, slash);
  const basename = normalized.slice(slash + 1);
  return { project, basename };
}

export function joinFolderPath(project: string | undefined, basename: string): string {
  return project ? `${project}/${basename}` : basename;
}

export function buildRenamedBasename(newTitle: string, currentBasename: string): string {
  const dot = currentBasename.lastIndexOf(".");
  const ext = dot > 0 ? currentBasename.slice(dot) : "";
  const raw =
    ext && newTitle.trim().toLowerCase().endsWith(ext.toLowerCase())
      ? newTitle.trim().slice(0, -ext.length)
      : newTitle;
  const stem = sanitizeUserFilenameStem(raw) || "capture";
  return `${stem}${ext}`;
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
  const cleanProject = capture.project ? sanitizeProjectName(capture.project) || undefined : undefined;
  if (capture.kind === "lcd-screenshot") {
    if (capture.rawBytes.length === 0 || !isZwShot(capture.rawBytes)) {
      return null;
    }
    const copy = new Uint8Array(capture.rawBytes.byteLength);
    copy.set(capture.rawBytes);
    return {
      filename: capture.folderFilename ?? joinFolderPath(cleanProject, buildCaptureFilename(capture, "zwshot")),
      bytes: copy,
    };
  }
  if (getSampleCount(capture) === 0) {
    return null;
  }
  const bytes = serializeCaptureContainer(capture, { format: "zbs", manualScale });
  return {
    filename: capture.folderFilename ?? joinFolderPath(cleanProject, buildCaptureFilename(capture, "zbs")),
    bytes,
  };
}

async function resolveDirectory(
  root: GalleryDirectoryHandle,
  project: string | undefined,
  create: boolean,
): Promise<GalleryDirectoryHandle> {
  if (!project) return root;
  return root.getDirectoryHandle(project, { create });
}

export async function ensureProjectDirectory(
  root: GalleryDirectoryHandle,
  project: string,
): Promise<{ ok: boolean; error?: string }> {
  const clean = sanitizeProjectName(project);
  if (!clean) {
    return { ok: false, error: "Invalid project name." };
  }
  try {
    await root.getDirectoryHandle(clean, { create: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatError(err) };
  }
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
    const { project, basename } = splitFolderPath(serialized.filename);
    const dir = await resolveDirectory(handle, project, true);
    const fileHandle = await dir.getFileHandle(basename, { create: true });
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
  relativePath: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { project, basename } = splitFolderPath(relativePath);
    const dir = await resolveDirectory(handle, project, false);
    await dir.removeEntry(basename);
    return { ok: true };
  } catch (err) {
    if (isNotFoundError(err)) {
      return { ok: true };
    }
    return { ok: false, error: formatError(err) };
  }
}

export async function renameOrMoveCaptureInFolder(
  root: GalleryDirectoryHandle,
  opts: {
    capture: CaptureItem;
    oldRelativePath: string;
    newProject: string | undefined;
    newBasename: string;
    manualScale: ManualScale;
  },
): Promise<{ ok: boolean; filename?: string; error?: string }> {
  const cleanProject = opts.newProject ? sanitizeProjectName(opts.newProject) || undefined : undefined;
  const targetRelativePath = joinFolderPath(cleanProject, opts.newBasename);

  try {
    const destDir = await resolveDirectory(root, cleanProject, true);
    if (targetRelativePath !== opts.oldRelativePath) {
      let exists = false;
      try {
        await destDir.getFileHandle(opts.newBasename, { create: false });
        exists = true;
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }
      if (exists) {
        return {
          ok: false,
          error: `A file named "${opts.newBasename}" already exists in ${cleanProject ?? "the root folder"}.`,
        };
      }
    }

    let bytesToWrite: Uint8Array<ArrayBuffer>;
    if (
      opts.newBasename.toLowerCase().endsWith(".zbs") &&
      opts.capture.kind !== "lcd-screenshot" &&
      getSampleCount(opts.capture) > 0
    ) {
      bytesToWrite = serializeCaptureContainer(opts.capture, {
        format: "zbs",
        manualScale: opts.manualScale,
      });
    } else {
      const old = splitFolderPath(opts.oldRelativePath);
      const oldDir = await resolveDirectory(root, old.project, false);
      const oldHandle = await oldDir.getFileHandle(old.basename, { create: false });
      const oldFile = await oldHandle.getFile();
      const buf = await oldFile.arrayBuffer();
      const copy = new Uint8Array(buf.byteLength);
      copy.set(new Uint8Array(buf));
      bytesToWrite = copy;
    }

    const destFileHandle = await destDir.getFileHandle(opts.newBasename, { create: true });
    const writable = await destFileHandle.createWritable();
    await writable.write(bytesToWrite);
    await writable.close();

    if (targetRelativePath !== opts.oldRelativePath) {
      await deleteCaptureFromFolder(root, opts.oldRelativePath);
    }

    return { ok: true, filename: targetRelativePath };
  } catch (err) {
    return { ok: false, error: formatError(err) };
  }
}

export interface FolderScanResult {
  captures: CaptureItem[];
  presentFilenames: Set<string>;
  projects: string[];
  warnings: string[];
  skippedCount: number;
}

async function scanDirectoryFiles(
  dir: GalleryDirectoryHandle,
  project: string | undefined,
  opts: {
    deviceVariant: DeviceVariant;
    existingByFilename?: ReadonlyMap<string, CaptureItem[]>;
  },
  out: {
    captures: CaptureItem[];
    presentFilenames: Set<string>;
    warnings: string[];
    skippedCount: number;
  },
): Promise<GalleryDirectoryHandle[]> {
  const fileEntries: GalleryFileHandle[] = [];
  const subdirs: GalleryDirectoryHandle[] = [];

  for await (const entry of dir.values()) {
    if (entry.name.startsWith(".")) continue;
    if (entry.kind === "directory") {
      if (project === undefined) subdirs.push(entry);
      continue;
    }
    if (!hasRecognizedExtension(entry.name)) continue;
    fileEntries.push(entry);
  }
  fileEntries.sort((a, b) => a.name.localeCompare(b.name));
  subdirs.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of fileEntries) {
    const name = entry.name;
    const relativePath = joinFolderPath(project, name);
    const lower = name.toLowerCase();
    out.presentFilenames.add(relativePath);

    const existing = opts.existingByFilename?.get(relativePath);
    if (existing && existing.length > 0) {
      for (const item of existing) {
        out.captures.push(
          item.project === project ? item : { ...item, project },
        );
      }
      continue;
    }

    try {
      const file = await entry.getFile();
      if (file.size > MAX_CONTAINER_FILE_BYTES) {
        out.skippedCount++;
        out.warnings.push(`Skipped ${relativePath}: exceeds 128 MiB limit.`);
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (lower.endsWith(".zbs") || lower.endsWith(".sr") || isSrOrZbsArchive(bytes)) {
        const items = await parseCaptureContainer(bytes, name, (msg) => out.warnings.push(msg));
        for (const item of items) {
          out.captures.push({ ...item, project, folderFilename: relativePath });
        }
        continue;
      }
      const parsed = detectAndParse(bytes, opts.deviceVariant);
      if (!parsed) {
        out.skippedCount++;
        continue;
      }
      if (parsed.kind === "zwflsh") {
        out.presentFilenames.delete(relativePath);
        out.skippedCount++;
        continue;
      }
      if (parsed.kind === "zwcap") {
        parsed.records.forEach((rec, i) => {
          out.captures.push({ ...captureFromZwCapRecord(rec, i), project, folderFilename: relativePath });
        });
      } else if (parsed.kind === "zwshot") {
        out.captures.push({
          ...captureFromZwShot(parsed.image, bytes, name),
          project,
          folderFilename: relativePath,
        });
      } else if (parsed.kind === "zwdump") {
        out.captures.push({
          ...captureFromZwDump(parsed.dump, bytes, name),
          project,
          folderFilename: relativePath,
        });
      } else if (parsed.kind === "zwenv") {
        out.captures.push({
          ...captureFromZwEnv(parsed.env, bytes, name),
          project,
          folderFilename: relativePath,
        });
      } else if (parsed.kind === "screenshot") {
        out.captures.push({
          ...captureFromScreenshotPacket(parsed.packet, bytes, name),
          project,
          folderFilename: relativePath,
        });
      } else if (parsed.kind === "ascii") {
        parsed.captures.forEach((cap, idx) => {
          const title = parsed.captures.length > 1 ? `${name} #${idx + 1}` : name;
          out.captures.push({
            ...captureFromAscii(cap, bytes, title),
            project,
            folderFilename: relativePath,
          });
        });
      }
    } catch (err) {
      out.warnings.push(`Failed to load ${relativePath}: ${formatError(err)}`);
    }
  }

  return subdirs;
}

export async function scanGalleryFolder(
  handle: GalleryDirectoryHandle,
  opts: {
    deviceVariant: DeviceVariant;
    existingByFilename?: ReadonlyMap<string, CaptureItem[]>;
  },
): Promise<FolderScanResult> {
  const out = {
    captures: [] as CaptureItem[],
    presentFilenames: new Set<string>(),
    warnings: [] as string[],
    skippedCount: 0,
  };

  const subdirs = await scanDirectoryFiles(handle, undefined, opts, out);
  const projects: string[] = [];

  for (const subdir of subdirs) {
    projects.push(subdir.name);
    await scanDirectoryFiles(subdir, subdir.name, opts, out);
  }

  out.captures.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  projects.sort((a, b) => a.localeCompare(b));

  return {
    captures: out.captures,
    presentFilenames: out.presentFilenames,
    projects,
    warnings: out.warnings,
    skippedCount: out.skippedCount,
  };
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
