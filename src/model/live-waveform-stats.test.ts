import { describe, expect, it } from "vitest";
import { createLiveWaveformStats } from "./live-waveform-stats.ts";

describe("live waveform statistics", () => {
  it("allows one second for the first acquisition before showing waiting on BUSY", () => {
    const stats = createLiveWaveformStats(0);
    expect(stats.status(0)).toEqual({
      fps: null, pollsPerSecond: null, busyCount: 0, acquisition: "starting",
    });

    stats.record(40, "busy");
    expect(stats.status(40)).toEqual({
      fps: null, pollsPerSecond: null, busyCount: 1, acquisition: "starting",
    });

    for (let time = 80; time <= 1000; time += 40) stats.record(time, "busy");
    expect(stats.status(1000)).toEqual({
      fps: 0, pollsPerSecond: 25, busyCount: 25, acquisition: "waiting",
    });
  });

  it("counts accepted frames, excludes stale results, and retains per-run totals", () => {
    const stats = createLiveWaveformStats(0);
    stats.record(100, "frame");
    stats.record(200, "busy");
    stats.record(450, "discarded");
    stats.record(700, "frame");
    stats.record(1000, "busy");

    expect(stats.status(1000)).toEqual({
      fps: 2, pollsPerSecond: 5, busyCount: 2, acquisition: "capturing",
    });
    expect(stats.totals()).toEqual({ frames: 2, polls: 5, busy: 2 });
  });

  it("waits after one second without a frame and resumes as soon as a frame arrives", () => {
    const stats = createLiveWaveformStats(0);
    stats.record(40, "frame");
    stats.record(1000, "busy");
    expect(stats.status(1000)).toMatchObject({ fps: 1, acquisition: "capturing" });

    stats.record(1040, "busy");
    expect(stats.status(1040)).toMatchObject({ fps: 0, acquisition: "waiting" });

    stats.record(1080, "frame");
    expect(stats.status(1080)).toMatchObject({ fps: 1 / 1.04, acquisition: "capturing" });
    stats.record(1120, "busy");
    expect(stats.status(1120)).toMatchObject({ fps: 1 / 1.08, acquisition: "intermittent" });
  });

  it("uses device replies for the intermittent threshold and hysteresis", () => {
    const stats = createLiveWaveformStats(0);
    stats.record(100, "frame");
    stats.record(200, "busy");
    stats.record(300, "busy");
    stats.record(325, "discarded");
    expect(stats.status(325).acquisition).toBe("capturing");

    stats.record(400, "busy");
    expect(stats.status(400).acquisition).toBe("intermittent");

    stats.record(450, "busy");
    stats.record(500, "busy");
    stats.record(550, "busy");
    stats.record(600, "frame");
    stats.record(650, "frame");
    expect(stats.status(650).acquisition).toBe("intermittent");

    stats.record(700, "frame");
    expect(stats.status(700).acquisition).toBe("capturing");
    stats.record(750, "busy");
    expect(stats.status(750).acquisition).toBe("capturing");
  });

  it.each([
    { frames: 44, polls: 465, durationMs: 17_000, acquisition: "intermittent" },
    { frames: 57, polls: 128, durationMs: 5000, acquisition: "capturing" },
  ])("shows $acquisition for $frames frames in $polls polls", ({ frames, polls, durationMs, acquisition }) => {
    const stats = createLiveWaveformStats(0);
    for (let poll = 1; poll <= polls; poll++) {
      const newFrame = Math.floor(poll * frames / polls) > Math.floor((poll - 1) * frames / polls);
      const time = poll * durationMs / polls;
      stats.record(time, newFrame ? "frame" : "busy");
      if (poll % 5 === 0) stats.status(time);
    }

    const status = stats.status(durationMs);
    expect(status.acquisition).toBe(acquisition);
    expect(status.fps).toBeCloseTo(frames * 1000 / durationMs, 0);
    expect(status.pollsPerSecond).toBeCloseTo(polls * 1000 / durationMs, 0);
    expect(stats.totals()).toEqual({ frames, polls, busy: polls - frames });
  });

  it.each([600, 2000])("uses elapsed time for %i ms transfers", (transferMs) => {
    const stats = createLiveWaveformStats(0);
    for (let poll = 1; poll <= 8; poll++) {
      const now = poll * transferMs;
      stats.record(now, "frame");
      const status = stats.status(now);
      if (now >= 1000) {
        expect(status.fps).toBeCloseTo(1000 / transferMs);
        expect(status.pollsPerSecond).toBeCloseTo(1000 / transferMs);
      }
    }
  });

  it("starts a fresh rate window at a mode change without resetting the stop totals", () => {
    const stats = createLiveWaveformStats(0);
    stats.record(1000, "frame");
    stats.resetWindow(1000);
    stats.record(1020, "discarded");
    expect(stats.status(1020)).toMatchObject({ fps: null, acquisition: "starting" });
    stats.record(1040, "busy");
    expect(stats.status(1040)).toMatchObject({ fps: null, acquisition: "starting" });
    stats.record(2000, "busy");
    expect(stats.status(2000)).toMatchObject({ fps: 0, acquisition: "waiting" });
    expect(stats.totals()).toEqual({ frames: 1, polls: 4, busy: 2 });
  });
});
