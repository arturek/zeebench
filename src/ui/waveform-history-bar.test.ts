import { describe, expect, it } from "vitest";
import type { CaptureItem } from "../model/capture.ts";
import {
  INLINE_HISTORY_MIN_PX,
  INLINE_HISTORY_REVIEW_MIN_PX,
  formatHistoryToggleLabel,
  shouldInlineWaveformHistory,
} from "./WaveformHistoryBar.tsx";

function makeFrame(id: string): CaptureItem {
  return { id } as CaptureItem;
}

describe("WaveformHistoryBar layout helpers", () => {
  it("checks available width against inline thresholds", () => {
    expect(shouldInlineWaveformHistory(INLINE_HISTORY_MIN_PX - 1, false)).toBe(false);
    expect(shouldInlineWaveformHistory(INLINE_HISTORY_MIN_PX, false)).toBe(true);
    expect(shouldInlineWaveformHistory(INLINE_HISTORY_REVIEW_MIN_PX - 1, true)).toBe(false);
    expect(shouldInlineWaveformHistory(INLINE_HISTORY_REVIEW_MIN_PX, true)).toBe(true);
  });

  it("formats collapsed toggle label for live, indexed review, and held frames", () => {
    const f1 = makeFrame("f1");
    const f2 = makeFrame("f2");
    const f3 = makeFrame("f3");
    const held = makeFrame("held");

    expect(formatHistoryToggleLabel([f1, f2, f3], null)).toBe("History (3)");
    expect(formatHistoryToggleLabel([f1, f2, f3], f2)).toBe("History (2/3)");
    expect(formatHistoryToggleLabel([f1, f2, f3], held)).toBe("History (held)");
  });
});
