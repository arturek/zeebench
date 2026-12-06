import { describe, expect, it } from "vitest";
import {
  CANVAS_FONT_SCALE_MAX,
  CANVAS_FONT_SCALE_MIN,
  computeFftPlotRect,
  computePlotRect,
  computeXyPlotRect,
  normalizeCanvasFontScale,
} from "./scope-canvas.ts";

describe("canvas font scaling and plot margins", () => {
  it("normalizes and clamps canvasFontScale safely", () => {
    expect(normalizeCanvasFontScale(undefined)).toBe(1);
    expect(normalizeCanvasFontScale(Number.NaN)).toBe(1);
    expect(normalizeCanvasFontScale("1.5")).toBe(1);
    expect(normalizeCanvasFontScale(0.2)).toBe(CANVAS_FONT_SCALE_MIN);
    expect(normalizeCanvasFontScale(5)).toBe(CANVAS_FONT_SCALE_MAX);
    expect(normalizeCanvasFontScale(1.3)).toBe(1.3);
  });

  it("scales Y-T, XY, and FFT axis margins proportionally when scales are visible", () => {
    const yt1 = computePlotRect(1200, 600, true, 1);
    const yt15 = computePlotRect(1200, 600, true, 1.5);
    expect(yt15.left).toBeGreaterThan(yt1.left);
    expect(yt15.bottom).toBeLessThan(yt1.bottom);
    expect(yt15.right).toBeLessThan(yt1.right);

    const ytNoScale1 = computePlotRect(1200, 600, false, 1);
    const ytNoScale15 = computePlotRect(1200, 600, false, 1.5);
    expect(ytNoScale15.left).toBe(ytNoScale1.left);

    const xy1 = computeXyPlotRect(900, 700, true, 1);
    const xy15 = computeXyPlotRect(900, 700, true, 1.5);
    expect(xy15.width).toBe(xy15.height);
    expect(xy15.width).toBeLessThan(xy1.width);

    const fft1 = computeFftPlotRect(1200, 600, true, 1);
    const fft15 = computeFftPlotRect(1200, 600, true, 1.5);
    expect(fft15.left).toBeGreaterThan(fft1.left);
    expect(fft15.bottom).toBeLessThan(fft1.bottom);
  });
});
