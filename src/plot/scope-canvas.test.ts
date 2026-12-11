import { describe, expect, it } from "vitest";
import { DEFAULT_MANUAL_SCALE, captureFromAscii, resolveCaptureScale } from "../model/capture.ts";
import { formatVolts } from "../parsers/units.ts";
import { axisToScreen, UNIT_VIEW } from "./decimate.ts";
import {
  CANVAS_FONT_SCALE_MAX,
  CANVAS_FONT_SCALE_MIN,
  computeFftPlotRect,
  computePlotRect,
  computeXyPlotRect,
  gridPxToUnitY,
  normalizeCanvasFontScale,
  renderScopeCanvas,
  shiftViewY,
  unitYToGridPx,
} from "./scope-canvas.ts";

it("labels CH2-only Y cursors with the displayed CH2 axis calibration", () => {
  const capture = captureFromAscii({ ch1: Uint8Array.of(), ch2: Uint8Array.of(120, 140) }, Uint8Array.of());
  capture.ch1 = null;
  capture.ch2!.calibration = { zeroCode: 120, voltsPerCode: 0.1 };
  capture.timing = { startS: 0, stepS: 0.001 };
  const scale = resolveCaptureScale(capture, { ...DEFAULT_MANUAL_SCALE, vPerDivCh1: 0.1, vOffCh1: -4 });
  const labels: { text: string; x: number; y: number }[] = [];
  const ctx = new Proxy({
    fillText: (text: string, x: number, y: number) => labels.push({ text, x, y }),
    measureText: (text: string) => ({ width: text.length * 6 }),
  }, {
    get(target, key) { return Reflect.get(target, key) ?? (() => {}); },
  }) as unknown as CanvasRenderingContext2D;
  const rect = renderScopeCanvas(ctx, 800, 600, {
    capture,
    scale,
    view: UNIT_VIEW,
    viewMode: "line",
    showCh1: true,
    showCh2: true,
    showScales: true,
    showDeviceX: false,
    showDeviceY: false,
    useVisibleSlice: false,
    cursors: { xEnabled: false, yEnabled: true, x1: 0, x2: 1, y1: 0.25, y2: 0.75 },
  });
  expect(labels.filter(({ x }) => x === rect.left - 6)).toEqual([]);
  for (const [label, y, volts] of [["Y1", 0.25, 5.8], ["Y2", 0.75, -4.2]] as const) {
    const text = formatVolts(volts);
    expect(labels).toContainEqual({ text, x: rect.right + 6, y: rect.top + y * rect.height });
    expect(labels).toContainEqual(expect.objectContaining({ text: `${label} ${text}` }));
  }
  expect(labels).toContainEqual(expect.objectContaining({ text: `Y  ΔV2 ${formatVolts(10)}` }));
});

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

  it("maps grid pixels (-100..+100) to unit Y (1..0) and clamps round-trips", () => {
    expect(gridPxToUnitY(100)).toBeCloseTo(0, 6);
    expect(gridPxToUnitY(0)).toBeCloseTo(0.5, 6);
    expect(gridPxToUnitY(-100)).toBeCloseTo(1, 6);
    expect(unitYToGridPx(0)).toBe(100);
    expect(unitYToGridPx(0.5)).toBe(0);
    expect(unitYToGridPx(1)).toBe(-100);
    expect(unitYToGridPx(-0.5)).toBe(100);
    expect(unitYToGridPx(1.5)).toBe(-100);
  });

  it("shifts trace Y view upward for positive local pixel offsets to stay aligned with ground flags", () => {
    expect(shiftViewY(UNIT_VIEW, 0)).toBe(UNIT_VIEW);
    const upOneDiv = shiftViewY(UNIT_VIEW, 25);
    expect(axisToScreen(upOneDiv.y, 0.5)).toBeCloseTo(gridPxToUnitY(25), 6);
    const downTwoDivs = shiftViewY(UNIT_VIEW, -50);
    expect(axisToScreen(downTwoDivs.y, 0.5)).toBeCloseTo(gridPxToUnitY(-50), 6);
  });
});
