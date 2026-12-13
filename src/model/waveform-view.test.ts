import { describe, expect, it } from "vitest";
import {
  hasOnlyWaveformEnvelopes,
  nextWaveformView,
  resolveWaveformView,
  waveformRenderOptions,
  waveformViewChoices,
  waveformViewSettings,
} from "./waveform-view.ts";

describe("waveform view selection", () => {
  it("cycles the same choices as the View control, with Density beside Phosphor in Y-T", () => {
    const settings = { viewMode: "line", ytDensity: false } as const;
    for (const plotMode of ["yt", "xy"] as const) {
      const choices = waveformViewChoices(plotMode).map(({ value }) => value);
      expect(choices).toEqual(plotMode === "yt"
        ? ["line", "phosphor", "density", "sinc", "dot", "smooth"]
        : ["line", "phosphor", "sinc", "dot", "smooth"]);
      for (const [index, choice] of choices.entries()) {
        const selected = waveformViewSettings(settings, choice, plotMode);
        expect(nextWaveformView(selected, plotMode)).toBe(choices[(index + 1) % choices.length]);
      }
    }
  });

  it("keeps Y-T Density selected through standard XY selections and clears it on a standard Y-T selection", () => {
    const initial = { viewMode: "phosphor" } as const;
    expect(resolveWaveformView(initial, "yt")).toBe("phosphor");
    const density = waveformViewSettings(initial, "density", "yt");
    expect(waveformRenderOptions(resolveWaveformView(density, "yt"))).toEqual({ viewMode: "line", ytDensity: true });
    expect(waveformRenderOptions(resolveWaveformView(density, "xy"))).toEqual({ viewMode: "phosphor", ytDensity: false });
    expect(resolveWaveformView(density, "fft")).toBe("phosphor");

    const xySinc = waveformViewSettings(density, "sinc", "xy");
    expect(resolveWaveformView(xySinc, "xy")).toBe("sinc");
    expect(resolveWaveformView(xySinc, "yt")).toBe("density");
    expect(waveformViewSettings(xySinc, "sinc", "yt")).toEqual({ viewMode: "sinc", ytDensity: false });
  });

  it("keeps waveform choices available whenever either channel has raw data", () => {
    const raw = { kind: "raw", samples: new Uint8Array([128]) } as const;
    const envelope = { kind: "envelope", min: new Uint8Array([0]), max: new Uint8Array([255]) } as const;
    expect(hasOnlyWaveformEnvelopes({ ch1: envelope, ch2: raw })).toBe(false);
    expect(hasOnlyWaveformEnvelopes({ ch1: raw, ch2: envelope })).toBe(false);
    expect(hasOnlyWaveformEnvelopes({ ch1: null, ch2: envelope })).toBe(true);
    expect(hasOnlyWaveformEnvelopes({ ch1: envelope, ch2: null })).toBe(true);
  });
});
