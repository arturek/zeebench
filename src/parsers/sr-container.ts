import {
  DEFAULT_MANUAL_SCALE, getSampleCount, makeId, resolveCaptureScale, sampleCodeToVolts,
  type CaptureItem, type ManualScale, type WaveformChannel,
} from "../model/capture.ts";
import type { ScopeState } from "./screenshot.ts";
import { HORIZONTAL_DIVS } from "./units.ts";
import { buildZipArchive, isZipArchive, listZipEntryNames, readZipArchive, type ZipEntryInput } from "./zip.ts";

type Range = { start: number; end: number };
interface ChannelInfo {
  id: string;
  srAnalogIndex?: number;
  label: string;
  role?: "reference" | "signal";
  color?: string | null;
  visible?: boolean;
  vPerDiv: number;
  vOffsetV: number;
  probe?: string | null;
  coupling?: string | null;
  validRange?: Range;
  source?: unknown;
  encoding?: WaveformChannel["kind"];
  calibration?: WaveformChannel["calibration"];
}

export interface ZeebenchContainerManifest {
  schemaVersion: 1;
  kind: "capture" | "composite" | "segmented";
  srCompatible: boolean;
  title: string;
  createdAt: string;
  deviceModel: string;
  deviceFirmware?: string;
  timing?: CaptureItem["timing"];
  visibleRange: Range | null;
  triggerSample?: number | null;
  rollMode?: boolean;
  scopeState: ScopeState | null;
  channels: ChannelInfo[];
  layout?: "stacked" | "overlaid";
  segments?: Array<{ id: string; dir: string; triggerTimeS: number; startS: number; stepS: number; sampleCount: number }>;
  referenceOverlays?: unknown[];
  captureKind?: CaptureItem["kind"];
  timePerDivMs?: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const manifestName = "zeebench.json";
export const MAX_CONTAINER_FILE_BYTES = 128 * 1024 * 1024;
const sizeError = "Capture exceeds the 128 MiB archive limit";

export async function readContainerFile(file: Pick<File, "size" | "arrayBuffer">): Promise<Uint8Array> {
  if (file.size > MAX_CONTAINER_FILE_BYTES) throw new Error(sizeError);
  return new Uint8Array(await file.arrayBuffer());
}

export function isSrOrZbsArchive(data: Uint8Array): boolean {
  if (!isZipArchive(data)) return false;
  try {
    const names = listZipEntryNames(data);
    return names.includes(manifestName) || (names.includes("version") && names.includes("metadata"));
  } catch {
    return false;
  }
}

export function parseSampleRate(text: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*([kmg]?)hz$/i.exec(text.trim());
  if (!match) throw new Error("Missing or invalid sigrok sample rate");
  const factors: Record<string, number> = { "": 1, k: 1e3, m: 1e6, g: 1e9 };
  const hz = Number(match[1]) * factors[match[2]!.toLowerCase()]!;
  if (!Number.isFinite(hz) || hz <= 0) throw new Error("Invalid sigrok sample rate");
  return hz;
}

export function serializeCaptureContainer(
  capture: CaptureItem,
  opts: {
    format: "zbs" | "sr";
    includeZeebenchMeta?: boolean;
    manualScale?: ManualScale;
    onWarning?: (message: string) => void;
  } = { format: "zbs" },
): Uint8Array<ArrayBuffer> {
  const count = getSampleCount(capture);
  if (capture.kind === "lcd-screenshot" || !count) throw new Error("No waveform samples to save. Export LCD images as PNG.");
  const scale = resolveCaptureScale(capture, opts.manualScale ?? DEFAULT_MANUAL_SCALE);
  const visible = capture.visibleRange;
  const points = visible ? visible.end - visible.start : count;
  // A full FPGA buffer can span more than the displayed timebase. For
  // envelopes the analog entries represent columns, not individual ADC reads.
  const adcRate = capture.scopeState?.sampleRateHz ?? 0;
  const raw = capture.ch1?.kind !== "envelope" && capture.ch2?.kind !== "envelope";
  const rate = capture.timing ? 1 / capture.timing.stepS
    : raw && adcRate > 0 ? adcRate : points * 1000 / (scale.tPerDivMs * HORIZONTAL_DIVS);
  if (!Number.isSafeInteger(Math.round(rate)) || rate <= 0) throw new Error("Invalid capture sample rate");
  const srRate = Math.max(1, Math.round(rate));
  const include = opts.format === "zbs" || opts.includeZeebenchMeta !== false;
  const channels: ChannelInfo[] = [];
  const entries: ZipEntryInput[] = [];
  for (const id of ["ch1", "ch2"] as const) {
    const channel = capture[id];
    if (!channel) continue;
    const index = channels.length + 1;
    const vPerDiv = id === "ch1" ? scale.vPerDivCh1 : scale.vPerDivCh2;
    const vOffsetV = id === "ch1" ? scale.vOffCh1 : scale.vOffCh2;
    const label = channel.label || id.toUpperCase();
    channels.push({
      id, srAnalogIndex: index, label, vPerDiv, vOffsetV,
      probe: id === "ch1" ? scale.probeCh1 : scale.probeCh2,
      coupling: id === "ch1" ? scale.couplingCh1 : scale.couplingCh2,
      encoding: channel.kind, calibration: channel.calibration,
    });
    const data = new Uint8Array(count * 4);
    const view = new DataView(data.buffer);
    for (let i = 0; i < count; i++) {
      const code = channel.kind === "raw" ? channel.samples[i]! : (channel.min[i]! + channel.max[i]!) / 2;
      const volts = Math.fround(sampleCodeToVolts(channel, code, vPerDiv, vOffsetV));
      if (!Number.isFinite(volts)) throw new Error("Invalid or mismatched waveform samples");
      view.setFloat32(i * 4, volts, true);
    }
    entries.push({ name: `analog-1-${index}-1`, data });
    // Voltage floats alone lose ADC codes and the two edges of an envelope.
    if (include) {
      if (channel.kind === "raw") {
        const rawBytes =
          channel.samples instanceof Uint8Array
            ? channel.samples
            : Uint8Array.from(channel.samples, (v) => Math.max(0, Math.min(255, Math.round(v))));
        entries.push({ name: `native/${id}.raw`, data: rawBytes });
      } else {
        entries.push({ name: `native/${id}.min`, data: channel.min }, { name: `native/${id}.max`, data: channel.max });
      }
    }
  }
  const metadata = [
    "[global]", "sigrok version=0.6.0", "", "[device 1]", "driver=zeebench",
    `total analog=${channels.length}`, `samplerate=${srRate} Hz`,
    ...channels.map(({ label }, i) => `analog${i + 1}=${label.replace(/[\r\n\0]/g, " ")}`), "",
  ].join("\n");
  entries.unshift({ name: "version", data: encoder.encode("2") }, { name: "metadata", data: encoder.encode(metadata) });
  if (include) {
    const manifest: ZeebenchContainerManifest = {
      schemaVersion: 1, kind: "capture", srCompatible: true, captureKind: capture.kind,
      title: capture.title, createdAt: capture.createdAt, deviceModel: capture.deviceModel,
      deviceFirmware: capture.deviceFirmware, timing: capture.timing, timePerDivMs: scale.tPerDivMs,
      visibleRange: visible,
      ...(capture.triggerSample != null ? { triggerSample: capture.triggerSample } : {}),
      ...(capture.rollMode ? { rollMode: true } : {}),
      scopeState: capture.scopeState, channels,
    };
    if (capture.kind !== "sigrok" && capture.rawBytes.length) entries.push({ name: "native/source", data: capture.rawBytes });
    entries.push({ name: manifestName, data: encoder.encode(JSON.stringify(manifest)) });
  }
  if (entries.reduce((sum, entry) => sum + entry.data.length, 0) > MAX_CONTAINER_FILE_BYTES) throw new Error(sizeError);
  const archive = buildZipArchive(entries);
  if (archive.length > MAX_CONTAINER_FILE_BYTES) throw new Error(sizeError);
  if (Math.abs(srRate - rate) > rate * Number.EPSILON * 2) {
    opts.onWarning?.(`Sigrok metadata rounds ${Number(rate.toPrecision(12))} Hz to ${srRate} Hz.` +
      (include ? " Zeebench retains exact timing." : ""));
  }
  return archive;
}

function parseMetadata(text: string) {
  const fields = new Map<string, string>();
  let device = false;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) device = trimmed.toLowerCase() === "[device 1]";
    const eq = trimmed.indexOf("=");
    if (device && eq > 0) fields.set(trimmed.slice(0, eq).trim().toLowerCase(), trimmed.slice(eq + 1).trim());
  }
  // Enabled analog inputs retain their device indices, including gaps and logic probes.
  const indices: number[] = [];
  for (const key of fields.keys()) {
    const match = /^analog(\d+)$/.exec(key);
    if (match) indices.push(Number(match[1]));
  }
  indices.sort((a, b) => a - b);
  const total = indices.length || Number(fields.get("total analog") ?? 0);
  if (!Number.isSafeInteger(total) || total < 1) throw new Error("No analog channels. Logic-only sigrok files are not supported.");
  const probes = Number(fields.get("total probes") ?? 0);
  if (!Number.isSafeInteger(probes) || probes < 0) throw new Error("Invalid logic probe count");
  const channels: ChannelInfo[] = [];
  for (let i = 1; i <= Math.min(total, 2); i++) {
    const index = indices[i - 1] ?? probes + i;
    channels.push({ id: `ch${i}`, srAnalogIndex: index, label: fields.get(`analog${index}`) || `CH${i}`, vPerDiv: 1, vOffsetV: 0 });
  }
  return { channels, total, stepS: 1 / parseSampleRate(fields.get("samplerate") ?? "") };
}

function checkScope(scope: ScopeState | null) {
  if (scope === null) return;
  const invalid = () => { throw new Error("Invalid scope state"); };
  if (!scope || typeof scope !== "object" || typeof scope.cursorsXEnable !== "boolean" ||
    typeof scope.cursorsYEnable !== "boolean") invalid();
  for (const key of ["timebaseLabel", "triggerSource", "triggerMode", "triggerEdge"] as const) {
    if (typeof scope[key] !== "string") invalid();
  }
  for (const key of ["timebaseNsPerDiv", "sampleRateHz", "bufferDepth", "triggerLevelV", "triggerDelayS",
    "cursorX1Frac", "cursorX2Frac", "cursorY1Frac", "cursorY2Frac", "activeChannel"] as const) {
    if (!Number.isFinite(scope[key])) invalid();
  }
  for (const ch of [scope.ch1, scope.ch2]) {
    if (ch === null) continue;
    if (!ch || typeof ch.probe !== "string" || typeof ch.coupling !== "string" ||
      !Number.isFinite(ch.vdivV) || !Number.isFinite(ch.vOffsetV)) invalid();
    const m = ch.measurements;
    if (m != null) {
      if (typeof m !== "object" || Array.isArray(m)) invalid();
      for (const key of Object.keys(m) as (keyof typeof m)[]) {
        // Unavailable instrument measurements serialize as JSON null.
        if (m[key] === null) m[key] = NaN;
        else if (!Number.isFinite(m[key])) invalid();
      }
    }
  }
}

function parseManifest(bytes: Uint8Array): ZeebenchContainerManifest {
  if (bytes.length > 1024 * 1024) throw new Error("Capture manifest too large");
  const manifest: ZeebenchContainerManifest = JSON.parse(decoder.decode(bytes));
  if (manifest?.schemaVersion !== 1) throw new Error("Unsupported zeebench schemaVersion");
  if (manifest.kind !== "capture" || manifest.srCompatible !== true) throw new Error("Unsupported zeebench capture type");
  const { channels, timing, captureKind, timePerDivMs } = manifest;
  if (typeof manifest.title !== "string" || typeof manifest.deviceModel !== "string" ||
    typeof manifest.createdAt !== "string" || !Number.isFinite(Date.parse(manifest.createdAt)) ||
    (manifest.deviceFirmware !== undefined && typeof manifest.deviceFirmware !== "string") ||
    (timing !== undefined && (!timing || !Number.isFinite(timing.startS) || !Number.isFinite(timing.stepS) || timing.stepS <= 0)) ||
    (timePerDivMs !== undefined && (!Number.isFinite(timePerDivMs) || timePerDivMs <= 0)) ||
    (manifest.triggerSample !== undefined && manifest.triggerSample !== null && (!Number.isInteger(manifest.triggerSample) || manifest.triggerSample < 0)) ||
    (manifest.rollMode !== undefined && typeof manifest.rollMode !== "boolean") ||
    (captureKind !== undefined && !["sigrok", "fpga-dump", "gallery-screenshot", "live-envelope", "ascii-dump"].includes(captureKind)) ||
    !Array.isArray(channels) || channels.length < 1 || channels.length > 2) throw new Error("Invalid zeebench metadata");
  checkScope(manifest.scopeState);
  const ids = new Set<string>();
  const indices = new Set<number>();
  for (const ch of channels) {
    if (!ch || (ch.id !== "ch1" && ch.id !== "ch2") || ids.has(ch.id) || typeof ch.label !== "string" ||
      !Number.isFinite(ch.vPerDiv) || ch.vPerDiv <= 0 || !Number.isFinite(ch.vOffsetV) ||
      (ch.calibration !== undefined && (!ch.calibration || !Number.isFinite(ch.calibration.zeroCode) ||
        !Number.isFinite(ch.calibration.voltsPerCode) || ch.calibration.voltsPerCode <= 0))) throw new Error("Invalid channel metadata");
    const index = ch.srAnalogIndex ?? ids.size + 1;
    if (indices.has(index)) throw new Error("Duplicate analog index");
    indices.add(index);
    ids.add(ch.id);
  }
  return manifest;
}

function readChannel(files: Map<string, Uint8Array>, info: ChannelInfo, index: number): WaveformChannel {
  const chunks: { number: number; view: DataView }[] = [];
  let count = 0;
  for (const [name, data] of files) {
    const match = /^analog-1-(\d+)-(\d+)$/.exec(name);
    if (!match || Number(match[1]) !== index) continue;
    if (!data.length || data.length % 4) throw new Error("Invalid analog chunk size");
    chunks.push({ number: Number(match[2]), view: new DataView(data.buffer, data.byteOffset, data.byteLength) });
    count += data.length / 4;
  }
  if (!count) throw new Error(`Missing analog channel ${index}`);
  chunks.sort((a, b) => a.number - b.number);
  const { label, encoding, calibration } = info;
  if (encoding !== undefined) {
    const native = (suffix: string) => {
      const data = files.get(`native/${info.id}.${suffix}`);
      if (data?.length !== count) throw new Error("Missing or invalid native samples");
      return data.slice();
    };
    if (encoding === "raw") return { label, calibration, kind: encoding, samples: native("raw") };
    if (encoding === "envelope") return { label, calibration, kind: encoding, min: native("min"), max: native("max") };
    throw new Error("Unsupported channel encoding");
  }
  let min = Infinity;
  let max = -Infinity;
  for (const { view } of chunks) {
    for (let i = 0; i < view.byteLength; i += 4) {
      const v = view.getFloat32(i, true);
      if (!Number.isFinite(v)) throw new Error("Non-finite analog samples are not supported");
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
  }
  const voltsPerCode = max > min ? (max - min) / 255 : (Math.abs(min) || 1) / 128;
  const zeroCode = max > min ? -min / voltsPerCode : 128 - min / voltsPerCode;
  const samples = new Uint8Array(count);
  let pos = 0;
  for (const { view } of chunks) {
    for (let i = 0; i < view.byteLength; i += 4) {
      samples[pos++] = Math.round(view.getFloat32(i, true) / voltsPerCode + zeroCode);
    }
  }
  return { label, kind: "raw", samples, calibration: { voltsPerCode, zeroCode } };
}

export async function parseCaptureContainer(
  data: Uint8Array,
  filename = "sigrok.sr",
  onWarning?: (message: string) => void,
): Promise<CaptureItem[]> {
  if (data.length > MAX_CONTAINER_FILE_BYTES) throw new Error(sizeError);
  const files = await readZipArchive(data);
  const bytes = files.get(manifestName);
  const manifest = bytes && parseManifest(bytes);
  if (decoder.decode(files.get("version")).trim() !== "2") throw new Error("Expected sigrok session version 2");
  const ini = files.get("metadata");
  if (!ini || ini.length > 1024 * 1024) throw new Error("Missing or oversized sigrok metadata");
  const metadata = parseMetadata(decoder.decode(ini));
  const channels = manifest?.channels ?? metadata.channels;
  const native = manifest?.captureKind && channels.every(ch => ch.encoding) ? manifest : undefined;
  const item: CaptureItem = {
    id: makeId(), kind: manifest?.captureKind ?? "sigrok", title: manifest?.title ?? filename,
    createdAt: manifest?.createdAt ?? new Date().toISOString(), deviceModel: manifest?.deviceModel ?? "sigrok",
    deviceFirmware: manifest?.deviceFirmware,
    timing: native ? native.timing : manifest?.timing ?? { startS: 0, stepS: metadata.stepS },
    rawBytes: (manifest && files.get("native/source")?.slice()) ?? new Uint8Array(),
    ch1: null, ch2: null, scopeState: manifest?.scopeState ?? null, visibleRange: manifest?.visibleRange ?? null,
    triggerSample: manifest?.triggerSample ?? null,
    rollMode: manifest?.rollMode,
    lcd: null,
  };
  for (const [i, info] of channels.entries()) {
    const index = info.srAnalogIndex ?? i + 1;
    if (!Number.isSafeInteger(index) || index < 1) throw new Error("Invalid analog index");
    const channel = readChannel(files, info, index);
    if (info.id === "ch1") item.ch1 = channel;
    else item.ch2 = channel;
  }
  if (native?.timePerDivMs && !native.scopeState && !native.timing) {
    const first = channels.find(ch => ch.id === "ch1");
    const second = channels.find(ch => ch.id === "ch2");
    item.savedScale = {
      vPerDivCh1: first?.vPerDiv ?? 1, vOffCh1: first?.vOffsetV ?? 0,
      vPerDivCh2: second?.vPerDiv ?? 1, vOffCh2: second?.vOffsetV ?? 0, tPerDivMs: native.timePerDivMs,
    };
  }
  const range = item.visibleRange;
  if (range !== null && (!Number.isInteger(range.start) || !Number.isInteger(range.end) ||
    range.start < 0 || range.end <= range.start || range.end > getSampleCount(item))) throw new Error("Invalid visible range");
  if (!manifest && metadata.total > channels.length) {
    onWarning?.(`Imported first ${channels.length} of ${metadata.total} analog channels from ${filename}.`);
  }
  return [item];
}
