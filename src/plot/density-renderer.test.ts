import { afterEach, expect, it, vi } from "vitest";
import { captureFromAscii, DEFAULT_MANUAL_SCALE, resolveCaptureScale } from "../model/capture.ts";
import { UNIT_VIEW } from "./decimate.ts";
import { DensityRenderer, drawDensityImage, type DensityBitmaps, type DensityFrame, type DensityJob } from "./density-renderer.ts";
import { renderScopeCanvas } from "./scope-canvas.ts";

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const jobs: DensityJob[] = [];
  const worker = {
    postMessage(job: DensityJob, transfer: ArrayBuffer[]) {
      jobs.push(structuredClone(job, { transfer }));
    },
    terminate: vi.fn(),
    onmessage: (_: { data: DensityBitmaps }) => {},
    onerror: () => {},
  };
  vi.stubGlobal("OffscreenCanvas", class {});
  vi.stubGlobal("Worker", class { constructor() { return worker; } });
  const redraw = vi.fn();
  const renderer = new DensityRenderer(redraw);
  const samples = new Uint8Array(60000).fill(127);
  const frame = (lo = 0, hi = 1): DensityFrame => ({
    left: 64, top: 16, right: 1064, bottom: 516, width: 1000, height: 500,
    dpr: 2, theme: "dark", bins: 768, areas: true, center: "median",
    traces: [{ channel: 1, samples: samples.subarray(0), rgb: [220, 200, 0],
      view: { ...UNIT_VIEW, x: { lo, hi } } }],
  });
  const finishLayers = () => {
    const data: DensityBitmaps = {};
    for (const { channel } of jobs.at(-1)!.traces) {
      data[channel] = { width: 2128, height: 1032, close: vi.fn() } as unknown as ImageBitmap;
    }
    worker.onmessage({ data });
    return data;
  };
  const finish = () => finishLayers()[1]!;
  return { jobs, renderer, frame, finish, finishLayers, redraw, worker };
}

it("refreshes the projected image during zoom and queues only the newest view", () => {
  const { renderer, frame, jobs, finish, redraw } = setup();
  const original = frame();
  expect(renderer.request(original)).toBeNull();
  renderer.request(frame(0.1));
  renderer.request(frame(0.2));
  renderer.request(frame(0.3));
  expect(jobs).toHaveLength(1);
  expect(jobs[0]!.traces[0]!.samples?.length).toBe(60000);
  expect(original.traces[0]!.samples.length).toBe(60000);
  redraw.mockImplementation(() => renderer.request(frame(0.3)));
  const intermediate = finish();
  expect(intermediate.close).not.toHaveBeenCalled();
  expect(redraw).toHaveBeenCalledOnce();
  expect(redraw.mock.results[0]!.value[1]).toMatchObject({ bitmap: intermediate, source: original });
  expect(jobs).toHaveLength(2);
  expect(jobs[1]!.traces[0]!.view.x.lo).toBe(0.3);
  expect(jobs[1]!.traces[0]!.samples).toBeUndefined();
  const bitmap = finish();
  expect(intermediate.close).toHaveBeenCalledOnce();
  expect(redraw).toHaveBeenCalledTimes(2);
  expect(renderer.request(frame(0.3))?.[1]?.bitmap).toBe(bitmap);
  expect(jobs).toHaveLength(2);
  renderer.request(frame(0.4));
  renderer.request(frame(0.3));
  expect(finish().close).toHaveBeenCalledOnce();
  expect(jobs).toHaveLength(3);
  expect(bitmap.close).not.toHaveBeenCalled();
  renderer.dispose();
  expect(bitmap.close).toHaveBeenCalledOnce();
});

it("follows a sustained pan as the initial view moves completely off screen", () => {
  const { renderer, frame, finish, jobs, redraw } = setup();
  renderer.request(frame(0, 0.4));
  const initial = finish();
  renderer.request(frame(0.25, 0.65));
  expect(renderer.request(frame(0.5, 0.9))).toBeNull();
  const middle = finish();
  expect(initial.close).toHaveBeenCalledOnce();
  expect(renderer.request(frame(0.5, 0.9))?.[1]?.bitmap).toBe(middle);
  renderer.request(frame(0.6, 1));
  const later = finish();
  expect(middle.close).toHaveBeenCalledOnce();
  expect(renderer.request(frame(0.6, 1))?.[1]?.bitmap).toBe(later);
  expect(jobs).toHaveLength(4);
  expect(redraw).toHaveBeenCalledTimes(3);
});

it("discards superseded captures, styles and disjoint views without redrawing", () => {
  const { renderer, frame, finish, jobs, redraw } = setup();
  const original = frame(0, 0.4);
  const replacement = frame(0, 0.4);
  replacement.traces[0]!.samples = replacement.traces[0]!.samples.slice();
  renderer.request(original);
  renderer.request(replacement);
  expect(finish().close).toHaveBeenCalledOnce();
  renderer.request({ ...replacement, areas: false });
  expect(finish().close).toHaveBeenCalledOnce();
  const moved = { ...replacement, areas: false, traces: [
    { ...replacement.traces[0]!, view: frame(0.6, 1).traces[0]!.view },
  ] };
  renderer.request(moved);
  expect(finish().close).toHaveBeenCalledOnce();
  expect(redraw).not.toHaveBeenCalled();
  expect(jobs).toHaveLength(4);
  expect(finish().close).not.toHaveBeenCalled();
  expect(redraw).toHaveBeenCalledOnce();
});

it("projects the same sweep during zoom, filling only newly exposed strips", () => {
  const { renderer, frame, finish } = setup();
  renderer.request(frame(0.25, 0.75));
  const bitmap = finish();
  const ctx = {
    drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), rect: vi.fn(), clip: vi.fn(), beginPath: vi.fn(),
  };
  const rect = { left: 64, top: 16, right: 1064, bottom: 516, width: 1000, height: 500 };
  const preview = vi.fn();
  const zoomIn = renderer.request(frame(0.375, 0.625))![1]!;
  drawDensityImage(ctx as unknown as CanvasRenderingContext2D, rect, zoomIn, preview);
  expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, -564, 0, 2128, 516);
  expect(preview).not.toHaveBeenCalled();
  const zoomOut = renderer.request(frame())![1]!;
  drawDensityImage(ctx as unknown as CanvasRenderingContext2D, rect, zoomOut, preview);
  expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 282, 0, 532, 516);
  expect(ctx.clip).toHaveBeenCalledWith("evenodd");
  expect(preview).toHaveBeenCalledOnce();
  const smaller = renderer.request({ ...frame(0.25, 0.75), height: 250, bottom: 266 })![1]!;
  drawDensityImage(ctx as unknown as CanvasRenderingContext2D, { ...rect, height: 250, bottom: 266 }, smaller, preview);
  expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 0, 8, 1064, 258);
});

it("dims full and exposed-strip previews without dimming the bitmap or normal Line traces", () => {
  const { renderer, finish, frame } = setup();
  const samples = frame().traces[0]!.samples;
  const capture = captureFromAscii({ ch1: samples, ch2: samples }, Uint8Array.of());
  const strokes: number[] = [];
  const stack: number[] = [];
  const ctx = new Proxy({
    globalAlpha: 1, lineWidth: 1,
    getTransform: () => ({ a: 2 }),
    measureText: () => ({ width: 10 }),
    save() { stack.push(this.globalAlpha); },
    restore() { this.globalAlpha = stack.pop()!; },
    stroke() { if (this.lineWidth === 1.5) strokes.push(this.globalAlpha); },
    drawImage() { expect(this.globalAlpha).toBe(1); },
  }, {
    get(target, key) { return Reflect.get(target, key) ?? (() => {}); },
  }) as unknown as CanvasRenderingContext2D;
  const draw = (span: number, densityAreas = true, ytDensity = true) => {
    strokes.length = 0;
    renderScopeCanvas(ctx, 1122, 544, {
      capture, scale: resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE),
      view: { ...UNIT_VIEW, x: { lo: 0, hi: span } }, viewMode: "line", ytDensity, densityAreas,
      showCh1: true, showCh2: true, showScales: true, useVisibleSlice: false,
      showDeviceX: false, showDeviceY: false,
      cursors: { xEnabled: false, yEnabled: false, x1: 0, x2: 1, y1: 0, y2: 1 },
    }, renderer);
    expect(ctx.globalAlpha).toBe(1);
    return strokes.slice();
  };
  const full = draw(0.5);
  expect(full).toHaveLength(2);
  expect(full[0]).toBeLessThan(1);
  expect(full[1]).toBe(full[0]);
  finish();
  expect(draw(0.5)).toEqual([]);
  expect(draw(1)).toEqual(full);
  const dots = draw(1, false);
  expect(dots[0]).toBeGreaterThan(0);
  expect(dots[0]).toBeLessThan(full[0]!);
  expect(draw(0.01)).toEqual([1, 1]);
  expect(draw(1, true, false)).toEqual([1, 1]);
});

it("projects the dragged channel independently and reuses the stationary layer through several updates", () => {
  const { renderer, frame, finishLayers, jobs } = setup();
  const initial = frame();
  const trace = initial.traces[0]!;
  const shifted = (y: number): DensityFrame => ({
    ...initial,
    traces: [{ ...trace, channel: 2, view: { ...UNIT_VIEW, y: { lo: y, hi: 1 + y } } }, trace],
  });
  renderer.request(shifted(0));
  const original = finishLayers();
  const preview = renderer.request(shifted(0.125))!;
  expect(preview[1]).toMatchObject({ bitmap: original[1], y: 0 });
  expect(preview[2]).toMatchObject({ bitmap: original[2], y: -62.5 });
  expect(jobs[1]!.traces.map(t => t.channel)).toEqual([2]);
  renderer.request(shifted(0.25));
  const middle = finishLayers();
  const projected = renderer.request(shifted(0.25))!;
  expect(projected[1]).toMatchObject({ bitmap: original[1], y: 0 });
  expect(projected[2]).toMatchObject({ bitmap: middle[2], y: -62.5 });
  expect(original[2]!.close).toHaveBeenCalledOnce();
  expect(jobs[2]!.traces.map(t => t.channel)).toEqual([2]);
  const last = finishLayers();
  expect(middle[2]!.close).toHaveBeenCalledOnce();
  expect(original[1]!.close).not.toHaveBeenCalled();
  expect(renderer.request(shifted(0.25))![2]).toMatchObject({ bitmap: last[2], y: 0 });
  expect(jobs).toHaveLength(3);
  renderer.dispose();
  expect(original[1]!.close).toHaveBeenCalledOnce();
  expect(last[2]!.close).toHaveBeenCalledOnce();
});

it("never projects another capture, slice, style, or channel selection", () => {
  const { renderer, frame, finish, jobs } = setup();
  const initial = frame();
  const trace = initial.traces[0]!;
  const second = { ...trace, channel: 2 as const };
  renderer.request({ ...initial, traces: [trace, second] });
  finish();
  expect(renderer.request({ ...initial, theme: "light", traces: [trace, second] })).toBeNull();
  expect(renderer.request(initial)).toBeNull();
  const sliced = { ...trace, samples: trace.samples.subarray(50) };
  expect(renderer.request({ ...initial, traces: [sliced, second] })).toBeNull();
  finish();
  expect(jobs.at(-1)!.traces[0]!.samples?.length).toBe(59950);
  finish();
  const copy = { ...sliced, samples: sliced.samples.slice() };
  expect(renderer.request({ ...initial, traces: [copy, second] })).toBeNull();
});

it("drops pending work below the density threshold and handles worker failure", () => {
  const { renderer, frame, finish, jobs, redraw, worker } = setup();
  renderer.request(frame());
  renderer.request(frame(0.2));
  renderer.request({ ...frame(), traces: [] });
  expect(finish().close).toHaveBeenCalledOnce();
  expect(redraw).not.toHaveBeenCalled();
  expect(jobs).toHaveLength(1);
  renderer.request(frame());
  worker.onerror();
  expect(redraw).toHaveBeenCalledOnce();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(renderer.request(frame())).toBeUndefined();
});
