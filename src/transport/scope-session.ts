import type { CaptureItem } from "../model/capture.ts";
import type { DeviceFamily } from "./platform.ts";

export interface ScopeCaptureResult {
  item: CaptureItem;
  elapsedMs: number;
  transfer?: { frames: number; crcRetries: number };
}

export interface ScopeSession {
  readonly identity: { family: Exclude<DeviceFamily, "auto">; model: string; firmware: string };
  readonly capabilities: { waveform: boolean; preview: boolean };
  capture(kind: "waveform" | "preview", signal?: AbortSignal): Promise<ScopeCaptureResult | null>;
  close(): Promise<void>;
}
