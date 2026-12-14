import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSettings, saveSettings } from "../storage/db.ts";
import { featureIds, forDevice, forDevices, releases, withPreviewFeatures, type Release } from "./catalogue.ts";

const example: Release[] = [
  {
    date: "2026-03-04",
    features: [
      { id: "shared", title: "Shared", summary: "General update" },
      { id: "scope", title: "Scope", summary: "Zeeweii update", devices: ["zeeweii"] },
    ],
  },
  {
    date: "2026-03-01",
    features: [{ id: "cdc", title: "CDC", summary: "OpenOSC update", devices: ["openosc"] }],
  },
];

describe("bundled announcements", () => {
  it("uses newest-first release dates, unique feature IDs and well-formed tour anchors", () => {
    const dates = releases.map((entry) => entry.date);
    expect(dates).toEqual([...new Set(dates)].sort().reverse());
    const ids = featureIds(releases);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { date, features } of releases) {
      expect(new Date(date).toISOString().slice(0, 10)).toBe(date);
      expect(features.length).toBeGreaterThan(0);
      for (const feature of features) {
        expect(feature.id.trim()).toBeTruthy();
        expect(feature.title.trim()).toBeTruthy();
        expect(feature.summary.trim()).toBeTruthy();
        if (feature.devices) expect(feature.devices.length).toBeGreaterThan(0);
        for (const step of feature.tour ?? []) expect(step.targetId).toMatch(/^[a-z0-9-]+$/);
      }
    }
  });

  it("filters individual features, dropping empty dates and keeping the full catalogue intact", () => {
    const general = forDevice(example, "auto");
    expect(general).toHaveLength(1);
    expect(featureIds(general)).toEqual(["shared"]);
    expect(featureIds(forDevice(example, "zeeweii"))).toEqual(["shared", "scope"]);
    expect(featureIds(forDevice(example, "openosc"))).toEqual(["shared", "cdc"]);
    expect(featureIds(forDevices(example, []))).toEqual(["shared"]);
    expect(featureIds(forDevices(example, ["zeeweii", "openosc"]))).toEqual(["shared", "scope", "cdc"]);
    expect(featureIds(example)).toEqual(["shared", "scope", "cdc"]);
  });

  it("only points the installation announcement at the Install app button", () => {
    const install = releases.flatMap((release) => release.features).find((f) => f.id === "pwa-offline");
    // The announcement can be retired independently of the installation feature.
    if (!install) return;
    expect(install.tour?.map((step) => step.targetId)).toEqual(["install-app"]);
    expect(install.details?.join(" ")).toContain("Add to Home Screen");
  });

  it("only exposes Density in all updates and per-device updates after opting in", () => {
    const enabled = withPreviewFeatures(releases, true);
    const disabled = withPreviewFeatures(releases, false);
    expect(featureIds(disabled)).not.toContain("waveform-density");
    expect(disabled.every(({ features }) => features.length > 0)).toBe(true);
    for (const family of ["auto", "zeeweii", "openosc"] as const) {
      expect(featureIds(forDevice(disabled, family))).not.toContain("waveform-density");
      const density = forDevice(enabled, family).flatMap(({ features }) => features).find((f) => f.id === "waveform-density");
      expect(density?.tour?.map((step) => step.targetId)).toEqual(["density-view"]);
    }
  });
});

describe("local announcement history", () => {
  afterEach(() => vi.unstubAllGlobals());

  function storage(raw: string | null) {
    vi.stubGlobal("localStorage", {
      getItem: () => raw,
      setItem: (_key: string, value: string) => { raw = value; },
    });
  }

  it("starts a fresh profile quietly and remembers that baseline", () => {
    storage(null);
    const settings = loadSettings();
    expect(settings.seenFeatureIds).toEqual(featureIds(withPreviewFeatures(releases)));
    expect(settings.seenFeatureIds).not.toContain("waveform-density");
    saveSettings(settings);
    expect(loadSettings().seenFeatureIds).toEqual(settings.seenFeatureIds);
  });

  it("leaves announcements unread for existing profiles and handles malformed history", () => {
    for (const seenFeatureIds of [undefined, null, "wrong", {}]) {
      storage(JSON.stringify({ tourSeen: true, seenFeatureIds }));
      expect(loadSettings()).toMatchObject({ tourSeen: true, seenFeatureIds: [] });
    }
  });

  it("drops retired IDs, duplicates and invalid values without changing other preferences", () => {
    const ids = featureIds(releases).slice(0, 1);
    storage(JSON.stringify({ themeMode: "light", seenFeatureIds: [...ids, ...ids, null, "retired"] }));
    expect(loadSettings()).toMatchObject({ themeMode: "light", seenFeatureIds: ids });
  });

  it("remembers seen preview announcements across opt-outs", () => {
    storage(null);
    const settings = loadSettings();
    saveSettings({ ...settings, previewFeaturesEnabled: false, seenFeatureIds: ["waveform-density"] });
    expect(loadSettings()).toMatchObject({
      previewFeaturesEnabled: false,
      seenFeatureIds: ["waveform-density"],
    });
  });

  it("tracks whatsNewDevices across fresh, legacy, and user-disabled profiles", () => {
    storage(null);
    expect(loadSettings().whatsNewDevices).toEqual([]);

    storage(JSON.stringify({ hasConnectedOnce: true }));
    expect(loadSettings().whatsNewDevices).toEqual(["zeeweii"]);

    storage(JSON.stringify({ hasConnectedOnce: true, deviceFamily: "openosc" }));
    expect(loadSettings().whatsNewDevices).toEqual(["openosc"]);

    storage(JSON.stringify({ hasConnectedOnce: true, whatsNewDevices: [] }));
    expect(loadSettings().whatsNewDevices).toEqual([]);

    storage(JSON.stringify({ whatsNewDevices: ["zeeweii", "openosc", "zeeweii", "invalid"] }));
    expect(loadSettings().whatsNewDevices).toEqual(["zeeweii", "openosc"]);
  });
});
