import { afterEach, expect, it, vi } from "vitest";
import { UNIT_VIEW } from "./decimate.ts";
import { drawSampleDensity } from "./density-canvas.ts";
import type { DensityCenter } from "./sample-density.ts";

afterEach(() => vi.unstubAllGlobals());

function traceCenter(bins: number[][], width: number, height: number, center: DensityCenter = "median", left = 0, top = 0) {
  const offscreen = {
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: vi.fn(),
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => offscreen }) });
  const strokes: number[] = [];
  const ctx = {
    getTransform: () => ({ a: 1 }),
    save: vi.fn(), restore: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn(),
    beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    lineWidth: 1,
    stroke() { strokes.push(this.lineWidth); },
  };
  const rect = { left, top, right: left + width, bottom: top + height, width, height };
  drawSampleDensity(ctx as unknown as CanvasRenderingContext2D, 1, rect, Uint8Array.from(bins.flat()),
    UNIT_VIEW, [255, 240, 0], { bins: bins.length, center, areas: true }, "dark");
  return { ctx, strokes };
}

it.each(["median", "average", "mode"] as const)("joins %s across wide bins even when a step exceeds four display rows", (center) => {
  const bins = [[123, 124, 124, 127], [125, 127, 127, 129], [127, 128, 128, 130]];
  const narrow = traceCenter(bins, 3, 200, center);
  const wide = traceCenter(bins, 15, 1800, center);
  expect(narrow.ctx.moveTo).toHaveBeenCalledTimes(1);
  expect(wide.ctx.moveTo).toHaveBeenCalledTimes(1);
  expect(wide.ctx.lineTo).toHaveBeenCalledWith(7.5, 900.5);
  expect(wide.strokes).toHaveLength(2);
  expect(wide.strokes[0]).toBeGreaterThan(wide.strokes[1]!);
  expect(wide.strokes[1]).toBeGreaterThan(narrow.strokes[1]!);
});

it("clips the raster and the overhanging first-bin spike to the plot before drawing either", () => {
  const { ctx } = traceCenter([[67, 127, 127, 127], [127, 127, 127, 127]], 2, 200, "off", 64, 16);
  expect(ctx.rect).toHaveBeenCalledWith(64, 16, 2, 200);
  expect(ctx.fillRect).toHaveBeenCalledWith(63, 56, 3, 1);
  expect(ctx.rect).toHaveBeenCalledBefore(ctx.clip);
  expect(ctx.clip).toHaveBeenCalledBefore(ctx.drawImage);
  expect(ctx.clip).toHaveBeenCalledBefore(ctx.fillRect);
  expect(ctx.fillRect).toHaveBeenCalledBefore(ctx.restore);
});

it("rechecks spike spacing when resizing a cached bitmap without changing the bin count", () => {
  const putImageData = vi.fn();
  const offscreen = {
    createImageData: (width: number, height: number) => ({
      width, height, data: new Uint8ClampedArray(width * height * 4),
    }),
    putImageData,
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => offscreen }) });
  const fillRect = vi.fn();
  const ctx = new Proxy({ fillRect, getTransform: () => ({ a: 2 }) }, {
    get(target, key) { return Reflect.get(target, key) ?? (() => {}); },
  }) as unknown as CanvasRenderingContext2D;
  const samples = new Uint8Array(384).fill(127);
  samples[0] = samples[8] = 67;
  const draw = (width: number) => {
    fillRect.mockClear();
    drawSampleDensity(ctx, 1, { left: 0, top: 0, right: width, bottom: 200, width, height: 200 },
      samples, UNIT_VIEW, [255, 240, 0], { bins: 96, center: "off", areas: true }, "dark");
    return fillRect.mock.calls.length;
  };
  expect(draw(96)).toBe(0);
  expect(draw(192)).toBe(2);
  expect(draw(96)).toBe(0);
  expect(putImageData).toHaveBeenCalledOnce();
});

it("keeps opposite PWM rails separate and clips the centre outline to a single row on each rail", () => {
  const { ctx } = traceCenter([[67, 67, 67, 187], [67, 187, 187, 187]], 16, 200);
  expect(ctx.moveTo.mock.calls).toEqual([[0, 40.5], [8, 160.5]]);
  expect(ctx.rect.mock.calls).toEqual([[0, 0, 16, 200], [0, 40, 8, 1], [8, 160, 8, 1]]);
  expect(ctx.clip).toHaveBeenCalledTimes(2);
});

it("breaks at missing centres and draws no centre for Off", () => {
  const bins = [[127, 127, 127, 127], [67, 67, 187, 187], [127, 127, 127, 127]];
  expect(traceCenter(bins, 12, 200).ctx.moveTo).toHaveBeenCalledTimes(2);
  expect(traceCenter(bins, 12, 200, "off").strokes).toEqual([]);
});

it("reuses each channel's raster for cursor redraws and refreshes it for new samples and view changes", () => {
  const putImageData = vi.fn();
  const offscreen = {
    createImageData: (width: number, height: number) => ({
      width, height, data: new Uint8ClampedArray(width * height * 4),
    }),
    putImageData,
  };
  const createElement = vi.fn(() => ({ getContext: () => offscreen }));
  vi.stubGlobal("document", { createElement });
  const ctx = new Proxy({}, { get: (_, key) => key === "getTransform" ? () => ({ a: 1 }) : () => {} }) as CanvasRenderingContext2D;
  const rect = { left: 0, top: 0, right: 40, bottom: 200, width: 40, height: 200 };
  const raw = new Uint8Array(800).fill(127);
  raw.fill(187, 400);
  const draw = (channel: 1 | 2, samples: Uint8Array, view = UNIT_VIEW, center: DensityCenter = "median", red = 255) =>
    drawSampleDensity(ctx, channel, rect, samples, view, [red, 0, 0], { bins: 40, center, areas: true }, "dark");

  draw(1, raw.subarray(0, 400));
  draw(2, raw);
  draw(1, raw.subarray(0, 400));
  draw(2, raw);
  expect(putImageData).toHaveBeenCalledTimes(2);
  expect(putImageData.mock.calls[0]![0].data[(100 * rect.width) * 4 + 3]).toBeGreaterThan(0);

  draw(1, raw.subarray(400));
  const changed = putImageData.mock.calls[2]![0].data;
  expect(changed[(100 * rect.width) * 4 + 3]).toBe(0);
  expect(changed[(160 * rect.width) * 4 + 3]).toBeGreaterThan(0);
  const next = raw.slice(400);
  draw(1, next);
  const panned = { ...UNIT_VIEW, x: { lo: 0.1, hi: 0.9 } };
  draw(1, next, panned);
  const shifted = { ...panned, y: { lo: 0.1, hi: 1.1 } };
  draw(1, next, shifted);
  draw(1, next, shifted, "off");
  draw(1, next, shifted, "off", 64);
  expect(putImageData).toHaveBeenCalledTimes(8);
  const toggle = (areas: boolean) =>
    drawSampleDensity(ctx, 1, rect, next, shifted, [64, 0, 0], { bins: 40, center: "off", areas }, "dark");
  toggle(false);
  toggle(false);
  expect(putImageData).toHaveBeenCalledTimes(9);
  toggle(true);
  expect(putImageData).toHaveBeenCalledTimes(10);
  const resize = (width: number, bins: number) => drawSampleDensity(
    ctx, 1, { ...rect, width, right: width }, next, shifted, [64, 0, 0], { bins, center: "off", areas: true }, "dark",
  );
  resize(80, 40);
  expect(putImageData).toHaveBeenCalledTimes(10);
  resize(80, 80);
  resize(80, 96);
  expect(putImageData).toHaveBeenCalledTimes(12);
  expect(createElement).toHaveBeenCalledTimes(2);
});
