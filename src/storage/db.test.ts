import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  clearGalleryFolderHandle,
  loadGalleryFolderHandle,
  loadSettings,
  requestPersistentStorage,
  saveCaptureToDb,
  saveGalleryFolderHandle,
  saveSettings,
} from "./db.ts";

describe("workbench settings", () => {
  const key = "zeebench:settings:v1";

  afterEach(() => vi.unstubAllGlobals());

  function fakeLocalStorage(raw: unknown) {
    const entries = new Map([[key, JSON.stringify(raw)]]);
    vi.stubGlobal("localStorage", {
      getItem: (entry: string) => entries.get(entry) ?? null,
      setItem: (entry: string, value: string) => entries.set(entry, value),
    });
    return entries;
  }

  it("defaults old or malformed profiles to zbs and remembers the chosen format", () => {
    fakeLocalStorage({});
    expect(loadSettings().defaultSaveFormat).toBe("zbs");
    fakeLocalStorage({ defaultSaveFormat: "zip" });
    expect(loadSettings().defaultSaveFormat).toBe("zbs");
    for (const defaultSaveFormat of ["sr", "zwcap", "zbs"] as const) {
      saveSettings({ ...DEFAULT_SETTINGS, defaultSaveFormat });
      expect(loadSettings().defaultSaveFormat).toBe(defaultSaveFormat);
    }
  });

  it("defaults the desktop inspector to open and remembers an explicit collapse", () => {
    fakeLocalStorage({});
    expect(loadSettings().inspectorOpen).toBe(true);
    fakeLocalStorage({ inspectorOpen: "false" });
    expect(loadSettings().inspectorOpen).toBe(true);
    saveSettings({ ...DEFAULT_SETTINGS, inspectorOpen: false });
    expect(loadSettings().inspectorOpen).toBe(false);
  });

  it("uses defaults for old profiles and preserves their shared waveform view", () => {
    fakeLocalStorage({ viewMode: "phosphor" });
    expect(loadSettings()).toMatchObject({
      previewFeaturesEnabled: false,
      viewMode: "phosphor",
      ytDensity: false,
      densityAreas: true,
      densityCenter: "median",
      densityXResolution: 64,
    });
  });

  it.each([[null], ["true"], [1], [{}], [[]]])("repairs invalid Density settings (%j)", (malformed) => {
    fakeLocalStorage({
      previewFeaturesEnabled: malformed,
      ytDensity: malformed,
      densityAreas: malformed,
      densityCenter: malformed,
      densityXResolution: malformed,
    });
    expect(loadSettings()).toMatchObject({
      previewFeaturesEnabled: false,
      ytDensity: false,
      densityAreas: true,
      densityCenter: "median",
      densityXResolution: 64,
    });
  });

  it("requires an explicit opt-in even if a legacy profile last used Density", () => {
    fakeLocalStorage({ viewMode: "density", ytDensity: true });
    expect(loadSettings()).toMatchObject({
      previewFeaturesEnabled: false,
      viewMode: "line",
      ytDensity: true,
    });
  });

  it("starts with Areas in Density and remembers an explicit switch back to dots", () => {
    const entries = fakeLocalStorage({});
    expect(DEFAULT_SETTINGS.densityAreas).toBe(true);
    saveSettings({ ...DEFAULT_SETTINGS, previewFeaturesEnabled: true, ytDensity: true, densityAreas: false, densityCenter: "average" });
    expect([...entries.keys()]).toEqual([key]);
    expect(loadSettings()).toMatchObject({
      previewFeaturesEnabled: true,
      ytDensity: true,
      densityAreas: false,
      densityCenter: "average",
    });
  });

  it.each(["auto", 256, 128, 64, 32, 16, 8] as const)("persists Density X resolution %s", (densityXResolution) => {
    fakeLocalStorage({});
    saveSettings({ ...DEFAULT_SETTINGS, densityXResolution });
    expect(loadSettings().densityXResolution).toBe(densityXResolution);
  });

  it("repairs a saved numeric string without changing the other Density preferences", () => {
    fakeLocalStorage({ densityXResolution: "32", ytDensity: true, densityAreas: false, densityCenter: "mode" });
    expect(loadSettings()).toMatchObject({
      ytDensity: true,
      densityAreas: false,
      densityCenter: "mode",
      densityXResolution: 64,
    });
  });

  it("defaults showHoverProbe to true, repairs malformed values, and persists toggle", () => {
    fakeLocalStorage({});
    expect(DEFAULT_SETTINGS.showHoverProbe).toBe(true);
    expect(loadSettings().showHoverProbe).toBe(true);
    fakeLocalStorage({ showHoverProbe: "false" });
    expect(loadSettings().showHoverProbe).toBe(true);
    saveSettings({ ...DEFAULT_SETTINGS, showHoverProbe: false });
    expect(loadSettings().showHoverProbe).toBe(false);
  });

  it("returns StorageWriteResult errors when localStorage or IndexedDB writes fail", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    });
    expect(saveSettings(DEFAULT_SETTINGS)).toEqual({
      ok: false,
      error: "QuotaExceededError",
    });

    vi.stubGlobal("indexedDB", undefined);
    const dbRes = await saveCaptureToDb({
      id: "x",
      kind: "fpga-dump",
      title: "x",
      createdAt: "2026-01-01T00:00:00.000Z",
      deviceModel: "DSO3D12",
      rawBytes: new Uint8Array(0),
      ch1: null,
      ch2: null,
      visibleRange: null,
      scopeState: null,
      lcd: null,
    });
    expect(dbRes).toEqual({ ok: false, error: "IndexedDB unavailable" });
  });

  it("reports persistent storage status (unsupported, persisted, denied)", async () => {
    vi.stubGlobal("navigator", {});
    expect(await requestPersistentStorage()).toBe("unsupported");

    vi.stubGlobal("navigator", {
      storage: { persisted: async () => true, persist: async () => false },
    });
    expect(await requestPersistentStorage()).toBe("persisted");

    vi.stubGlobal("navigator", {
      storage: { persisted: async () => false, persist: async () => false },
    });
    expect(await requestPersistentStorage()).toBe("denied");
  });

  it("handles gallery folder handle helpers gracefully when IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    expect(await loadGalleryFolderHandle()).toBeNull();
    const dummyHandle = {
      kind: "directory" as const,
      name: "Test",
      async *values() {},
      getFileHandle: async () => {
        throw new Error("unused");
      },
      getDirectoryHandle: async () => {
        throw new Error("unused");
      },
      removeEntry: async () => {},
    };
    expect(await saveGalleryFolderHandle(dummyHandle)).toEqual({
      ok: false,
      error: "IndexedDB unavailable",
    });
    expect(await clearGalleryFolderHandle()).toEqual({
      ok: false,
      error: "IndexedDB unavailable",
    });
  });

  it("normalizes and persists projects and activeProject settings", () => {
    fakeLocalStorage({
      projects: ["Power: Supply", "Power Supply", "..", "", 123],
      activeProject: "Lab/Bench",
    });
    const loaded = loadSettings();
    expect(loaded.projects).toEqual(["Power Supply", "Lab Bench"]);
    expect(loaded.activeProject).toBe("Lab Bench");

    saveSettings({ ...loaded, activeProject: "Power Supply" });
    expect(loadSettings().activeProject).toBe("Power Supply");
  });
});
