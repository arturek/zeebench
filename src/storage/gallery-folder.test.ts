import { describe, expect, it } from "vitest";
import { DEFAULT_MANUAL_SCALE, type CaptureItem } from "../model/capture.ts";
import { crc32 } from "../protocol/crc.ts";
import {
  buildCaptureFilename,
  buildRenamedBasename,
  deleteCaptureFromFolder,
  ensureProjectDirectory,
  joinFolderPath,
  reconcileFolderCaptures,
  renameOrMoveCaptureInFolder,
  sanitizeProjectName,
  scanGalleryFolder,
  splitFolderPath,
  writeCaptureToFolder,
  type GalleryDirectoryHandle,
  type GalleryFileHandle,
} from "./gallery-folder.ts";

interface MockDirNode {
  files: Map<string, Uint8Array>;
  subdirs: Map<string, MockDirNode>;
}

function createMockDirectory(
  name = "MockGallery",
  node: MockDirNode = { files: new Map(), subdirs: new Map() },
): {
  handle: GalleryDirectoryHandle;
  files: Map<string, Uint8Array>;
  subdirs: Map<string, MockDirNode>;
} {
  const makeFileHandle = (target: MockDirNode, fileName: string): GalleryFileHandle => ({
    kind: "file",
    name: fileName,
    getFile: async () => {
      const data = target.files.get(fileName);
      if (!data) {
        const err = new Error(`File not found: ${fileName}`);
        err.name = "NotFoundError";
        throw err;
      }
      return {
        name: fileName,
        size: data.byteLength,
        arrayBuffer: async () => {
          const copy = new Uint8Array(data.byteLength);
          copy.set(data);
          return copy.buffer;
        },
      };
    },
    createWritable: async () => {
      const chunks: Uint8Array[] = [];
      return {
        write: async (data: BufferSource) => {
          const view =
            data instanceof ArrayBuffer
              ? new Uint8Array(data)
              : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          chunks.push(view.slice());
        },
        close: async () => {
          const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
          }
          target.files.set(fileName, merged);
        },
      };
    },
  });

  const makeDirHandle = (dirName: string, target: MockDirNode): GalleryDirectoryHandle => ({
    kind: "directory",
    name: dirName,
    async *values(): AsyncIterableIterator<GalleryFileHandle | GalleryDirectoryHandle> {
      for (const [subName, subNode] of target.subdirs.entries()) {
        yield makeDirHandle(subName, subNode);
      }
      for (const fileName of target.files.keys()) {
        yield makeFileHandle(target, fileName);
      }
    },
    getFileHandle: async (fileName: string, options?: { create?: boolean }) => {
      if (!target.files.has(fileName)) {
        if (!options?.create) {
          const err = new Error(`File not found: ${fileName}`);
          err.name = "NotFoundError";
          throw err;
        }
        target.files.set(fileName, new Uint8Array(0));
      }
      return makeFileHandle(target, fileName);
    },
    getDirectoryHandle: async (subName: string, options?: { create?: boolean }) => {
      let sub = target.subdirs.get(subName);
      if (!sub) {
        if (!options?.create) {
          const err = new Error(`Directory not found: ${subName}`);
          err.name = "NotFoundError";
          throw err;
        }
        sub = { files: new Map(), subdirs: new Map() };
        target.subdirs.set(subName, sub);
      }
      return makeDirHandle(subName, sub);
    },
    removeEntry: async (entryName: string) => {
      if (!target.files.delete(entryName) && !target.subdirs.delete(entryName)) {
        const err = new Error(`Entry not found: ${entryName}`);
        err.name = "NotFoundError";
        throw err;
      }
    },
  });

  return {
    handle: makeDirHandle(name, node),
    files: node.files,
    subdirs: node.subdirs,
  };
}

function makeWaveformCapture(overrides: Partial<CaptureItem> = {}): CaptureItem {
  return {
    id: "abc12345-6789-0000-0000-00001234abcd",
    kind: "fpga-dump",
    title: "CH1 Sine 1kHz",
    createdAt: "2026-12-26T18:30:05.000Z",
    deviceModel: "DSO3D12",
    rawBytes: new Uint8Array(0),
    ch1: { kind: "raw", samples: new Uint8Array([100, 128, 156, 128]) },
    ch2: null,
    visibleRange: null,
    scopeState: null,
    lcd: null,
    ...overrides,
  };
}

function buildValidZwShot(width = 2, height = 2): Uint8Array {
  const palLen = 4;
  const fbLen = width * height;
  const payload = new Uint8Array(palLen + fbLen);
  payload.set([0xff, 0xff, 0x00, 0x00], 0); // 2 RGB565 entries
  payload.set([0, 1, 1, 0], palLen);
  const pal = payload.subarray(0, palLen);
  const fb = payload.subarray(palLen);

  const out = new Uint8Array(64 + payload.length);
  out.set([0x5a, 0x57, 0x53, 0x48, 0x4f, 0x54, 0x00, 0x00], 0); // "ZWSHOT\0\0"
  const dv = new DataView(out.buffer);
  dv.setUint32(8, 7, true); // version
  dv.setUint32(12, width, true);
  dv.setUint32(16, height, true);
  dv.setUint32(20, fbLen, true);
  dv.setUint32(24, palLen, true);
  dv.setUint32(28, payload.length, true);
  dv.setUint32(32, crc32(fb), true);
  dv.setUint32(36, crc32(pal), true);
  dv.setUint32(40, 128, true); // blockSize
  dv.setUint32(44, 1, true); // totalBlocks
  dv.setUint32(48, 0, true); // mode = RAW
  dv.setUint32(52, payload.length, true);
  out.set(payload, 64);
  return out;
}

describe("gallery-folder", () => {
  it("sanitizes project names, splits/joins paths, and builds renamed basenames", () => {
    expect(sanitizeProjectName('  Power: Supply/Rev*1?  ')).toBe("Power Supply Rev 1");
    expect(sanitizeProjectName("..")).toBe("");
    expect(sanitizeProjectName("   ")).toBe("");
    expect(splitFolderPath("PSU/test.zbs")).toEqual({ project: "PSU", basename: "test.zbs" });
    expect(splitFolderPath("test.zbs")).toEqual({ basename: "test.zbs" });
    expect(joinFolderPath("PSU", "test.zbs")).toBe("PSU/test.zbs");
    expect(joinFolderPath(undefined, "test.zbs")).toBe("test.zbs");
    expect(buildRenamedBasename("Rail Ripple 5V", "old.zbs")).toBe("Rail Ripple 5V.zbs");
    expect(buildRenamedBasename("Rail Ripple 5V.zbs", "old.zbs")).toBe("Rail Ripple 5V.zbs");
    expect(buildRenamedBasename("///", "old.zwshot")).toBe("capture.zwshot");
  });

  it("builds safe, deterministic filenames for OneDrive/Google Drive", () => {
    const cap = makeWaveformCapture({
      title: 'CH1: Test/Wave*?"<>|  Very Long Title Exceeding Forty Eight Characters Easily',
      id: "id-9999-zz12ab34",
      createdAt: "2026-12-26T18:30:05.000Z",
    });
    const name = buildCaptureFilename(cap, "zbs");
    expect(name).toMatch(/^2026-12-26_18-30-05_[a-zA-Z0-9._-]{1,48}_zz12ab34\.zbs$/);
    expect(name).not.toMatch(/[:/*?"<>|\s]/);

    const lcdName = buildCaptureFilename(
      makeWaveformCapture({ kind: "lcd-screenshot", title: "...", createdAt: "invalid" }),
      "zwshot",
    );
    expect(lcdName).toBe("capture_1234abcd.zwshot");
  });

  it("round-trips waveform (.zbs) and LCD (.zwshot) captures through a directory handle", async () => {
    const { handle, files } = createMockDirectory();
    const waveform = makeWaveformCapture();
    const zwshotBytes = buildValidZwShot();
    const lcd = makeWaveformCapture({
      id: "lcd-0001-beefcafe",
      kind: "lcd-screenshot",
      title: "LCD Shot",
      createdAt: "2026-12-26T18:31:00.000Z",
      rawBytes: zwshotBytes,
      ch1: null,
      lcd: {
        width: 2,
        height: 2,
        rgba: new Uint8ClampedArray(16),
        mode: "raw",
      },
    });

    const wRes = await writeCaptureToFolder(handle, waveform, DEFAULT_MANUAL_SCALE);
    expect(wRes.ok).toBe(true);
    expect(wRes.filename?.endsWith(".zbs")).toBe(true);

    const lRes = await writeCaptureToFolder(handle, lcd, DEFAULT_MANUAL_SCALE);
    expect(lRes.ok).toBe(true);
    expect(lRes.filename?.endsWith(".zwshot")).toBe(true);
    expect(files.size).toBe(2);

    const scan = await scanGalleryFolder(handle, { deviceVariant: "dso3d12" });
    expect(scan.warnings).toEqual([]);
    expect(scan.captures).toHaveLength(2);
    expect(scan.captures[0]?.folderFilename).toBe(wRes.filename);
    expect(scan.captures[0]?.project).toBeUndefined();
    expect(scan.captures[0]?.ch1?.kind).toBe("raw");
    expect(scan.captures[1]?.folderFilename).toBe(lRes.filename);
    expect(scan.captures[1]?.kind).toBe("lcd-screenshot");
  });

  it("scans project subfolders including empty ones and deletes nested files", async () => {
    const { handle, subdirs } = createMockDirectory();
    expect((await ensureProjectDirectory(handle, "EmptyProject")).ok).toBe(true);

    const projCap = makeWaveformCapture({
      id: "proj-0001-11223344",
      title: "Gate Drive",
      project: "Inverter",
    });
    const wRes = await writeCaptureToFolder(handle, projCap, DEFAULT_MANUAL_SCALE);
    expect(wRes.ok).toBe(true);
    expect(wRes.filename?.startsWith("Inverter/")).toBe(true);

    const scan = await scanGalleryFolder(handle, { deviceVariant: "dso3d12" });
    expect(scan.projects).toEqual(["EmptyProject", "Inverter"]);
    expect(scan.captures).toHaveLength(1);
    expect(scan.captures[0]?.project).toBe("Inverter");
    expect(scan.captures[0]?.folderFilename).toBe(wRes.filename);

    expect(await deleteCaptureFromFolder(handle, wRes.filename!)).toEqual({ ok: true });
    expect(subdirs.get("Inverter")?.files.size).toBe(0);
  });

  it("renames .zbs captures, updates embedded title, rejects collisions, and moves between projects", async () => {
    const { handle, files, subdirs } = createMockDirectory();
    const cap1 = makeWaveformCapture({ id: "ren-0001-aaaa1111", title: "Original" });
    const w1 = await writeCaptureToFolder(handle, cap1, DEFAULT_MANUAL_SCALE);
    expect(w1.ok && w1.filename).toBeTruthy();

    const cap2 = makeWaveformCapture({ id: "ren-0002-bbbb2222", title: "Existing" });
    await handle.getFileHandle("Existing.zbs", { create: true });
    files.set("Existing.zbs", new Uint8Array([1]));

    const collision = await renameOrMoveCaptureInFolder(handle, {
      capture: { ...cap1, title: "Existing" },
      oldRelativePath: w1.filename!,
      newProject: undefined,
      newBasename: "Existing.zbs",
      manualScale: DEFAULT_MANUAL_SCALE,
    });
    expect(collision.ok).toBe(false);
    expect(collision.error).toContain("already exists");

    const renamed = await renameOrMoveCaptureInFolder(handle, {
      capture: { ...cap1, title: "Renamed Wave" },
      oldRelativePath: w1.filename!,
      newProject: undefined,
      newBasename: "Renamed Wave.zbs",
      manualScale: DEFAULT_MANUAL_SCALE,
    });
    expect(renamed).toEqual({ ok: true, filename: "Renamed Wave.zbs" });
    expect(files.has(w1.filename!)).toBe(false);
    expect(files.has("Renamed Wave.zbs")).toBe(true);

    const moved = await renameOrMoveCaptureInFolder(handle, {
      capture: { ...cap1, title: "Renamed Wave", project: "Bench A" },
      oldRelativePath: "Renamed Wave.zbs",
      newProject: "Bench A",
      newBasename: "Renamed Wave.zbs",
      manualScale: DEFAULT_MANUAL_SCALE,
    });
    expect(moved).toEqual({ ok: true, filename: "Bench A/Renamed Wave.zbs" });
    expect(files.has("Renamed Wave.zbs")).toBe(false);
    expect(subdirs.get("Bench A")?.files.has("Renamed Wave.zbs")).toBe(true);

    const scan = await scanGalleryFolder(handle, { deviceVariant: "dso3d12" });
    const loaded = scan.captures.find((c) => c.folderFilename === "Bench A/Renamed Wave.zbs");
    expect(loaded?.title).toBe("Renamed Wave");
    expect(loaded?.project).toBe("Bench A");
    expect(cap2.id).toBeTruthy();
  });

  it("skips dotfiles and unrelated extensions and reuses cached items", async () => {
    const { handle, files, subdirs } = createMockDirectory();
    const waveform = makeWaveformCapture();
    const wRes = await writeCaptureToFolder(handle, waveform, DEFAULT_MANUAL_SCALE);
    expect(wRes.filename).toBeDefined();

    subdirs.set(".hiddenDir", { files: new Map([["x.zbs", new Uint8Array([1])]]), subdirs: new Map() });
    files.set(".hidden.zbs", new Uint8Array([1, 2, 3]));
    files.set("firmware.fls", new Uint8Array([1, 2, 3]));
    files.set("image.png", new Uint8Array([1, 2, 3]));
    files.set("archive.zip", new Uint8Array([1, 2, 3]));
    files.set("broken.zbs", new Uint8Array([0x50, 0x4b, 0x03, 0x04]));

    const cached = { ...waveform, folderFilename: wRes.filename };
    const existingByFilename = new Map([[wRes.filename!, [cached]]]);

    const scan = await scanGalleryFolder(handle, {
      deviceVariant: "dso3d12",
      existingByFilename,
    });
    expect(scan.captures).toEqual([cached]);
    expect(scan.projects).toEqual([]);
    expect(scan.warnings).toHaveLength(1);
    expect(scan.warnings[0]).toContain("broken.zbs");
  });

  it("reconciles local-only, added, and externally removed captures", () => {
    const localOnly = makeWaveformCapture({ id: "local-1", createdAt: "2026-12-26T10:00:00.000Z" });
    const kept = makeWaveformCapture({
      id: "synced-keep",
      folderFilename: "keep.zbs",
      createdAt: "2026-12-26T11:00:00.000Z",
    });
    const removed = makeWaveformCapture({
      id: "synced-gone",
      folderFilename: "gone.zbs",
      createdAt: "2026-12-26T12:00:00.000Z",
    });
    const added = makeWaveformCapture({
      id: "synced-new",
      folderFilename: "new.zbs",
      createdAt: "2026-12-26T13:00:00.000Z",
    });

    const result = reconcileFolderCaptures([localOnly, kept, removed], {
      captures: [kept, added],
      presentFilenames: new Set(["keep.zbs", "new.zbs"]),
    });

    expect(result.removedIds).toEqual(["synced-gone"]);
    expect(result.added).toEqual([added]);
    expect(result.next.map((c) => c.id)).toEqual(["local-1", "synced-keep", "synced-new"]);
  });

  it("deletes files and treats NotFoundError as success", async () => {
    const { handle, files } = createMockDirectory();
    files.set("cap.zbs", new Uint8Array([1, 2, 3]));

    expect(await deleteCaptureFromFolder(handle, "cap.zbs")).toEqual({ ok: true });
    expect(files.has("cap.zbs")).toBe(false);
    expect(await deleteCaptureFromFolder(handle, "cap.zbs")).toEqual({ ok: true });
  });
});
