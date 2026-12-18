import { describe, expect, it, vi } from "vitest";
import { DEFAULT_MANUAL_SCALE, captureFromAscii, resolveCaptureScale } from "../model/capture.ts";
import { computeCaptureFft, DEFAULT_FFT_CONFIG } from "../dsp/fft.ts";
import { extractXyData } from "../dsp/xy.ts";
import { formatVolts } from "../parsers/units.ts";
import { axisToScreen, UNIT_VIEW } from "./decimate.ts";
import {
  CANVAS_FONT_SCALE_MAX,
  CANVAS_FONT_SCALE_MIN,
  computeFftPlotRect,
  computePlotRect,
  computeXyPlotRect,
  gridPxToUnitY,
  isChannelDensityEligible,
  normalizeCanvasFontScale,
  renderFftCanvas,
  renderScopeCanvas,
  renderXyCanvas,
  shiftViewY,
  unitYToGridPx,
} from "./scope-canvas.ts";

it("uses the effective slice length independently for each raw channel", () => {
  const capture = captureFromAscii({ ch1: new Uint8Array(24), ch2: new Uint8Array(15) }, Uint8Array.of());
  capture.visibleRange = { start: 8, end: 16 };
  expect(isChannelDensityEligible(capture, capture.ch1, true, UNIT_VIEW.x, 2, "auto")).toBe(true);
  expect(isChannelDensityEligible(capture, capture.ch2, true, UNIT_VIEW.x, 2, "auto")).toBe(false);
  expect(isChannelDensityEligible(capture, capture.ch2, false, UNIT_VIEW.x, 2, "auto")).toBe(true);
  const envelope = { kind: "envelope", min: new Uint8Array(24), max: new Uint8Array(24) } as const;
  expect(isChannelDensityEligible(capture, envelope, false, UNIT_VIEW.x, 2)).toBe(false);
});

it("uses the chosen bin count for the Line fallback through zoom and resize", () => {
  const capture = captureFromAscii({ ch1: new Uint8Array(6144), ch2: null }, Uint8Array.of());
  const half = { lo: 0.25, hi: 0.75 };
  for (const width of [400, 3500]) {
    expect(isChannelDensityEligible(capture, capture.ch1, false, half, width)).toBe(true);
    expect(isChannelDensityEligible(capture, capture.ch1, false, half, width, 128)).toBe(false);
    expect(isChannelDensityEligible(capture, capture.ch1, false, UNIT_VIEW.x, width, 128)).toBe(true);
    expect(isChannelDensityEligible(capture, capture.ch1, false, half, width, "auto")).toBe(width === 400);
  }
});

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

describe("trigger time indicator and timeZeroMode", () => {
  it("draws top-edge T marker and t=0 at trigger by default, and off-screen arrow when zoomed away", () => {
    const capture = captureFromAscii({ ch1: new Uint8Array(101).fill(127), ch2: null }, Uint8Array.of());
    capture.triggerSample = 50;
    capture.timing = { startS: 0, stepS: 0.0001 }; // 10 ms total span
    const scale = resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE);

    const drawLabels = (view: typeof UNIT_VIEW, timeZeroMode: "trigger" | "start") => {
      const labels: string[] = [];
      const ctx = new Proxy({
        fillText: (text: string) => labels.push(text),
        measureText: (text: string) => ({ width: text.length * 6 }),
      }, {
        get(target, key) { return Reflect.get(target, key) ?? (() => {}); },
      }) as unknown as CanvasRenderingContext2D;
      renderScopeCanvas(ctx, 800, 600, {
        capture,
        scale,
        view,
        viewMode: "line",
        showCh1: true,
        showCh2: false,
        showScales: true,
        showDeviceX: false,
        showDeviceY: false,
        useVisibleSlice: false,
        timeZeroMode,
        cursors: { xEnabled: false, yEnabled: false, x1: 0, x2: 1, y1: 0.25, y2: 0.75 },
      });
      return labels;
    };

    const trigLabels = drawLabels(UNIT_VIEW, "trigger");
    expect(trigLabels).toContain("T");
    expect(trigLabels).toContain("0.00s");
    expect(trigLabels).toContain("-5.00ms");

    const startLabels = drawLabels(UNIT_VIEW, "start");
    expect(startLabels).toContain("T");
    expect(startLabels).not.toContain("-5.00ms");

    const offLeftLabels = drawLabels({ x: { lo: 0.6, hi: 0.9 }, y: { lo: 0, hi: 1 } }, "trigger");
    expect(offLeftLabels).toContain("◀ T");

    const offRightLabels = drawLabels({ x: { lo: 0.1, hi: 0.4 }, y: { lo: 0, hi: 1 } }, "trigger");
    expect(offRightLabels).toContain("T ▶");
  });
});

describe("hover probe readout", () => {
  const makeLabelCtx = () => {
    const labels: string[] = [];
    const ctx = new Proxy({
      fillText: (text: string) => labels.push(text),
      measureText: (text: string) => ({ width: text.length * 6 }),
    }, {
      get(target, key) { return Reflect.get(target, key) ?? (() => {}); },
    }) as unknown as CanvasRenderingContext2D;
    return { ctx, labels };
  };

  it("renders Y-T hover probe for raw and envelope traces only when hoverProbe is set", () => {
    const capture = captureFromAscii({
      ch1: new Uint8Array(101).fill(102), // +1V at 1V/div
      ch2: new Uint8Array(101).fill(152), // -1V at 1V/div
    }, Uint8Array.of());
    capture.timing = { startS: 0, stepS: 0.0001 };
    const scale = { ...resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE), vPerDivCh1: 1, vPerDivCh2: 1, vOffCh1: 0, vOffCh2: 0 };

    const withoutProbe = makeLabelCtx();
    renderScopeCanvas(withoutProbe.ctx, 800, 600, {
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
      cursors: { xEnabled: false, yEnabled: false, x1: 0, x2: 1, y1: 0.25, y2: 0.75 },
      hoverProbe: null,
    });
    expect(withoutProbe.labels.some((l) => l.startsWith("t "))).toBe(false);

    const withProbe = makeLabelCtx();
    renderScopeCanvas(withProbe.ctx, 800, 600, {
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
      cursors: { xEnabled: false, yEnabled: false, x1: 0, x2: 1, y1: 0.25, y2: 0.75 },
      hoverProbe: { sx: 0.5, sy: 0.5 },
    });
    expect(withProbe.labels).toContain("t 5.00ms");
    expect(withProbe.labels).toContain("CH1");
    expect(withProbe.labels).toContain("CH2");
    expect(withProbe.labels).toContain(formatVolts(1));
    expect(withProbe.labels).toContain(formatVolts(-1));

    // Envelope channel shows min … max range
    capture.ch1 = { kind: "envelope", min: new Uint8Array(101).fill(77), max: new Uint8Array(101).fill(177) };
    const envProbe = makeLabelCtx();
    renderScopeCanvas(envProbe.ctx, 800, 600, {
      capture,
      scale,
      view: UNIT_VIEW,
      viewMode: "line",
      showCh1: true,
      showCh2: false,
      showScales: true,
      showDeviceX: false,
      showDeviceY: false,
      useVisibleSlice: false,
      cursors: { xEnabled: false, yEnabled: false, x1: 0, x2: 1, y1: 0.25, y2: 0.75 },
      hoverProbe: { sx: 0.5, sy: 0.5 },
    });
    expect(envProbe.labels).toContain(`${formatVolts(-2)} … ${formatVolts(2)}`);
  });

  it("renders XY and FFT hover probe readouts when hoverProbe is provided", () => {
    const capture = captureFromAscii({
      ch1: Uint8Array.from({ length: 64 }, (_, i) => 127 + Math.round(40 * Math.sin(i * 0.2))),
      ch2: Uint8Array.from({ length: 64 }, (_, i) => 127 + Math.round(40 * Math.cos(i * 0.2))),
    }, Uint8Array.of());
    capture.timing = { startS: 0, stepS: 1e-6 };
    const scale = { ...resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE), vPerDivCh1: 1, vPerDivCh2: 1, vOffCh1: 0, vOffCh2: 0 };

    const xyProbe = makeLabelCtx();
    renderXyCanvas(xyProbe.ctx, 800, 600, {
      capture,
      scale,
      xyData: extractXyData(capture, scale, false),
      view: UNIT_VIEW,
      viewMode: "line",
      showScales: true,
      useVisibleSlice: false,
      cursors: { xEnabled: false, yEnabled: false, x1: 0.25, x2: 0.75, y1: 0.25, y2: 0.75 },
      hoverProbe: { sx: 0.5, sy: 0.5 },
    });
    expect(xyProbe.labels).toContain("CH1 (X)");
    expect(xyProbe.labels).toContain("CH2 (Y)");

    const fftResult = computeCaptureFft(capture, scale, DEFAULT_FFT_CONFIG, false);
    const fftProbe = makeLabelCtx();
    renderFftCanvas(fftProbe.ctx, 800, 600, {
      capture,
      scale,
      fftConfig: DEFAULT_FFT_CONFIG,
      fftResult,
      view: UNIT_VIEW,
      showCh1: true,
      showCh2: true,
      showScales: true,
      useVisibleSlice: false,
      cursors: { xEnabled: false, yEnabled: false, x1: 0.25, x2: 0.75, y1: 0.25, y2: 0.75 },
      hoverProbe: { sx: 0.5, sy: 0.5 },
    });
    expect(fftProbe.labels.some((l) => l.startsWith("f "))).toBe(true);
    expect(fftProbe.labels).toContain("CH1");
    expect(fftProbe.labels).toContain("CH2");
  });

  it("shows active Density Centre value and snaps dot to Centre line, or min…max when Centre is off", () => {
    const offscreen = {
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: vi.fn(),
    };
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => offscreen }) });
    try {
      // 9600 samples => 100 samples/bin when densityXResolution = 8 (96 bins)
      // Put 90% of samples at 77 (+2V) and 10% at 177 (-2V) so median/mode = +2V while average = +1.6V
      const samples = Uint8Array.from({ length: 9600 }, (_, i) => (i % 10 === 0 ? 177 : 77));
      const capture = captureFromAscii({ ch1: samples, ch2: null }, Uint8Array.of());
      capture.timing = { startS: 0, stepS: 1e-6 };
      const scale = { ...resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE), vPerDivCh1: 1, vOffCh1: 0 };

      const runDensity = (densityCenter: "median" | "average" | "mode" | "off") => {
        const labels: string[] = [];
        const arcYs: number[] = [];
        const ctx = new Proxy({
          fillText: (text: string) => labels.push(text),
          measureText: (text: string) => ({ width: text.length * 6 }),
          getTransform: () => ({ a: 1 }),
          arc: (_x: number, y: number) => arcYs.push(y),
        }, {
          get(target, key) { return Reflect.get(target, key) ?? (() => {}); },
        }) as unknown as CanvasRenderingContext2D;
        const rect = renderScopeCanvas(ctx, 800, 600, {
          capture,
          scale,
          view: UNIT_VIEW,
          viewMode: "line",
          ytDensity: true,
          densityCenter,
          densityXResolution: 8,
          showCh1: true,
          showCh2: false,
          showScales: true,
          showDeviceX: false,
          showDeviceY: false,
          useVisibleSlice: false,
          cursors: { xEnabled: false, yEnabled: false, x1: 0, x2: 1, y1: 0.25, y2: 0.75 },
          hoverProbe: { sx: 0.5, sy: 0.5 },
        });
        return { labels, arcYs, rect };
      };

      const med = runDensity("median");
      expect(med.labels).toContain("CH1 (med)");
      expect(med.labels).toContain(formatVolts(2));

      const avg = runDensity("average");
      expect(avg.labels).toContain("CH1 (avg)");
      expect(avg.labels).toContain(formatVolts(1.6));

      const mode = runDensity("mode");
      expect(mode.labels).toContain("CH1 (mode)");
      expect(mode.labels).toContain(formatVolts(2));

      const off = runDensity("off");
      expect(off.labels).toContain("CH1");
      expect(off.labels).toContain(`${formatVolts(-2)} … ${formatVolts(2)}`);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
