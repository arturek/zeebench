import type { DeviceFamily } from "../transport/platform.ts";
import type { TourStep } from "../ui/tour-steps.ts";

export type ReleaseDevice = Exclude<DeviceFamily, "auto">;
export const RELEASE_DEVICES: readonly ReleaseDevice[] = ["zeeweii", "openosc"];

export interface Feature {
  /** Stable across wording and date changes. Never reuse an ID. */
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly details?: readonly string[];
  readonly preview?: boolean;
  readonly devices?: readonly ReleaseDevice[];
  readonly tour?: readonly TourStep[];
}

export interface Release {
  readonly date: string;
  readonly features: readonly Feature[];
}

// Newest first. This ships in the same offline bundle as the controls it describes.
export const releases: readonly Release[] = [
  {
    date: "2026-12-26",
    features: [
      {
        id: "gallery-linked-folder",
        title: "Link a local, Google Drive, or OneDrive folder and organize traces into projects",
        summary: "Open the Gallery popover to organize captures into projects (subfolders), rename :pencil: or move :folder-move: traces, and click :link: Link Folder… to sync with any local, Google Drive, or OneDrive folder.",
        details: [
          "New waveform captures are automatically saved as .zbs files and LCD screenshots as .zwshot files, while supported capture files in the root folder and project subfolders load into the Gallery.",
          "Create projects (:folder-plus: Project) to organize traces into subfolders. The selected Project also receives new traces automatically. Hover a capture card to rename :pencil: it inline (also renaming the file and updating .zbs metadata), move :folder-move: it between projects, or remove it (×).",
          "Each capture card shows :folder-ok: when saved on disk or :db: when stored only in temporary browser memory. Use :upload: Save N local to copy existing browser captures into the folder, or :refresh: to pull in newly synced files.",
          "All files stay on your device with no cloud APIs or uploads. Use :link: Reconnect after a browser restart to re-grant folder access, or :unlink: to disconnect without deleting files on disk.",
        ],
        tour: [
          {
            id: "gallery-folder",
            targetId: "gallery-folder",
            placement: "top",
            title: "Linked Gallery Folder",
            summary: "Open Gallery to filter or create projects, rename or move traces on hover, and click Link Folder… at the bottom to sync with a local, Google Drive, or OneDrive folder.",
          },
        ],
      },
      {
        id: "picture-in-picture",
        title: "Pop out the waveform or multimeter with Picture-in-Picture",
        summary: "In supported Chromium browsers, click Pop out on the waveform or multimeter to open an always-on-top window.",
        details: [
          "Use Wave, Metrics, and DMM to choose which panes to show. The waveform stays interactive with zoom, pan, cursors, and capture controls.",
          "Choose Return to bring the view back to the main workbench.",
        ],
        tour: [
          {
            id: "pip-pop-out",
            targetId: "pip-pop-out",
            placement: "top",
            title: "Pop out",
            summary: "Click Pop out to open the current view in an always-on-top window. Use Wave, Metrics, and DMM to choose what it shows.",
          },
        ],
      },
      {
        id: "formula-math-channels",
        title: "Create and chain formula math channels",
        summary: "In the Inspector, open Math Channel and choose Formula to calculate a new trace from CH1, CH2, or other math channels.",
        details: [
          "Try sin(tau*f*t) to generate a reference sine wave at your chosen frequency. If the reference is M1, add another math channel with ch1 - m1 to see the difference from CH1.",
        ],
        tour: [
          {
            id: "math-formula",
            targetId: "math-channels",
            placement: "left",
            title: "Math Channel",
            summary: "In Y-T view, open the Inspector if needed. Expand Math Channel, set Op to Formula, and enter an expression.",
          },
        ],
      },
      {
        id: "enhanced-resolution",
        title: "Smooth raw waveforms with Resolution Enhancement (ERES)",
        summary: "Open Filter on a raw waveform to set the smoothing level independently for CH1 and CH2. Stronger filtering reduces noise and lowers bandwidth.",
        details: [
          "Use the estimated cutoff frequency to choose a level. Turn on Show faint raw trace to compare the filtered waveform with the original.",
          "Enable Apply to measurements & cursors to use the filtered waveform for analysis and CSV export.",
        ],
        tour: [
          {
            id: "eres-filter",
            targetId: "eres-filter",
            placement: "top",
            title: "Filter (ERES)",
            summary: "Open Filter in the waveform toolbar to choose a level for CH1 or CH2. Load or capture a raw waveform to see the result and estimated cutoff.",
          },
        ],
      },
    ],
  },
  {
    date: "2026-12-14",
    features: [
      {
        id: "gallery-fpga-waveforms",
        title: "View and download saved FPGA waveforms (F1–F3)",
        devices: ["zeeweii"],
        summary: "Open Tools → Scope Gallery to preview, import, or download full 60k FPGA waveforms saved in ZeeTweak 5.1+ internal flash alongside standard Gallery screenshots.",
        details: [
          "Click Read Scope Gallery (USB) to read all 63 Gallery slots and saved FPGA captures (F1–F3). Use the experimental v5.1 firmware patch to also read FPGA slot 0 directly over USB.",
          "You can also open F1–F3 in your scope’s on-device screenshot viewer while connected to stream the full capture automatically, or extract saved FPGA slots from a .zwflsh or 1 MB .bin dump.",
          "Click Open or Import to inspect full-resolution traces in the workbench, or download raw .zwdump files and calibrated PNGs.",
        ],
        tour: [
          {
            id: "gallery-fpga",
            targetId: "tools-controls",
            placement: "bottom",
            title: "Scope Gallery",
            summary: "Open Tools → Scope Gallery to read saved FPGA waveforms (F1–F3) and Gallery screenshots from your scope or a flash backup.",
          },
        ],
      },
    ],
  },
  {
    date: "2026-12-13",
    features: [
      {
        id: "waveform-density",
        title: "See sample density in a single waveform",
        preview: true,
        summary: "Choose Display → View → Density on a zoomed-out Y-T trace. Brighter bands show where more samples landed, and highlighted extremes help you spot brief spikes.",
        details: [
          "X res starts at 64 columns per division. Choose fewer columns to see broader trends or more to resolve short events. Auto uses one column per logical pixel.",
          "Areas is on by default. It fills between nearby samples within each column’s measured range. Switch it off to inspect individual dots. Choose Median, Average, Mode or Off for the centre line.",
          "Try Demo Traces → Digital Phosphor → Load Demo, then select Density. Use a raw sweep such as 60k on your scope. Fast and Gallery envelopes only store the extremes.",
          "Zoom in to return to Line automatically. Your density settings also apply to PNG exports.",
        ],
        tour: [
          {
            id: "density",
            targetId: "density-view",
            placement: "top",
            title: "Choose Density",
            summary: "Open Display and select Density from View to reveal Areas, Centre and X res. Load a raw waveform and zoom out, then try 16/div to see broader trends.",
          },
        ],
      },
    ],
  },
  {
    date: "2026-12-12",
    features: [
      {
        id: "pwa-offline",
        title: "Install ZeeBench and work offline",
        summary: "Install ZeeBench to open it in its own window. After the first online setup, you can also analyse saved captures and export results offline without installing anything.",
        details: [
          "Choose More (⋯) → Install app when available, or look for Install or Add to Home Screen in your browser’s menu.",
          "Let the workbench finish loading online before going offline. Firmware patch downloads and external links still need a connection.",
        ],
        tour: [
          {
            id: "install",
            targetId: "install-app",
            placement: "bottom",
            title: "Install ZeeBench",
            summary: "Open More (⋯) and choose Install app to open your browser’s installation prompt. You can then launch ZeeBench directly in its own window.",
          },
        ],
      },
    ],
  },
];

export function featureIds(entries: readonly Release[]): string[] {
  return entries.flatMap((release) => release.features.map((feature) => feature.id));
}

export function withPreviewFeatures(entries: readonly Release[], enabled = false): readonly Release[] {
  if (enabled) return entries;
  return entries.map(({ date, features }) => ({
    date,
    features: features.filter((feature) => !feature.preview),
  })).filter((release) => release.features.length > 0);
}

export function forDevices(entries: readonly Release[], enabledDevices: readonly ReleaseDevice[]): Release[] {
  return entries.map(({ date, features }) => ({
    date,
    features: features.filter(({ devices }) =>
      !devices || devices.some((device) => enabledDevices.includes(device))),
  })).filter((release) => release.features.length > 0);
}

export function forDevice(entries: readonly Release[], family: DeviceFamily): Release[] {
  return forDevices(entries, family === "auto" ? [] : [family]);
}
