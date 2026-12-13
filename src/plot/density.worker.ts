import { drawSampleDensity } from "./density-canvas.ts";
import type { DensityBitmaps, DensityJob } from "./density-renderer.ts";

const canvas = new OffscreenCanvas(1, 1);
const samples: Partial<Record<1 | 2, Uint8Array>> = {};

self.onmessage = ({ data }: MessageEvent<DensityJob>) => {
  const { right, bottom, dpr, traces, theme } = data;
  const w = Math.ceil(right * dpr);
  const h = Math.ceil(bottom * dpr);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Density canvas unavailable");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const bitmaps: DensityBitmaps = {};
  for (const trace of traces) {
    const { channel, view, rgb } = trace;
    if (trace.samples) samples[channel] = trace.samples;
    const slice = samples[channel];
    if (!slice || !drawSampleDensity(ctx, channel, data, slice, view, rgb, data, theme)) {
      throw new Error("Density layer unavailable");
    }
    // Transferring clears the backing store for the next channel.
    bitmaps[channel] = canvas.transferToImageBitmap();
  }
  self.postMessage(bitmaps, { transfer: Object.values(bitmaps) });
};
