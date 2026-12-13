import { describe, expect, it } from "vitest";
import type { ScopeControlState } from "../transport/zeetweak-link.ts";
import {
  computeRailTriggerVolts,
  gridPxToRailPercent,
  railClientYToGridPx,
} from "./RemoteAxisRail.tsx";

function makeControlState(overrides?: Partial<ScopeControlState>): ScopeControlState {
  return {
    systemState: 1,
    runState: 1,
    ch2Enabled: false,
    trigManual: true,
    rollActive: false,
    zoomActive: false,
    menuOpen: false,
    timebaseIndex: 10,
    ch1: {
      vdivIndex: 10, // 1 V/div
      coupling: 0,
      probeMode: 0, // 1x
      bw20M: false,
      vertOffsetPx: 0,
    },
    ch2: {
      vdivIndex: 8, // 200 mV/div
      coupling: 0,
      probeMode: 1, // 10x
      bw20M: false,
      vertOffsetPx: 0,
    },
    trigger: {
      source: 0,
      mode: 0,
      edge: 0,
      levelAdc: 128,
      levelPx: 0,
      offsetUv: 0,
    },
    siggen: {
      enabled: false,
      customActive: false,
      pattern: 0,
      dutyPermille: 500,
      freqHz: 1000,
    },
    elapsedMs: 10,
    ...overrides,
  };
}

describe("RemoteAxisRail math", () => {
  it("maps grid px [-100..100] to rail percent [100..0]", () => {
    expect(gridPxToRailPercent(100)).toBe(0);
    expect(gridPxToRailPercent(0)).toBe(50);
    expect(gridPxToRailPercent(-100)).toBe(100);
    expect(gridPxToRailPercent(150)).toBe(0);
    expect(gridPxToRailPercent(-150)).toBe(100);
  });

  it("maps pointer clientY on track to clamped integer grid px", () => {
    expect(railClientYToGridPx(100, 100, 200)).toBe(100);
    expect(railClientYToGridPx(200, 100, 200)).toBe(0);
    expect(railClientYToGridPx(300, 100, 200)).toBe(-100);
    expect(railClientYToGridPx(50, 100, 200)).toBe(100);
    expect(railClientYToGridPx(350, 100, 200)).toBe(-100);
    expect(railClientYToGridPx(150, 100, 0)).toBe(0);
  });

  it("computes trigger volts relative to active channel offset and probe multiplier", () => {
    const ch1State = makeControlState();
    // CH1 is 1 V/div (25 px/div), trig at +50 px, ch1 offset at +25 px -> +1 V
    expect(computeRailTriggerVolts(ch1State, 50, 25, 0)).toBe("1.00V");

    // CH2 enabled and selected as trigger source: 200 mV/div * 10x = 2 V/div
    // trig at +25 px, ch2 offset at -25 px -> +50 px = +2 div = +4.00 V
    const ch2State = makeControlState({
      ch2Enabled: true,
      trigger: {
        source: 1,
        mode: 0,
        edge: 0,
        levelAdc: 128,
        levelPx: 25,
        offsetUv: 0,
      },
    });
    expect(computeRailTriggerVolts(ch2State, 25, 0, -25)).toBe("4.00V");
  });
});
