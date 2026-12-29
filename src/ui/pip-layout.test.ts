import { describe, expect, it } from "vitest";
import {
  initialPipDimensions,
  initialPipPaneState,
  togglePipPane,
} from "./pip-layout.ts";

describe("initialPipPaneState", () => {
  it("opens DMM-only when main DMM view is open", () => {
    expect(
      initialPipPaneState({
        dmmViewOpen: true,
        showBigReadouts: true,
        miniDmmVisible: false,
      }),
    ).toEqual({ showWave: false, showMetrics: false, showDmm: true });
  });

  it("mirrors readout and mini-DMM state in scope view", () => {
    expect(
      initialPipPaneState({
        dmmViewOpen: false,
        showBigReadouts: true,
        miniDmmVisible: true,
      }),
    ).toEqual({ showWave: true, showMetrics: true, showDmm: true });

    expect(
      initialPipPaneState({
        dmmViewOpen: false,
        showBigReadouts: false,
        miniDmmVisible: false,
      }),
    ).toEqual({ showWave: true, showMetrics: false, showDmm: false });
  });
});

describe("togglePipPane", () => {
  it("toggles metrics independently", () => {
    const base = { showWave: true, showMetrics: false, showDmm: false };
    expect(togglePipPane(base, "metrics")).toEqual({
      showWave: true,
      showMetrics: true,
      showDmm: false,
    });
    expect(togglePipPane({ ...base, showMetrics: true }, "metrics")).toEqual(base);
  });

  it("keeps the window non-blank by switching to DMM when wave is turned off alone", () => {
    expect(
      togglePipPane({ showWave: true, showMetrics: true, showDmm: false }, "wave"),
    ).toEqual({ showWave: false, showMetrics: true, showDmm: true });
  });

  it("allows hiding wave when DMM is already visible", () => {
    expect(
      togglePipPane({ showWave: true, showMetrics: false, showDmm: true }, "wave"),
    ).toEqual({ showWave: false, showMetrics: false, showDmm: true });
  });

  it("keeps the window non-blank by switching to wave when DMM is turned off alone", () => {
    expect(
      togglePipPane({ showWave: false, showMetrics: false, showDmm: true }, "dmm"),
    ).toEqual({ showWave: true, showMetrics: false, showDmm: false });
  });

  it("allows hiding DMM when wave is already visible", () => {
    expect(
      togglePipPane({ showWave: true, showMetrics: true, showDmm: true }, "dmm"),
    ).toEqual({ showWave: true, showMetrics: true, showDmm: false });
  });
});

describe("initialPipDimensions", () => {
  it("uses compact dimensions for DMM-only mode", () => {
    expect(
      initialPipDimensions({ showWave: false, showMetrics: false, showDmm: true }),
    ).toEqual({ width: 420, height: 220 });
  });

  it("uses waveform dimensions whenever wave is shown", () => {
    expect(
      initialPipDimensions({ showWave: true, showMetrics: true, showDmm: false }),
    ).toEqual({ width: 720, height: 440 });
    expect(
      initialPipDimensions({ showWave: true, showMetrics: false, showDmm: true }),
    ).toEqual({ width: 720, height: 440 });
  });
});
