const RATE_WINDOW_MS = 1000;
const MIN_INTERMITTENT_REPLIES = 4;
const INTERMITTENT_ENTER_BUSY_SHARE = 0.75;
const INTERMITTENT_EXIT_BUSY_SHARE = 0.65;

export type LiveWaveformOutcome = "frame" | "busy" | "discarded";

export interface LiveWaveformStatus {
  fps: number | null;
  pollsPerSecond: number | null;
  busyCount: number;
  acquisition: "starting" | "capturing" | "intermittent" | "waiting";
}

export const LIVE_ACQUISITION_LABELS: Record<LiveWaveformStatus["acquisition"], string> = {
  starting: "Requesting waveform",
  capturing: "Acquiring",
  intermittent: "Intermittent",
  waiting: "Waiting for trigger",
};

export function createLiveWaveformStats(startedAt: number) {
  const recent: { time: number; outcome: LiveWaveformOutcome }[] = [];
  let modeStartedAt = startedAt;
  let windowBaseline = startedAt;
  let polls = 0;
  let frames = 0;
  let busy = 0;
  let lastFrameAt: number | null = null;
  let lastDeviceOutcome: "frame" | "busy" | null = null;
  let intermittent = false;

  return {
    resetWindow(time: number): void {
      recent.length = 0;
      lastFrameAt = null;
      lastDeviceOutcome = null;
      intermittent = false;
      modeStartedAt = time;
      windowBaseline = time;
    },
    record(time: number, outcome: LiveWaveformOutcome): void {
      polls++;
      recent.push({ time, outcome });
      if (outcome === "discarded") return;
      lastDeviceOutcome = outcome;
      if (outcome === "frame") {
        frames++;
        lastFrameAt = time;
      } else {
        busy++;
      }
    },
    status(now: number): LiveWaveformStatus {
      // Measure from an actual poll boundary so slow transfers use their full duration.
      while (recent.length && recent[0]!.time <= now - RATE_WINDOW_MS) {
        windowBaseline = recent.shift()!.time;
      }
      const recentFrames = recent.filter(({ outcome }) => outcome === "frame").length;
      const elapsedSeconds = (now - windowBaseline) / 1000;
      const windowReady = elapsedSeconds >= 1;
      const waiting = lastDeviceOutcome === "busy" &&
        now - (lastFrameAt ?? modeStartedAt) >= RATE_WINDOW_MS;
      const recentBusy = recent.filter(({ outcome }) => outcome === "busy").length;
      const deviceReplies = recentFrames + recentBusy;
      intermittent = !waiting && lastFrameAt !== null && deviceReplies >= MIN_INTERMITTENT_REPLIES &&
        recentBusy / deviceReplies >= (intermittent ? INTERMITTENT_EXIT_BUSY_SHARE : INTERMITTENT_ENTER_BUSY_SHARE);
      let acquisition: LiveWaveformStatus["acquisition"] = "capturing";
      if (waiting) acquisition = "waiting";
      else if (lastFrameAt === null) acquisition = "starting";
      else if (intermittent) acquisition = "intermittent";
      return {
        fps: windowReady ? recentFrames / elapsedSeconds : waiting ? 0 : null,
        pollsPerSecond: windowReady ? recent.length / elapsedSeconds : null,
        busyCount: busy,
        acquisition,
      };
    },
    totals: () => ({ polls, frames, busy }),
  };
}
