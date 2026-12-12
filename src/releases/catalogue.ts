import type { DeviceFamily } from "../transport/platform.ts";
import type { TourStep } from "../ui/tour-steps.ts";

export interface Feature {
  /** Stable across wording and date changes. Never reuse an ID. */
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly details?: readonly string[];
  readonly devices?: readonly Exclude<DeviceFamily, "auto">[];
  readonly tour?: readonly TourStep[];
}

export interface Release {
  readonly date: string;
  readonly features: readonly Feature[];
}

// Newest first. This ships in the same offline bundle as the controls it describes.
export const releases: readonly Release[] = [
  {
    date: "2026-12-12",
    features: [
      {
        id: "pwa-offline",
        title: "Install ZeeBench and work offline",
        summary: "Install ZeeBench to open it in its own window. After the first online setup, you can also analyse saved captures and export results offline without installing anything.",
        details: [
          "Choose Install app in the toolbar when available, or look for Install or Add to Home Screen in your browser’s menu.",
          "Let the workbench finish loading online before going offline. Firmware patch downloads and external links still need a connection.",
        ],
        tour: [
          {
            id: "install",
            targetId: "install-app",
            placement: "bottom",
            title: "Install ZeeBench",
            summary: "Choose Install app to open your browser’s installation prompt. You can then launch ZeeBench directly in its own window.",
          },
        ],
      },
    ],
  },
];

export function featureIds(entries: readonly Release[]): string[] {
  return entries.flatMap((release) => release.features.map((feature) => feature.id));
}

export function forDevice(entries: readonly Release[], family: DeviceFamily): Release[] {
  return entries.map(({ date, features }) => ({
    date,
    features: features.filter(({ devices }) =>
      !devices || (family !== "auto" && devices.includes(family))),
  })).filter((release) => release.features.length > 0);
}
