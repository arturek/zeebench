import type { PlotMode } from "../dsp/xy.ts";
import type { ViewMode } from "../plot/scope-canvas.ts";
import type { CaptureItem } from "./capture.ts";

export type WaveformView = ViewMode | "density";

interface WaveformViewSettings {
  viewMode: ViewMode;
  ytDensity?: boolean;
}

const YT_VIEWS: readonly { value: WaveformView; label: string }[] = [
  { value: "line", label: "Line" },
  { value: "phosphor", label: "Phosphor" },
  { value: "density", label: "Density" },
  { value: "sinc", label: "Sinc" },
  { value: "dot", label: "Dot" },
  { value: "smooth", label: "Smooth" },
];
const XY_VIEWS = YT_VIEWS.filter(({ value }) => value !== "density");

export function waveformViewChoices(plotMode: PlotMode) {
  return plotMode === "yt" ? YT_VIEWS : XY_VIEWS;
}

export function resolveWaveformView(settings: WaveformViewSettings, plotMode: PlotMode): WaveformView {
  return plotMode === "yt" && (settings.ytDensity ?? false) ? "density" : settings.viewMode;
}

export function nextWaveformView(settings: WaveformViewSettings, plotMode: PlotMode): WaveformView {
  const choices = waveformViewChoices(plotMode);
  const current = resolveWaveformView(settings, plotMode);
  const index = choices.findIndex(({ value }) => value === current);
  return choices[(index + 1) % choices.length]?.value ?? "line";
}

export function waveformViewSettings(
  settings: WaveformViewSettings,
  selection: WaveformView,
  plotMode: PlotMode,
): Required<WaveformViewSettings> {
  return {
    viewMode: selection === "density" ? settings.viewMode : selection,
    ytDensity: plotMode === "yt" ? selection === "density" : settings.ytDensity ?? false,
  };
}

export function waveformRenderOptions(selection: WaveformView): { viewMode: ViewMode; ytDensity: boolean } {
  return selection === "density"
    ? { viewMode: "line", ytDensity: true }
    : { viewMode: selection, ytDensity: false };
}

export function hasOnlyWaveformEnvelopes(capture: Pick<CaptureItem, "ch1" | "ch2"> | null): boolean {
  const ch1 = capture?.ch1?.kind;
  const ch2 = capture?.ch2?.kind;
  return (ch1 === "envelope" || ch2 === "envelope") && ch1 !== "raw" && ch2 !== "raw";
}
