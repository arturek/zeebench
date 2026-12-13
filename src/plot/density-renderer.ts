import { axisSpan, axisToScreen, type PlotView } from "./decimate.ts";
import type { DensityRenderOptions } from "./density-canvas.ts";
import type { PlotRect } from "./scope-canvas.ts";

export interface DensityTrace {
  channel: 1 | 2;
  samples: Uint8Array;
  view: PlotView;
  rgb: readonly [number, number, number];
}

export interface DensityFrame extends DensityRenderOptions, PlotRect {
  dpr: number;
  theme: "dark" | "light";
  traces: DensityTrace[];
}

export type DensityJob = Omit<DensityFrame, "traces"> & {
  traces: (Omit<DensityTrace, "samples"> & { samples?: Uint8Array })[];
};

export type DensityBitmaps = Partial<Record<1 | 2, ImageBitmap>>;

function sameSlice(a: Uint8Array, b?: Uint8Array) {
  return b && a.buffer === b.buffer && a.byteOffset === b.byteOffset && a.length === b.length;
}

function sameSourceAndStyle(a: DensityFrame, b: DensityFrame) {
  return a.bins === b.bins && a.areas === b.areas && a.center === b.center && a.theme === b.theme &&
    a.traces.length === b.traces.length && a.traces.every((trace, i) => {
      const other = b.traces[i]!;
      return trace.channel === other.channel && sameSlice(trace.samples, other.samples) &&
        trace.rgb.every((v, j) => v === other.rgb[j]);
    });
}

function sameLayout(a: DensityFrame, b: DensityFrame) {
  return a.width === b.width && a.height === b.height && a.left === b.left && a.top === b.top && a.dpr === b.dpr;
}

function sameView(a: PlotView, b: PlotView) {
  return a.x.lo === b.x.lo && a.x.hi === b.x.hi && a.y.lo === b.y.lo && a.y.hi === b.y.hi;
}

function sameFrame(a: DensityFrame, b: DensityFrame) {
  return sameLayout(a, b) && sameSourceAndStyle(a, b) &&
    a.traces.every(({ view }, i) => sameView(view, b.traces[i]!.view));
}

interface DensityImage {
  bitmap: ImageBitmap;
  source: DensityFrame;
  x: number;
  y: number;
  width: number;
  height: number;
}

type DensityImages = Partial<Record<1 | 2, DensityImage>>;

// Each ground handle can move independently. Project only the portion of
// each channel that is still in view, keeping a stationary trace pixel-aligned.
function project(frame: DensityFrame, previous: DensityFrame, bitmaps: DensityBitmaps): DensityImages | null {
  if (!sameSourceAndStyle(frame, previous)) return null;
  const { width, height } = frame;
  let images: DensityImages | null = null;
  for (const [i, { channel, view }] of frame.traces.entries()) {
    const bitmap = bitmaps[channel];
    if (!bitmap) continue;
    const old = previous.traces[i]!.view;
    const x = axisToScreen(view.x, old.x.lo) * width;
    const y = axisToScreen(view.y, old.y.lo) * height;
    const w = axisSpan(old.x) / axisSpan(view.x) * width;
    const h = axisSpan(old.y) / axisSpan(view.y) * height;
    if (x >= width || y >= height || x + w <= 0 || y + h <= 0) continue;
    images ??= {};
    images[channel] = { bitmap, source: previous, x, y, width: w, height: h };
  }
  return images;
}

export function drawDensityImage(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  image: DensityImage,
  preview: () => void,
) {
  const { x, y, width, height, bitmap, source } = image;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // The bitmap includes the plot's left/top margins so fractional DPI
  // doesn't introduce a second rounding of the raster's origin or size.
  // The minimap can also change the plot height on the first zoom tick.
  const sx = width / source.width;
  const sy = height / source.height;
  ctx.drawImage(bitmap, rect.left + x - source.left * sx, rect.top + y - source.top * sy,
    bitmap.width * sx / source.dpr, bitmap.height * sy / source.dpr);
  // Zooming out or panning exposes new samples beyond the previous image.
  if (x > 0 || y > 0 || x + width < rect.width || y + height < rect.height) {
    ctx.beginPath();
    ctx.rect(rect.left, rect.top, rect.width, rect.height);
    ctx.rect(rect.left + x, rect.top + y, width, height);
    ctx.clip("evenodd");
    preview();
  }
  ctx.restore();
}

/** One worker per Density viewport. Keep only the newest request behind the running job. */
export class DensityRenderer {
  private worker?: Worker;
  private disabled = false;
  private running?: DensityFrame;
  private wanted?: DensityFrame;
  private ready?: { frame: DensityFrame; bitmaps: DensityBitmaps };
  private sent: Partial<Record<1 | 2, Uint8Array>> = {};
  private readonly redraw: () => void;

  constructor(redraw: () => void) {
    this.redraw = redraw;
  }

  /** null asks for an immediate Line preview, undefined uses synchronous Density. */
  request(frame: DensityFrame): DensityImages | null | undefined {
    if (this.disabled || typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return;
    this.wanted = frame.traces.length ? frame : undefined;
    if (!this.wanted) return;
    if (!this.running && (!this.ready || !sameFrame(frame, this.ready.frame))) this.start(frame);
    if (this.disabled) return;
    return this.ready ? project(frame, this.ready.frame, this.ready.bitmaps) : null;
  }

  private start(frame: DensityFrame) {
    try {
      if (!this.worker) {
        this.worker = new Worker(new URL("./density.worker.ts", import.meta.url), { type: "module" });
        this.worker.onmessage = (event: MessageEvent<DensityBitmaps>) => this.finish(event.data);
        this.worker.onerror = this.worker.onmessageerror = () => {
          this.dispose();
          this.redraw();
        };
      }
      // Copy a new capture slice once. Transferring the original would detach
      // the samples used by measurements, exports and the immediate preview.
      const transfer: ArrayBuffer[] = [];
      const cached = this.ready?.frame;
      const reusable = cached && sameLayout(frame, cached) && sameSourceAndStyle(frame, cached);
      const changed = frame.traces.filter((trace, i) => !reusable || !sameView(trace.view, cached.traces[i]!.view));
      const traces = changed.map(({ samples, ...trace }) => {
        if (sameSlice(samples, this.sent[trace.channel])) return trace;
        this.sent[trace.channel] = samples;
        const copy = samples.slice();
        transfer.push(copy.buffer);
        return { ...trace, samples: copy };
      });
      this.running = frame;
      this.worker.postMessage({ ...frame, traces } satisfies DensityJob, transfer);
    } catch {
      this.dispose();
    }
  }

  private finish(bitmaps: DensityBitmaps) {
    const frame = this.running;
    this.running = undefined;
    const next = this.wanted;
    if (!frame || !next || (this.ready && sameFrame(this.ready.frame, next))) {
      for (const bitmap of Object.values(bitmaps)) bitmap.close();
      return;
    }
    // During a continuous gesture, refresh the preview whenever a completed
    // frame can still be projected onto the latest view. Queue the latest
    // request before redraw, which can synchronously call request() again.
    const exact = sameFrame(frame, next);
    const usable = exact || project(next, frame, bitmaps) !== null;
    if (usable) {
      // Omitted channels were exact matches when this job started. Only
      // replace their cached images if they changed or stopped being shown.
      for (const channel of [1, 2] as const) {
        const old = this.ready?.bitmaps[channel];
        if (!old) continue;
        if (!bitmaps[channel] && frame.traces.some(t => t.channel === channel)) bitmaps[channel] = old;
        else old.close();
      }
      this.ready = { frame, bitmaps };
    } else {
      for (const bitmap of Object.values(bitmaps)) bitmap.close();
    }
    if (!exact) this.start(next);
    if (usable || this.disabled) this.redraw();
  }

  dispose() {
    this.disabled = true;
    this.worker?.terminate();
    this.worker = undefined;
    if (this.ready) for (const bitmap of Object.values(this.ready.bitmaps)) bitmap.close();
    this.ready = this.running = this.wanted = undefined;
    this.sent = {};
  }
}
