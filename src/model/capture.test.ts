import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANUAL_SCALE,
  captureFromAscii,
  captureFromZwDump,
  captureFromZwEnv,
  captureTimeAtUnitX,
  captureTriggerUnitX,
  exportCaptureCsv,
  normalizeTimeZeroMode,
  resolveCaptureScale,
  resolveTimeZeroUnitX,
  sampleChannelAtUnitX,
  type CaptureItem,
} from "./capture.ts";
import type { ZwDumpCapture } from "../parsers/zwdump.ts";
import type { ZwEnvCapture } from "../parsers/zwenv.ts";
import type { ScopeState } from "../parsers/screenshot.ts";

function makeScopeState(overrides: Partial<ScopeState> = {}): ScopeState {
  return {
    timebaseLabel: "1ms",
    timebaseNsPerDiv: 1_000_000,
    sampleRateHz: 1_000_000,
    bufferDepth: 1000,
    triggerSource: "CH1",
    triggerMode: "Auto",
    triggerEdge: "Rise",
    triggerLevelV: 0,
    triggerDelayS: 0,
    ch1: {
      vdivV: 1,
      coupling: "DC",
      probe: "1X",
      probeMode: 0,
      vOffsetV: 0,
      zeroVoltPixels: 0,
      measurements: null,
    },
    ch2: null,
    cursorsXEnable: false,
    cursorsYEnable: false,
    cursorX1Frac: 0.25,
    cursorX2Frac: 0.75,
    cursorY1Frac: 0.25,
    cursorY2Frac: 0.75,
    activeChannel: 0,
    ...overrides,
  };
}

function makeZwDump(triggerSample: number | null, total = 101, visibleOffset = 20, visibleSamples = 41): ZwDumpCapture {
  const rawCh1 = new Uint8Array(total).fill(128);
  const screenCh1 = new Uint8Array(total).fill(127);
  return {
    version: 5,
    flags: 0x04,
    busy: false,
    ch2Enabled: false,
    full: true,
    encoding: "raw",
    sampleRateHz: 1_000_000,
    timebaseNs: 1_000_000,
    visibleOffset,
    visibleSamples,
    recordStart: 0,
    triggerSample,
    rawCh1,
    rawCh2: null,
    screenCh1,
    screenCh2: null,
    settings: {} as ZwDumpCapture["settings"],
    ch1Meas: null,
    ch2Meas: null,
    scopeState: makeScopeState(),
    totalBytes: 0,
  };
}

function makeZwEnv(roll: boolean, triggerDelayS = 0): ZwEnvCapture {
  return {
    version: 1,
    flags: roll ? 0x04 : 0,
    ch2Enabled: false,
    busy: false,
    roll,
    zoom: false,
    columns: 300,
    stateLen: 540,
    tickMs: 100,
    payloadCrc32: 0,
    ch1Min: new Uint8Array(300).fill(127),
    ch1Max: new Uint8Array(300).fill(127),
    ch2Min: null,
    ch2Max: null,
    settings: {} as ZwEnvCapture["settings"],
    ch1Meas: null,
    ch2Meas: null,
    scopeState: makeScopeState({ triggerDelayS }),
    totalBytes: 0,
  };
}

describe("capture trigger time helpers", () => {
  it("normalizes timeZeroMode safely", () => {
    expect(normalizeTimeZeroMode(undefined)).toBe("trigger");
    expect(normalizeTimeZeroMode("invalid")).toBe("trigger");
    expect(normalizeTimeZeroMode("start")).toBe("start");
    expect(normalizeTimeZeroMode("trigger")).toBe("trigger");
  });

  it("computes trigger unitX from ZWDUMP v5 triggerSample in both full and visible-slice modes", () => {
    const cap = captureFromZwDump(makeZwDump(50, 101, 20, 41), new Uint8Array());
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);
    expect(captureTriggerUnitX(cap, scale, false)).toBeCloseTo(0.5, 6);
    expect(captureTriggerUnitX(cap, scale, true)).toBeCloseTo((50 - 20) / 40, 6);

    // Trigger outside visible window
    const capOut = captureFromZwDump(makeZwDump(10, 101, 20, 41), new Uint8Array());
    expect(captureTriggerUnitX(capOut, scale, true)).toBeCloseTo(-0.25, 6);
  });

  it("computes trigger unitX from triggerDelayS for ZWENV and returns null in Roll mode or ASCII dump", () => {
    // 12 ms total span (1 ms/div * 12 div)
    const envCenter = captureFromZwEnv(makeZwEnv(false, 0), new Uint8Array());
    const scale = resolveCaptureScale(envCenter, DEFAULT_MANUAL_SCALE);
    expect(captureTriggerUnitX(envCenter, scale, true)).toBeCloseTo(0.5, 6);

    const envLeft = captureFromZwEnv(makeZwEnv(false, -0.003), new Uint8Array());
    expect(captureTriggerUnitX(envLeft, scale, true)).toBeCloseTo(0.25, 6);

    const envRight = captureFromZwEnv(makeZwEnv(false, 0.003), new Uint8Array());
    expect(captureTriggerUnitX(envRight, scale, true)).toBeCloseTo(0.75, 6);

    const envRoll = captureFromZwEnv(makeZwEnv(true, 0), new Uint8Array());
    expect(captureTriggerUnitX(envRoll, scale, true)).toBeNull();

    const ascii = captureFromAscii({ ch1: Uint8Array.of(100, 127, 150), ch2: null }, new Uint8Array());
    expect(captureTriggerUnitX(ascii, DEFAULT_MANUAL_SCALE, false)).toBeNull();
  });

  it("computes trigger unitX from negative OpenOSC timing.startS", () => {
    const cap: CaptureItem = {
      ...captureFromAscii({ ch1: Uint8Array.of(100, 127, 150), ch2: null }, new Uint8Array()),
      timing: { startS: -0.001, stepS: 0.001 }, // total span 0.002 s => trigger at 0.5
    };
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);
    expect(captureTriggerUnitX(cap, scale, false)).toBeCloseTo(0.5, 6);
  });

  it("references captureTimeAtUnitX and exportCaptureCsv to timeZeroUnitX and preserves 3-arg fallback", () => {
    const cap = captureFromZwEnv(makeZwEnv(false, 0), new Uint8Array());
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE); // 12 ms span
    const trigX = resolveTimeZeroUnitX(cap, scale, true, "trigger");
    expect(trigX).toBeCloseTo(0.5, 6);
    expect(resolveTimeZeroUnitX(cap, scale, true, "start")).toBe(0);

    // 3-arg backward compatibility
    expect(captureTimeAtUnitX(cap, scale, 0.5)).toBeCloseTo(0.006, 9);
    // Trigger-referenced time (snaps floating-point noise at trigger to exact 0)
    expect(captureTimeAtUnitX(cap, scale, 0, trigX)).toBeCloseTo(-0.006, 9);
    expect(Object.is(captureTimeAtUnitX(cap, scale, 0.5, trigX), 0)).toBe(true);
    expect(captureTimeAtUnitX(cap, scale, 1, trigX)).toBeCloseTo(0.006, 9);

    const rawCap = captureFromZwDump(makeZwDump(1, 3, 0, 3), new Uint8Array());
    const rawScale = resolveCaptureScale(rawCap, DEFAULT_MANUAL_SCALE);
    const csv = exportCaptureCsv(rawCap, rawScale, [], 0.5);
    const lines = csv.trim().split("\n");
    expect(lines[1]).toMatch(/^0,-6\.000000e-3,/);
    expect(lines[2]).toMatch(/^1,0\.000000e\+0,/);
    expect(lines[3]).toMatch(/^2,6\.000000e-3,/);
  });

  it("returns minVolts and maxVolts for envelope channels in sampleChannelAtUnitX", () => {
    const env = makeZwEnv(false, 0);
    // Screen-coordinate ADC bytes: lower byte = higher voltage (0 = top, 127 = center, 255 = bottom)
    env.ch1Min[150] = 77; // +2V at 1V/div, 25 px/div
    env.ch1Max[150] = 177; // -2V at 1V/div, 25 px/div
    const cap = captureFromZwEnv(env, new Uint8Array());
    const scale = { ...DEFAULT_MANUAL_SCALE, vPerDivCh1: 1, vOffCh1: 0 };
    const pt = sampleChannelAtUnitX(cap, cap.ch1, 150 / 299, true, scale.vPerDivCh1, scale.vOffCh1);
    expect(pt).not.toBeNull();
    expect(pt!.volts).toBeCloseTo(0, 6);
    expect(pt!.minVolts).toBeCloseTo(-2, 6);
    expect(pt!.maxVolts).toBeCloseTo(2, 6);

    // Calibrated envelope channel: higher code = higher voltage
    cap.ch1 = {
      kind: "envelope",
      min: Uint8Array.of(100, 110),
      max: Uint8Array.of(140, 150),
      calibration: { zeroCode: 120, voltsPerCode: 0.1 },
    };
    const calPt = sampleChannelAtUnitX(cap, cap.ch1, 0, false, 1, 0);
    expect(calPt).not.toBeNull();
    expect(calPt!.volts).toBeCloseTo(0, 6);
    expect(calPt!.minVolts).toBeCloseTo(-2, 6);
    expect(calPt!.maxVolts).toBeCloseTo(2, 6);
  });
});
