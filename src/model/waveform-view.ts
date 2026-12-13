import type { PlotMode } from "../dsp/xy.ts";
import type { ViewMode } from "../plot/scope-canvas.ts";
import type { CaptureItem } from "./capture.ts";

export type WaveformView = ViewMode | "density";

interface WaveformViewSettings {
  viewMode: ViewMode;
  ytDensity?: boolean;
  previewFeaturesEnabled?: boolean;
}

const YT_VIEWS: readonly { value: WaveformView; label: string }[] = [
  { value: "line", label: "Line" },
  { value: "phosphor", label: "Phosphor" },
  { value: "density", label: "Density" },
  { value: "sinc", label: "Sinc" },
  { value: "dot", label: "Dot" },
  { value: "smooth", label: "Smooth" },
];
const STANDARD_VIEWS = YT_VIEWS.filter(
  (choice): choice is { value: ViewMode; label: string } => choice.value !== "density",
);

export function normalizeWaveformViewMode(value: unknown): ViewMode {
  return STANDARD_VIEWS.find((choice) => choice.value === value)?.value ?? "line";
}

export function waveformViewChoices(plotMode: PlotMode, previewFeaturesEnabled = false) {
  return plotMode === "yt" && previewFeaturesEnabled ? YT_VIEWS : STANDARD_VIEWS;
}

export function resolveWaveformView(settings: WaveformViewSettings, plotMode: PlotMode): WaveformView {
  return plotMode === "yt" && settings.previewFeaturesEnabled && settings.ytDensity ? "density" : settings.viewMode;
}

export function nextWaveformView(settings: WaveformViewSettings, plotMode: PlotMode): WaveformView {
  const choices = waveformViewChoices(plotMode, settings.previewFeaturesEnabled);
  const current = resolveWaveformView(settings, plotMode);
  const index = choices.findIndex(({ value }) => value === current);
  return choices[(index + 1) % choices.length]?.value ?? "line";
}

export function waveformViewSettings(
  settings: WaveformViewSettings,
  selection: WaveformView,
  plotMode: PlotMode,
): { viewMode: ViewMode; ytDensity: boolean } {
  const densitySelected = selection === "density";
  return {
    viewMode: densitySelected ? settings.viewMode : selection,
    ytDensity: plotMode === "yt"
      ? densitySelected && settings.previewFeaturesEnabled === true
      : settings.ytDensity ?? false,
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
