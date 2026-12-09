import { captureFromZwDump, captureFromZwEnv, type CaptureItem } from "../model/capture.ts";
import type { PlotView } from "../plot/decimate.ts";
import { buildZipArchive, readStoredZip } from "./zip.ts";
import { isZwDump, parseZwDump } from "./zwdump.ts";
import { isZwEnv, parseZwEnv } from "./zwenv.ts";

const MANIFEST_FILE = "history.json";
const MANIFEST_LIMIT = 48 * 1024;
const MAX_FRAME_BYTES = 256 * 1024;
export const MAX_WAVEFORM_HISTORY_FRAMES = 120;
export const MAX_HISTORY_FILE_BYTES = MAX_WAVEFORM_HISTORY_FRAMES * MAX_FRAME_BYTES + 64 * 1024;

export interface HistoryView {
  yt: PlotView;
  xy: PlotView;
  fft: PlotView;
  ch1ShiftPx: number;
  ch2ShiftPx: number;
}

interface WaveformHistory {
  frames: readonly CaptureItem[];
  selectedIndex: number;
  view: HistoryView;
}

export function serializeWaveformHistory({ frames, selectedIndex, view }: WaveformHistory): Uint8Array<ArrayBuffer> {
  // Keep the native payload so the frame's raw samples, calibration and visible range round-trip.
  const entries = frames.map((frame, index) => {
    const extension = frame.kind === "live-envelope" ? "zwenv" : "zwdump";
    const name = `frame-${String(index + 1).padStart(3, "0")}.${extension}`;
    return { name, data: frame.rawBytes };
  });
  const manifest = {
    format: "zeebench-waveform-history",
    version: 1,
    frames: entries.map(({ name }, index) => ({ file: name, createdAt: frames[index]!.createdAt })),
    selectedIndex,
    view,
  };
  return buildZipArchive([
    { name: MANIFEST_FILE, data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) },
    ...entries,
  ]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isAxis(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.lo) && isFiniteNumber(value.hi) &&
    value.lo >= -1 && value.hi <= 2 && value.hi - value.lo >= 1e-7;
}

function isPlotView(value: unknown): value is PlotView {
  return isRecord(value) && isAxis(value.x) && isAxis(value.y);
}

function isHistoryView(value: unknown): value is HistoryView {
  return isRecord(value) && isPlotView(value.yt) && isPlotView(value.xy) && isPlotView(value.fft) &&
    isFiniteNumber(value.ch1ShiftPx) && Math.abs(value.ch1ShiftPx) <= 1000 &&
    isFiniteNumber(value.ch2ShiftPx) && Math.abs(value.ch2ShiftPx) <= 1000;
}

function parseFrame(entry: unknown, files: Map<string, Uint8Array>): CaptureItem {
  if (!isRecord(entry) || typeof entry.file !== "string") throw new Error("Invalid frame entry");
  const { createdAt, file } = entry;
  const bytes = files.get(file);
  if (typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))) {
    throw new Error("Invalid capture timestamp");
  }
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_FRAME_BYTES) {
    throw new Error("Invalid frame payload");
  }
  files.delete(file);

  if (isZwEnv(bytes)) {
    const env = parseZwEnv(bytes);
    if (!env.busy) return { ...captureFromZwEnv(env, bytes), createdAt };
  } else if (isZwDump(bytes)) {
    // At least four encoded bits per sample. Check before the dump parser allocates channels.
    const payloadLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(48, true);
    if (payloadLen === 0 || payloadLen > bytes.length * 2) throw new Error("Invalid sample count");
    const dump = parseZwDump(bytes);
    if (!dump.busy) return { ...captureFromZwDump(dump, bytes), createdAt };
  }
  throw new Error("Expected a captured ZWENV or ZWDUMP waveform");
}

export function deserializeWaveformHistory(data: Uint8Array): WaveformHistory {
  if (data.length > MAX_HISTORY_FILE_BYTES) throw new Error("Waveform history file is too large");
  const files = readStoredZip(data, MAX_WAVEFORM_HISTORY_FRAMES + 1);
  const manifest = files.get(MANIFEST_FILE);
  if (!manifest || manifest.length > MANIFEST_LIMIT) throw new Error("Missing or invalid history.json");
  files.delete(MANIFEST_FILE);

  const history: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifest));
  if (!isRecord(history) || history.format !== "zeebench-waveform-history" || history.version !== 1) {
    throw new Error("Unsupported waveform history format or version");
  }
  const { frames, selectedIndex, view } = history;
  if (!Array.isArray(frames) || frames.length === 0 || frames.length !== files.size) {
    throw new Error("Invalid waveform history frame count");
  }
  if (typeof selectedIndex !== "number" || !Number.isInteger(selectedIndex) ||
    selectedIndex < 0 || selectedIndex >= frames.length || !isHistoryView(view)) {
    throw new Error("Invalid waveform history view");
  }

  return {
    frames: frames.map((entry: unknown, index: number) => {
      try {
        return parseFrame(entry, files);
      } catch (error) {
        throw new Error(`History frame ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }),
    selectedIndex,
    view,
  };
}
