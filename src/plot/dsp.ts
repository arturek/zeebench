/**
 * Clean-room oscilloscope DSP & rendering algorithms:
 *  - Blackman-windowed sinc interpolation for sparse / fast-timebase traces
 *  - 2D hit-counter digital-phosphor intensity buffer for dense captures
 */

import { axisToScreen, screenByteToUnitY, type PlotView } from "./decimate.ts";
import { screenByteToXyUnitX } from "../dsp/xy.ts";

/**
 * Evaluate a normalized Blackman-windowed sinc kernel at fractional sample index `pos`.
 * Preserves exact sample values at integer positions and unity DC gain everywhere.
 */
export function blackmanSincAt(
  samples: ArrayLike<number>,
  pos: number,
  halfWidth = 7,
): number {
  const n = samples.length;
  if (n === 0) return 127;
  if (n === 1) return samples[0] ?? 127;

  const clampedPos = Math.max(0, Math.min(n - 1, pos));
  const nearest = Math.round(clampedPos);
  if (Math.abs(clampedPos - nearest) < 1e-6) {
    return samples[nearest] ?? 127;
  }

  const center = Math.floor(clampedPos);
  const span = halfWidth + 1;
  let acc = 0;
  let wSum = 0;

  for (let k = center - halfWidth; k <= center + halfWidth + 1; k++) {
    const x = clampedPos - k;
    if (Math.abs(x) >= span) continue;
    const piX = Math.PI * x;
    const sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(piX) / piX;
    // Blackman window over [-span, +span]
    const u = (x + span) / (2 * span);
    const win = 0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u);
    const w = sinc * win;
    const idx = Math.max(0, Math.min(n - 1, k));
    acc += (samples[idx] ?? 127) * w;
    wSum += w;
  }

  const val = wSum !== 0 ? acc / wSum : (samples[nearest] ?? 127);
  return Math.max(0, Math.min(255, val));
}

/**
 * Resample `samples` over unit range `[startUnit, endUnit]` into `numPoints`
 * Blackman-windowed sinc values.
 */
export function interpolateSincCurve(
  samples: ArrayLike<number>,
  startUnit: number,
  endUnit: number,
  numPoints: number,
  halfWidth = 7,
): Float32Array {
  const count = Math.max(2, Math.floor(numPoints));
  const out = new Float32Array(count);
  const n = samples.length;
  if (n === 0) return out;
  const maxIdx = Math.max(0, n - 1);
  const spanUnit = endUnit - startUnit;

  for (let i = 0; i < count; i++) {
    const u = startUnit + (i / (count - 1)) * spanUnit;
    out[i] = blackmanSincAt(samples, u * maxIdx, halfWidth);
  }
  return out;
}

/**
 * Unclamped Float32 Blackman-windowed sinc interpolation for physical-unit Math traces.
 */
export function blackmanSincFloatAt(
  samples: Float32Array,
  pos: number,
  halfWidth = 7,
): number {
  const n = samples.length;
  if (n === 0) return 0;
  if (n === 1) return samples[0] ?? 0;

  const clampedPos = Math.max(0, Math.min(n - 1, pos));
  const nearest = Math.round(clampedPos);
  if (Math.abs(clampedPos - nearest) < 1e-6) {
    return samples[nearest] ?? 0;
  }

  const center = Math.floor(clampedPos);
  const span = halfWidth + 1;
  let acc = 0;
  let wSum = 0;

  for (let k = center - halfWidth; k <= center + halfWidth + 1; k++) {
    const x = clampedPos - k;
    if (Math.abs(x) >= span) continue;
    const piX = Math.PI * x;
    const sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(piX) / piX;
    const u = (x + span) / (2 * span);
    const win = 0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u);
    const w = sinc * win;
    const idx = Math.max(0, Math.min(n - 1, k));
    acc += (samples[idx] ?? 0) * w;
    wSum += w;
  }

  return wSum !== 0 ? acc / wSum : (samples[nearest] ?? 0);
}

/**
 * Resample Float32 `samples` over unit range `[startUnit, endUnit]` into `numPoints`
 * Blackman-windowed sinc values.
 */
export function interpolateSincFloatCurve(
  samples: Float32Array,
  startUnit: number,
  endUnit: number,
  numPoints: number,
  halfWidth = 7,
): Float32Array {
  const count = Math.max(2, Math.floor(numPoints));
  const out = new Float32Array(count);
  const n = samples.length;
  if (n === 0) return out;
  const maxIdx = Math.max(0, n - 1);
  const spanUnit = endUnit - startUnit;

  for (let i = 0; i < count; i++) {
    const u = startUnit + (i / (count - 1)) * spanUnit;
    out[i] = blackmanSincFloatAt(samples, u * maxIdx, halfWidth);
  }
  return out;
}

export interface PhosphorBuffer {
  width: number;
  height: number;
  counts: Uint16Array;
  maxCount: number;
}

/**
 * Build a 2D pixel hit-counter buffer for digital-phosphor intensity grading.
 */
export function buildPhosphorDensity(
  samples: Uint8Array,
  view: PlotView,
  width: number,
  height: number,
): PhosphorBuffer {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const counts = new Uint16Array(w * h);
  let maxCount = 0;

  const n = samples.length;
  if (n === 0) return { width: w, height: h, counts, maxCount };

  const denom = Math.max(1, n - 1);
  const i0 = Math.max(0, Math.floor(view.x.lo * denom) - 1);
  const i1 = Math.min(n - 1, Math.ceil(view.x.hi * denom) + 1);

  const hit = (px: number, py: number): void => {
    if (px < 0 || px >= w || py < 0 || py >= h) return;
    const idx = py * w + px;
    const next = Math.min(65535, (counts[idx] ?? 0) + 1);
    counts[idx] = next;
    if (next > maxCount) maxCount = next;
  };

  let prevX = -1;
  let prevY = -1;
  const maxStep = i1 - i0 > 4 * w ? Math.min(h, 64) : h;

  for (let i = i0; i <= i1; i++) {
    const sx = axisToScreen(view.x, i / denom);
    const sy = axisToScreen(view.y, screenByteToUnitY(samples[i] ?? 127));
    const px = Math.round(sx * (w - 1));
    const py = Math.round(sy * (h - 1));

    if (prevX >= 0) {
      if (
        (px < 0 && prevX < 0) ||
        (px >= w && prevX >= w) ||
        (py < 0 && prevY < 0) ||
        (py >= h && prevY >= h)
      ) {
        prevX = px;
        prevY = py;
        continue;
      }
      // Connect vertically within same column or short steps so fast edges stay visible
      const dx = Math.abs(px - prevX);
      const dy = Math.abs(py - prevY);
      const steps = Math.max(dx, dy);
      if (steps <= 1) {
        hit(px, py);
      } else {
        const clampedSteps = Math.min(steps, maxStep);
        for (let s = 1; s <= clampedSteps; s++) {
          const t = s / clampedSteps;
          hit(Math.round(prevX + (px - prevX) * t), Math.round(prevY + (py - prevY) * t));
        }
      }
    } else {
      hit(px, py);
    }

    prevX = px;
    prevY = py;
  }

  return { width: w, height: h, counts, maxCount };
}

/**
 * Float32 variant of `buildPhosphorDensity` using a caller-supplied value -> unitY mapper.
 */
export function buildPhosphorDensityFloat(
  samples: Float32Array,
  valueToUnitY: (val: number) => number,
  view: PlotView,
  width: number,
  height: number,
): PhosphorBuffer {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const counts = new Uint16Array(w * h);
  let maxCount = 0;

  const n = samples.length;
  if (n === 0) return { width: w, height: h, counts, maxCount };

  const denom = Math.max(1, n - 1);
  const i0 = Math.max(0, Math.floor(view.x.lo * denom) - 1);
  const i1 = Math.min(n - 1, Math.ceil(view.x.hi * denom) + 1);

  const hit = (px: number, py: number): void => {
    if (px < 0 || px >= w || py < 0 || py >= h) return;
    const idx = py * w + px;
    const next = Math.min(65535, (counts[idx] ?? 0) + 1);
    counts[idx] = next;
    if (next > maxCount) maxCount = next;
  };

  let prevX = -1;
  let prevY = -1;

  for (let i = i0; i <= i1; i++) {
    const sx = axisToScreen(view.x, i / denom);
    const sy = axisToScreen(view.y, valueToUnitY(samples[i] ?? 0));
    const px = Math.round(sx * (w - 1));
    const py = Math.round(sy * (h - 1));

    if (prevX >= 0) {
      const dx = Math.abs(px - prevX);
      const dy = Math.abs(py - prevY);
      const steps = Math.max(dx, dy);
      if (steps <= 1) {
        hit(px, py);
      } else {
        const clampedSteps = Math.min(steps, h);
        for (let s = 1; s <= clampedSteps; s++) {
          const t = s / clampedSteps;
          hit(Math.round(prevX + (px - prevX) * t), Math.round(prevY + (py - prevY) * t));
        }
      }
    } else {
      hit(px, py);
    }

    prevX = px;
    prevY = py;
  }

  return { width: w, height: h, counts, maxCount };
}

/**
 * Build a 2D pixel hit-counter density buffer for XY (Lissajous) digital-phosphor rendering.
 */
export function buildXyPhosphorDensity(
  xBytes: ArrayLike<number>,
  yBytes: ArrayLike<number>,
  view: PlotView,
  width: number,
  height: number,
): PhosphorBuffer {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const counts = new Uint16Array(w * h);
  let maxCount = 0;

  const n = Math.min(xBytes.length, yBytes.length);
  if (n === 0) return { width: w, height: h, counts, maxCount };

  const hit = (px: number, py: number): void => {
    if (px < 0 || px >= w || py < 0 || py >= h) return;
    const idx = py * w + px;
    const next = Math.min(65535, (counts[idx] ?? 0) + 1);
    counts[idx] = next;
    if (next > maxCount) maxCount = next;
  };

  let prevX = -1;
  let prevY = -1;
  const maxStep = Math.max(w, h);

  for (let i = 0; i < n; i++) {
    const sx = axisToScreen(view.x, screenByteToXyUnitX(xBytes[i] ?? 127));
    const sy = axisToScreen(view.y, screenByteToUnitY(yBytes[i] ?? 127));
    const px = Math.round(sx * (w - 1));
    const py = Math.round(sy * (h - 1));

    if (prevX >= 0) {
      const dx = Math.abs(px - prevX);
      const dy = Math.abs(py - prevY);
      const steps = Math.max(dx, dy);
      if (steps <= 1) {
        hit(px, py);
      } else {
        const clampedSteps = Math.min(steps, maxStep);
        for (let s = 1; s <= clampedSteps; s++) {
          const t = s / clampedSteps;
          hit(Math.round(prevX + (px - prevX) * t), Math.round(prevY + (py - prevY) * t));
        }
      }
    } else {
      hit(px, py);
    }

    prevX = px;
    prevY = py;
  }

  return { width: w, height: h, counts, maxCount };
}

/**
 * Convert a PhosphorBuffer into an RGBA pixel buffer with gamma-curved intensity
 * grading and hot-core desaturation (classic DPO glow).
 */
export function shadePhosphorRgba(
  buf: PhosphorBuffer,
  baseRgb: readonly [number, number, number],
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(buf.width * buf.height * 4);
  if (buf.maxCount === 0) return rgba;

  const logMax = Math.log1p(buf.maxCount);
  const [br, bg, bb] = baseRgb;

  for (let i = 0; i < buf.counts.length; i++) {
    const c = buf.counts[i] ?? 0;
    if (c === 0) continue;
    // Log-compressed intensity in (0, 1] so rare spikes remain visible while dense bands glow
    const norm = Math.log1p(c) / logMax;
    const gamma = Math.pow(norm, 0.65);
    const hot = Math.max(0, (gamma - 0.65) / 0.35) * 0.55;

    const p = i * 4;
    rgba[p] = Math.min(255, Math.round(br * (0.45 + 0.55 * gamma) + (255 - br) * hot));
    rgba[p + 1] = Math.min(255, Math.round(bg * (0.45 + 0.55 * gamma) + (255 - bg) * hot));
    rgba[p + 2] = Math.min(255, Math.round(bb * (0.45 + 0.55 * gamma) + (255 - bb) * hot));
    rgba[p + 3] = Math.min(255, Math.round((0.32 + 0.68 * gamma) * 255));
  }
  return rgba;
}
