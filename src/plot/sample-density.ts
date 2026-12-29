import { HORIZONTAL_DIVS, SCREEN_HEIGHT_PX } from "../parsers/units.ts";
import { axisSpan, axisToScreen, screenByteToUnitY, type AxisView } from "./decimate.ts";

export type DensityCenter = "median" | "average" | "mode" | "off";

export const DENSITY_X_RESOLUTIONS = ["auto", 256, 128, 64, 32, 16, 8] as const;
export type DensityXResolution = (typeof DENSITY_X_RESOLUTIONS)[number];
export const DEFAULT_DENSITY_X_RESOLUTION: DensityXResolution = 64;

export function normalizeDensityXResolution(value: unknown): DensityXResolution {
  return DENSITY_X_RESOLUTIONS.find((option) => option === value) ?? DEFAULT_DENSITY_X_RESOLUTION;
}

/** Fixed choices partition the visible time span independently of the canvas. */
export function densityBinCount(
  plotWidth: number,
  resolution: DensityXResolution = DEFAULT_DENSITY_X_RESOLUTION,
): number {
  return resolution === "auto" ? logicalColumns(plotWidth) : resolution * HORIZONTAL_DIVS;
}

export function normalizeDensityCenter(value: unknown): DensityCenter {
  return value === "average" || value === "mode" || value === "off" ? value : "median";
}

const CODE_COUNT = 256;
const MIN_SAMPLES_PER_COLUMN = 4;
const OCCUPIED_ALPHA_FLOOR = 0.20;
const EXTREME_ALPHA_FLOOR = 0.45;
const PEAK_ALPHA = 0.85;
const ISOLATED_EXTREME_GAP_CODES = 8;
const ISOLATED_EXTREME_GAP_ROWS = 4;
export const SAMPLE_DENSITY_EDGE_WIDTH = 3;

function logicalColumns(plotWidth: number): number {
  return Math.max(1, Math.floor(plotWidth));
}

function getVisibleSampleBounds(sampleCount: number, xView: AxisView) {
  const denom = Math.max(1, sampleCount - 1);
  const span = axisSpan(xView);
  if (sampleCount === 0 || !Number.isFinite(span) || span <= 0) {
    return { start: 0, end: 0, denom };
  }

  // Search one sample past the estimated bounds and check the same projection
  // used for binning, so fractional edge indices agree with zoom eligibility.
  let start = Math.max(0, Math.ceil(xView.lo * denom) - 1);
  let end = Math.min(sampleCount, Math.floor(xView.hi * denom) + 2);
  while (start < end && axisToScreen(xView, start / denom) < 0) start++;
  while (end > start && axisToScreen(xView, (end - 1) / denom) > 1) end--;
  return { start, end: Math.max(start, end), denom };
}

/** Use the raw sample count of the effective capture slice, before viewport zoom. */
export function isSampleDensityEligible(
  sampleCount: number,
  xView: AxisView,
  bins: number,
): boolean {
  const { start, end } = getVisibleSampleBounds(sampleCount, xView);
  return end - start >= MIN_SAMPLES_PER_COLUMN * logicalColumns(bins);
}

export interface SampleDensityHistogram {
  readonly width: number;
  readonly counts: Uint32Array;
  readonly totals: Uint32Array;
  readonly sums: Float64Array;
  readonly minima: Uint8Array;
  readonly maxima: Uint8Array;
}

/** Bin screen-coordinate bytes without including Line's neighbouring samples. */
export function buildSampleDensity(
  samples: Uint8Array,
  xView: AxisView,
  bins: number,
  reusable?: SampleDensityHistogram,
): SampleDensityHistogram {
  const width = logicalColumns(bins);
  const histogram = reusable?.width === width ? reusable : {
    width,
    counts: new Uint32Array(width * CODE_COUNT),
    totals: new Uint32Array(width),
    sums: new Float64Array(width),
    minima: new Uint8Array(width),
    maxima: new Uint8Array(width),
  };
  const { counts, totals, sums, minima, maxima } = histogram;
  if (histogram === reusable) {
    counts.fill(0);
    totals.fill(0);
    sums.fill(0);
    maxima.fill(0);
  }
  minima.fill(CODE_COUNT - 1);

  const { start, end, denom } = getVisibleSampleBounds(samples.length, xView);
  for (let i = start; i < end; i++) {
    const x = axisToScreen(xView, i / denom);
    const column = Math.min(width - 1, Math.floor(x * width));
    const code = samples[i]!;
    const index = column * CODE_COUNT + code;
    counts[index] = counts[index]! + 1;
    totals[column] = totals[column]! + 1;
    sums[column] = sums[column]! + code;
    if (code < minima[column]!) minima[column] = code;
    if (code > maxima[column]!) maxima[column] = code;
  }
  return histogram;
}

function computeCenterFromCounts(
  counts: Uint32Array,
  offset: number,
  total: number,
  sum: number,
  min: number,
  max: number,
  center: DensityCenter,
): number | null {
  if (!total || center === "off") return null;
  if (center === "average") return sum / total;

  if (center === "mode") {
    let mode: number | null = null;
    let modeCount = 0;
    for (let code = min; code <= max; code++) {
      const count = counts[offset + code]!;
      if (count > modeCount) {
        mode = code;
        modeCount = count;
      } else if (count === modeCount) {
        mode = null;
      }
    }
    return mode;
  }

  const lowRank = Math.floor((total - 1) / 2);
  const highRank = Math.floor(total / 2);
  let cumulative = 0;
  let lowCode = -1;
  for (let code = min; code <= max; code++) {
    cumulative += counts[offset + code]!;
    if (lowCode < 0 && cumulative > lowRank) lowCode = code;
    if (cumulative > highRank) return (lowCode + code) / 2;
  }
  return null;
}

export function getSampleDensityCenter(
  histogram: SampleDensityHistogram,
  column: number,
  center: DensityCenter,
): number | null {
  const total = histogram.totals[column]!;
  if (!total || center === "off") return null;
  return computeCenterFromCounts(
    histogram.counts,
    column * CODE_COUNT,
    total,
    histogram.sums[column]!,
    histogram.minima[column]!,
    histogram.maxima[column]!,
    center,
  );
}

export interface DensityColumnSample {
  readonly column: number;
  readonly count: number;
  readonly minCode: number;
  readonly maxCode: number;
  readonly centerCode: number | null;
}

/** Sample one Density bin at normalized plot X `screenX` in [0, 1]. */
export function sampleDensityColumnAtScreenX(
  samples: Uint8Array,
  xView: AxisView,
  bins: number,
  screenX: number,
  center: DensityCenter,
): DensityColumnSample | null {
  const width = logicalColumns(bins);
  const clampedX = Math.max(0, Math.min(1, screenX));
  const column = Math.max(0, Math.min(width - 1, Math.floor(clampedX * width)));
  const { start, end, denom } = getVisibleSampleBounds(samples.length, xView);
  if (start >= end) return null;

  const span = axisSpan(xView);
  let i = Math.max(start, Math.floor((xView.lo + (column / width) * span) * denom) - 1);
  while (i < end) {
    const x = axisToScreen(xView, i / denom);
    const col = Math.min(width - 1, Math.floor(x * width));
    if (col >= column) break;
    i++;
  }

  const counts = new Uint32Array(CODE_COUNT);
  let total = 0;
  let sum = 0;
  let minCode = CODE_COUNT - 1;
  let maxCode = 0;
  while (i < end) {
    const x = axisToScreen(xView, i / denom);
    const col = Math.min(width - 1, Math.floor(x * width));
    if (col !== column) break;
    const code = samples[i]!;
    counts[code] = counts[code]! + 1;
    total++;
    sum += code;
    if (code < minCode) minCode = code;
    if (code > maxCode) maxCode = code;
    i++;
  }
  if (total === 0) return null;

  return {
    column,
    count: total,
    minCode,
    maxCode,
    centerCode: computeCenterFromCounts(counts, 0, total, sum, minCode, maxCode, center),
  };
}

/** Work space shared across columns and redraws of the same plot size. */
export function createSampleDensityRaster(
  width: number,
  height: number,
  rgba = new Uint8ClampedArray(width * height * 4),
  bins = width,
) {
  const binColumns = Int32Array.from({ length: bins }, (_, i) => Math.floor((i + 0.5) * width / bins));
  return {
    width,
    height,
    binColumns,
    rgba,
    pixels: new Uint32Array(rgba.buffer, rgba.byteOffset, width * height),
    palette: new Uint32Array(256),
    codeRows: new Int32Array(CODE_COUNT),
    rowCounts: new Uint32Array(height),
    lastObservedColumn: new Int32Array(height),
    occupiedRows: new Uint32Array(CODE_COUNT),
    centerRows: new Int32Array(bins),
    centerTop: new Int32Array(bins),
    centerBottom: new Int32Array(bins),
    lowEdgeRows: new Int32Array(bins),
    highEdgeRows: new Int32Array(bins),
    lowEdgeDistance: new Float32Array(bins),
    highEdgeDistance: new Float32Array(bins),
  };
}

export type SampleDensityRaster = ReturnType<typeof createSampleDensityRaster>;

function getDisplayRow(code: number, yView: AxisView, height: number): number {
  const y = axisToScreen(yView, screenByteToUnitY(code));
  return y >= 0 && y <= 1 ? Math.min(height - 1, Math.floor(y * height)) : -1;
}

/** A width-only resize can change tick visibility without changing the shaded image. */
export function updateSampleDensityEdges(
  histogram: SampleDensityHistogram,
  raster: SampleDensityRaster,
  plotWidth: number,
): void {
  const { width, minima, maxima } = histogram;
  const { lowEdgeRows, highEdgeRows, lowEdgeDistance, highEdgeDistance, codeRows } = raster;
  // Ticks span three logical pixels or one whole bin, whichever is wider.
  const neighbourBins = Math.max(1, Math.floor(SAMPLE_DENSITY_EDGE_WIDTH * width / plotWidth));
  for (let i = 0; i < width; i++) {
    lowEdgeRows[i] = lowEdgeDistance[i]! > neighbourBins ? codeRows[minima[i]!]! : -1;
    highEdgeRows[i] = highEdgeDistance[i]! > neighbourBins ? codeRows[maxima[i]!]! : -1;
  }
}

/** Project samples first, then optionally shade between nearby observations. */
export function shadeSampleDensityRgba(
  histogram: SampleDensityHistogram,
  yView: AxisView,
  center: DensityCenter,
  rgb: readonly [number, number, number],
  raster: SampleDensityRaster,
  areas = false,
  plotWidth = raster.width,
): void {
  const { width, counts, totals, minima, maxima } = histogram;
  const { height, rgba, codeRows, rowCounts, occupiedRows, centerRows, lowEdgeDistance, highEdgeDistance } = raster;
  const { pixels, palette, binColumns, lastObservedColumn, width: stride } = raster;
  lastObservedColumn.fill(-1);
  // Map opacity to native-endian RGBA once per redraw. The fill loop can
  // then write one packed pixel at a time even on tall displays.
  const bytes = new Uint8ClampedArray(palette.buffer);
  for (let a = 0; a < 256; a++) {
    bytes[a * 4] = rgb[0];
    bytes[a * 4 + 1] = rgb[1];
    bytes[a * 4 + 2] = rgb[2];
    bytes[a * 4 + 3] = areas ? a * (2 - a / 255) : a;
  }
  const rowsPerCode = height / (SCREEN_HEIGHT_PX * axisSpan(yView));
  rgba.fill(0);
  centerRows.fill(-1);
  // Zero means no candidate. An isolated edge has infinite distance until
  // an observation on the same row is found to its left or right.
  lowEdgeDistance.fill(0);
  highEdgeDistance.fill(0);
  for (let code = 0; code < CODE_COUNT; code++) {
    codeRows[code] = getDisplayRow(code, yView, height);
  }

  for (let column = 0; column < width; column++) {
    const total = totals[column]!;
    if (total === 0) continue;
    const x = binColumns[column]!;
    const min = minima[column]!;
    const max = maxima[column]!;
    const minRow = codeRows[min]!;
    const maxRow = codeRows[max]!;
    const offset = column * CODE_COUNT;
    const centerCode = getSampleDensityCenter(histogram, column, center);
    // A centre stroke may join neighbouring bins within the same band.
    // Bound that band in sample space so resize and DPI cannot split it.
    let bandStart = min;
    let bandEnd = max;
    let occupied = 0;
    let previousCode = -1;
    let lowCodeGap = 0;
    let highCodeGap = 0;

    for (let code = min; code <= max; code++) {
      const count = counts[offset + code]!;
      if (count === 0) continue;
      if (previousCode >= 0) {
        highCodeGap = code - previousCode;
        if (previousCode === min) lowCodeGap = highCodeGap;
        if (centerCode !== null && center !== "average" && highCodeGap >= ISOLATED_EXTREME_GAP_CODES) {
          if (code <= centerCode) bandStart = code;
          else if (previousCode >= centerCode && bandEnd === max) bandEnd = previousCode;
        }
      }
      previousCode = code;

      const row = codeRows[code]!;
      if (row < 0) continue;
      if (rowCounts[row] === 0) occupiedRows[occupied++] = row;
      rowCounts[row] = rowCounts[row]! + count;
    }

    if (occupied >= 2) {
      if (minRow >= 0 && lowCodeGap >= ISOLATED_EXTREME_GAP_CODES &&
          occupiedRows[1]! - minRow >= ISOLATED_EXTREME_GAP_ROWS) {
        const left = lastObservedColumn[minRow]!;
        lowEdgeDistance[column] = left < 0 ? Infinity : column - left;
      }
      if (maxRow >= 0 && highCodeGap >= ISOLATED_EXTREME_GAP_CODES &&
          maxRow - occupiedRows[occupied - 2]! >= ISOLATED_EXTREME_GAP_ROWS) {
        const left = lastObservedColumn[maxRow]!;
        highEdgeDistance[column] = left < 0 ? Infinity : column - left;
      }
    }

    if (centerCode !== null) {
      const row = getDisplayRow(centerCode, yView, height);
      // Check the measured rows before filling. A median between adjacent
      // codes is valid even when they project several pixels apart.
      if (row >= 0 && (center !== "median" || rowCounts[row] !== 0 ||
          (counts[offset + Math.floor(centerCode)] && counts[offset + Math.ceil(centerCode)]))) {
        centerRows[column] = row;
        raster.centerTop[column] = Math.max(0, codeRows[bandStart]!);
        const bottom = codeRows[bandEnd]!;
        raster.centerBottom[column] = bottom < 0 ? height - 1 : bottom;
      }
    }

    const logTotal = Math.log1p(total);
    let previousAlpha = 0;
    for (let i = 0; i < occupied; i++) {
      const row = occupiedRows[i]!;
      // Check consecutive observations on this row before shading. This also
      // catches bins sharing a pixel without treating area fill as a sample.
      const previous = lastObservedColumn[row]!;
      if (previous >= 0) {
        const gap = column - previous;
        if (lowEdgeDistance[previous]! > gap && codeRows[minima[previous]!] === row) lowEdgeDistance[previous] = gap;
        if (highEdgeDistance[previous]! > gap && codeRows[maxima[previous]!] === row) highEdgeDistance[previous] = gap;
      }
      lastObservedColumn[row] = column;
      const strength = Math.log1p(rowCounts[row]!) / logTotal;
      const densityAlpha = OCCUPIED_ALPHA_FLOOR + (PEAK_ALPHA - OCCUPIED_ALPHA_FLOOR) * strength;
      const alpha = row === minRow || row === maxRow
        ? Math.max(densityAlpha, EXTREME_ALPHA_FLOOR)
        : densityAlpha;
      // When several bins share a pixel, keep the strongest intensity at
      // each row. Never merge counts or fill between separate time bins.
      const end = row * stride + x;
      const opacity = Math.round(alpha * 255);
      if (stride === width || bytes[opacity * 4 + 3]! > rgba[end * 4 + 3]!) {
        pixels[end] = palette[opacity]!;
      }
      if (areas && i > 0) {
        const start = occupiedRows[i - 1]!;
        const gap = row - start;
        // Fill only the interior of this column's observed range. Fade across
        // sparse levels and leave distinct rails and isolated spikes separate.
        if (gap > 1 && gap < ISOLATED_EXTREME_GAP_CODES * rowsPerCode) {
          const attenuation = Math.min(1, (ISOLATED_EXTREME_GAP_CODES - gap / rowsPerCode) /
            (ISOLATED_EXTREME_GAP_CODES - 1));
          const shade = Math.round(255 * (alpha + previousAlpha) * 0.5 * attenuation);
          const fill = palette[shade]!;
          const fillAlpha = bytes[shade * 4 + 3]!;
          for (let p = (start + 1) * stride + x; p < end; p += stride) {
            if (stride === width || fillAlpha > rgba[p * 4 + 3]!) pixels[p] = fill;
          }
        }
      }
      previousAlpha = alpha;
      rowCounts[row] = 0;
    }
  }
  updateSampleDensityEdges(histogram, raster, plotWidth);
}
