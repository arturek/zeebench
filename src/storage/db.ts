/**
 * IndexedDB persistence for captures and localStorage persistence for user settings.
 */

import {
  DEFAULT_ERES_CONFIG,
  normalizeEresConfig,
  type EresConfig,
} from "../dsp/eres.ts";
import {
  DEFAULT_FFT_CONFIG,
  normalizeFftConfig,
  type FftConfig,
} from "../dsp/fft.ts";
import {
  DEFAULT_MATH_CHANNELS,
  MAX_MATH_CHANNELS,
  normalizeMathChannel,
  type LegacyMathConfig,
  type MathChannelConfig,
} from "../dsp/math.ts";
import {
  DEFAULT_PROTOCOL_CONFIG,
  normalizeProtocolConfig,
  type ProtocolDecodeConfig,
} from "../dsp/protocol-decode.ts";
import {
  DEFAULT_DMM_SHUNT_CONFIG,
  normalizeDmmShuntConfig,
  type DmmShuntConfig,
} from "../model/dmm-math.ts";
import {
  DEFAULT_MANUAL_SCALE,
  normalizeTimeZeroMode,
  type CaptureItem,
  type ManualScale,
  type TimeZeroMode,
} from "../model/capture.ts";
import { DEFAULT_PINNED_METRICS, type MetricKey } from "../model/metrics.ts";
import {
  DEFAULT_SHORTCUTS_CONFIG,
  normalizeShortcutsConfig,
  type KeyboardShortcutsConfig,
} from "../model/shortcuts.ts";
import { normalizeWaveformViewMode } from "../model/waveform-view.ts";
import type { DeviceVariant } from "../parsers/screenshot.ts";
import { featureIds, releases, withPreviewFeatures, type ReleaseDevice } from "../releases/catalogue.ts";
import {
  normalizePersistenceMode,
  type PersistenceMode,
} from "../plot/persistence.ts";
import {
  DEFAULT_DENSITY_X_RESOLUTION,
  normalizeDensityCenter,
  normalizeDensityXResolution,
  type DensityCenter,
  type DensityXResolution,
} from "../plot/sample-density.ts";
import {
  normalizeCanvasFontScale,
  type EnvelopeStyle,
  type ViewMode,
} from "../plot/scope-canvas.ts";
import {
  normalizeDeviceFamily,
  normalizeTransportMode,
  type DeviceFamily,
  type TransportMode,
} from "../transport/platform.ts";

import { sanitizeProjectName, type GalleryDirectoryHandle } from "./gallery-folder.ts";

const DB_NAME = "zeebench-v1";
const DB_VERSION = 2;
const STORE_CAPTURES = "captures";
const STORE_META = "meta";
const GALLERY_FOLDER_HANDLE_KEY = "galleryFolderHandle";
const SETTINGS_KEY = "zeebench:settings:v1";
const catalogueFeatureIds = featureIds(releases);

export type ThemeMode = "dark" | "light" | "auto";
export type LiveWaveformMode = "fast" | "full";

export type SaveFormat = "zbs" | "sr" | "zwcap";

export function normalizeSaveFormat(value: unknown): SaveFormat {
  return value === "sr" || value === "zwcap" ? value : "zbs";
}

export interface AppSettings {
  defaultSaveFormat: SaveFormat;
  projects: string[];
  activeProject: string | null;
  deviceFamily: DeviceFamily;
  whatsNewDevices: ReleaseDevice[];
  transportMode: TransportMode | null;
  hasConnectedOnce: boolean;
  windowsMhsNoticeDismissed: boolean;
  initialBaud: number;
  targetBaud: number;
  autoBaudOnConnect: boolean;
  ackWindow: number;
  liveWaveformMode: LiveWaveformMode;
  themeMode: ThemeMode;
  ch1Color: string | null;
  ch2Color: string | null;
  mathChannels: MathChannelConfig[];
  eres: EresConfig;
  protocol: ProtocolDecodeConfig;
  fft: FftConfig;
  deviceVariant: DeviceVariant;
  previewFeaturesEnabled: boolean;
  viewMode: ViewMode;
  ytDensity: boolean;
  densityAreas: boolean;
  densityCenter: DensityCenter;
  densityXResolution: DensityXResolution;
  envelopeStyle: EnvelopeStyle;
  persistenceMode: PersistenceMode;
  canvasFontScale: number;
  showScales: boolean;
  showHoverProbe: boolean;
  showBigReadouts: boolean;
  inspectorOpen?: boolean;
  remoteControlOpen: boolean;
  pinnedMetrics: MetricKey[];
  beepOnCapture: boolean;
  useVisibleSlice: boolean;
  timeZeroMode: TimeZeroMode;
  manualScale: ManualScale;
  dmmShunt: DmmShuntConfig;
  shortcuts: KeyboardShortcutsConfig;
  tourSeen: boolean;
  seenFeatureIds: string[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  defaultSaveFormat: "zbs",
  projects: [],
  activeProject: null,
  deviceFamily: "auto",
  whatsNewDevices: [],
  transportMode: null,
  hasConnectedOnce: false,
  windowsMhsNoticeDismissed: false,
  initialBaud: 115200,
  targetBaud: 1500000,
  autoBaudOnConnect: true,
  ackWindow: 4,
  liveWaveformMode: "fast",
  themeMode: "dark",
  ch1Color: null,
  ch2Color: null,
  mathChannels: DEFAULT_MATH_CHANNELS.map((c) => ({ ...c })),
  eres: { ...DEFAULT_ERES_CONFIG },
  protocol: { ...DEFAULT_PROTOCOL_CONFIG },
  fft: { ...DEFAULT_FFT_CONFIG },
  deviceVariant: "dso3d12",
  previewFeaturesEnabled: false,
  viewMode: "line",
  ytDensity: false,
  densityAreas: true,
  densityCenter: "median",
  densityXResolution: DEFAULT_DENSITY_X_RESOLUTION,
  envelopeStyle: "band",
  persistenceMode: "off",
  canvasFontScale: 1,
  showScales: true,
  showHoverProbe: true,
  showBigReadouts: true,
  inspectorOpen: true,
  remoteControlOpen: true,
  pinnedMetrics: [...DEFAULT_PINNED_METRICS],
  beepOnCapture: true,
  useVisibleSlice: true,
  timeZeroMode: "trigger",
  manualScale: DEFAULT_MANUAL_SCALE,
  dmmShunt: { ...DEFAULT_DMM_SHUNT_CONFIG },
  shortcuts: { ...DEFAULT_SHORTCUTS_CONFIG, bindings: {} },
  tourSeen: false,
  // Start fresh profiles without a backlog for features that are already available.
  seenFeatureIds: featureIds(withPreviewFeatures(releases)),
};

function normalizeProjects(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const clean = sanitizeProjectName(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function normalizeActiveProject(value: unknown, projects: string[]): string | null {
  if (typeof value !== "string") return null;
  const clean = sanitizeProjectName(value);
  if (!clean) return null;
  if (!projects.includes(clean)) projects.push(clean);
  return clean;
}

function normalizeAckWindow(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 4;
  return Math.max(1, Math.min(4, Math.round(value)));
}

function normalizeWhatsNewDevices(
  value: unknown,
  hasConnectedOnce: boolean,
  deviceFamily: DeviceFamily,
): ReleaseDevice[] {
  if (Array.isArray(value)) {
    const out: ReleaseDevice[] = [];
    for (const item of value) {
      if ((item === "zeeweii" || item === "openosc") && !out.includes(item)) {
        out.push(item);
      }
    }
    return out;
  }
  if (value === undefined && hasConnectedOnce) {
    return [deviceFamily === "openosc" ? "openosc" : "zeeweii"];
  }
  return [];
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings> & {
      math?: LegacyMathConfig;
      mathColor?: string | null;
    };
    let mathChannels: MathChannelConfig[];
    if (Array.isArray(parsed.mathChannels) && parsed.mathChannels.length > 0) {
      mathChannels = parsed.mathChannels
        .slice(0, MAX_MATH_CHANNELS)
        .map((c, idx) => normalizeMathChannel(c ?? {}, idx));
    } else if (parsed.math || parsed.mathColor) {
      mathChannels = [
        normalizeMathChannel(
          { ...(parsed.math ?? {}), color: parsed.mathColor ?? null },
          0,
        ),
      ];
    } else {
      mathChannels = DEFAULT_MATH_CHANNELS.map((c) => ({ ...c }));
    }
    const seen = new Set(Array.isArray(parsed.seenFeatureIds) ? parsed.seenFeatureIds : []);
    const deviceFamily = normalizeDeviceFamily(parsed.deviceFamily);
    const hasConnectedOnce = Boolean(parsed.hasConnectedOnce);
    const projects = normalizeProjects(parsed.projects);
    const activeProject = normalizeActiveProject(parsed.activeProject, projects);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      projects,
      activeProject,
      // Profiles saved before What's New should see the first announcement.
      seenFeatureIds: catalogueFeatureIds.filter((id) => seen.has(id)),
      deviceFamily,
      whatsNewDevices: normalizeWhatsNewDevices(
        parsed.whatsNewDevices,
        hasConnectedOnce,
        deviceFamily,
      ),
      transportMode: normalizeTransportMode(parsed.transportMode),
      hasConnectedOnce,
      windowsMhsNoticeDismissed: Boolean(parsed.windowsMhsNoticeDismissed),
      ackWindow: normalizeAckWindow(parsed.ackWindow),
      liveWaveformMode: parsed.liveWaveformMode === "full" ? "full" : "fast",
      previewFeaturesEnabled: parsed.previewFeaturesEnabled === true,
      defaultSaveFormat: normalizeSaveFormat(parsed.defaultSaveFormat),
      viewMode: normalizeWaveformViewMode(parsed.viewMode),
      ytDensity: parsed.ytDensity === true,
      densityAreas: typeof parsed.densityAreas === "boolean" ? parsed.densityAreas : DEFAULT_SETTINGS.densityAreas,
      densityCenter: normalizeDensityCenter(parsed.densityCenter),
      densityXResolution: normalizeDensityXResolution(parsed.densityXResolution),
      persistenceMode: normalizePersistenceMode(parsed.persistenceMode),
      canvasFontScale: normalizeCanvasFontScale(parsed.canvasFontScale),
      showHoverProbe:
        typeof parsed.showHoverProbe === "boolean"
          ? parsed.showHoverProbe
          : DEFAULT_SETTINGS.showHoverProbe,
      timeZeroMode: normalizeTimeZeroMode(parsed.timeZeroMode),
      inspectorOpen: typeof parsed.inspectorOpen === "boolean" ? parsed.inspectorOpen : DEFAULT_SETTINGS.inspectorOpen,
      remoteControlOpen: parsed.remoteControlOpen ?? DEFAULT_SETTINGS.remoteControlOpen,
      mathChannels,
      eres: normalizeEresConfig(parsed.eres),
      protocol: normalizeProtocolConfig(parsed.protocol),
      fft: normalizeFftConfig(parsed.fft),
      dmmShunt: normalizeDmmShuntConfig(parsed.dmmShunt),
      shortcuts: normalizeShortcutsConfig(parsed.shortcuts),
      manualScale: {
        ...DEFAULT_MANUAL_SCALE,
        ...(parsed.manualScale ?? {}),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export interface StorageWriteResult {
  ok: boolean;
  error?: string;
}

export type StoragePersistStatus = "persisted" | "denied" | "unsupported";

function formatStorageError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function requestPersistentStorage(): Promise<StoragePersistStatus> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) {
    return "unsupported";
  }
  try {
    if (navigator.storage.persisted && (await navigator.storage.persisted())) {
      return "persisted";
    }
    return (await navigator.storage.persist()) ? "persisted" : "denied";
  } catch {
    return "denied";
  }
}

export function saveSettings(settings: AppSettings): StorageWriteResult {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatStorageError(err) };
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CAPTURES)) {
        db.createObjectStore(STORE_CAPTURES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

export async function loadCapturesFromDb(onError?: (error: string) => void): Promise<CaptureItem[]> {
  try {
    const db = await openDb();
    return await new Promise<CaptureItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_CAPTURES, "readonly");
      const req = tx.objectStore(STORE_CAPTURES).getAll();
      req.onsuccess = () => {
        const items = (req.result as CaptureItem[]).sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        );
        resolve(items);
      };
      req.onerror = () => reject(req.error ?? new Error("Failed reading captures"));
    });
  } catch (err) {
    onError?.(formatStorageError(err));
    return [];
  }
}

export async function saveCaptureToDb(item: CaptureItem): Promise<StorageWriteResult> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CAPTURES, "readwrite");
      tx.objectStore(STORE_CAPTURES).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed saving capture"));
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatStorageError(err) };
  }
}

export async function deleteCaptureFromDb(id: string): Promise<StorageWriteResult> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CAPTURES, "readwrite");
      tx.objectStore(STORE_CAPTURES).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed deleting capture"));
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatStorageError(err) };
  }
}

export async function clearAllCapturesFromDb(): Promise<StorageWriteResult> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CAPTURES, "readwrite");
      tx.objectStore(STORE_CAPTURES).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed clearing captures"));
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatStorageError(err) };
  }
}

export async function loadGalleryFolderHandle(): Promise<GalleryDirectoryHandle | null> {
  try {
    const db = await openDb();
    return await new Promise<GalleryDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readonly");
      const req = tx.objectStore(STORE_META).get(GALLERY_FOLDER_HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as GalleryDirectoryHandle | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Failed reading gallery folder handle"));
    });
  } catch {
    return null;
  }
}

export async function saveGalleryFolderHandle(
  handle: GalleryDirectoryHandle,
): Promise<StorageWriteResult> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put(handle, GALLERY_FOLDER_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed saving gallery folder handle"));
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatStorageError(err) };
  }
}

export async function clearGalleryFolderHandle(): Promise<StorageWriteResult> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).delete(GALLERY_FOLDER_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed clearing gallery folder handle"));
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatStorageError(err) };
  }
}

export function clearSavedSettings(): void {
  try {
    localStorage.removeItem(SETTINGS_KEY);
  } catch {
    // Ignore storage access errors
  }
}
