import { describe, expect, it } from "vitest";
import { UNIT_AXIS, screenByteToUnitY, type AxisView } from "./decimate.ts";
import {
  buildSampleDensity,
  createSampleDensityRaster,
  densityBinCount,
  getSampleDensityCenter,
  isSampleDensityEligible,
  normalizeDensityCenter,
  sampleDensityColumnAtScreenX,
  shadeSampleDensityRgba,
  type DensityCenter,
  type SampleDensityHistogram,
  type SampleDensityRaster,
} from "./sample-density.ts";

const COLOR = [232, 232, 0] as const;
const LOW = 67;
const HIGH = 187;
const BASELINE = 127;

function render(
  histogram: SampleDensityHistogram,
  center: DensityCenter = "off",
  yView: AxisView = UNIT_AXIS,
  height = 200,
  areas = false,
) {
  const raster = createSampleDensityRaster(histogram.width, height);
  shadeSampleDensityRgba(histogram, yView, center, COLOR, raster, areas);
  return raster;
}

function alphas(raster: SampleDensityRaster, column = 0): number[] {
  const width = raster.width;
  return Array.from({ length: raster.height }, (_, row) => raster.rgba[(row * width + column) * 4 + 3]!);
}

describe("Density X resolution", () => {
  it("uses 12 divisions regardless of width and preserves the logical-pixel grid in Auto", () => {
    for (const width of [480, 1080, 3440]) {
      expect(densityBinCount(width)).toBe(768);
      for (const resolution of [8, 16, 32, 64, 128, 256] as const) {
        expect(densityBinCount(width, resolution)).toBe(12 * resolution);
      }
      expect(densityBinCount(width + 0.75, "auto")).toBe(width);
    }
  });

  it.each([true, false])("preserves subpixel spikes without merging the source distributions (Areas %s)", (areas) => {
    const histogram = buildSampleDensity(Uint8Array.from([
      LOW, LOW, LOW, LOW, HIGH, HIGH, HIGH, HIGH,
      127, 127, 127, 227, 127, 127, 127, 127,
    ]), UNIT_AXIS, 4);
    const full = render(histogram, "median", UNIT_AXIS, 200, areas);
    const narrow = createSampleDensityRaster(2, 200, undefined, 4);
    shadeSampleDensityRgba(histogram, UNIT_AXIS, "median", COLOR, narrow, areas);
    expect(narrow.centerRows).toEqual(full.centerRows);
    for (const x of [0, 1]) {
      const left = alphas(full, 2 * x);
      const right = alphas(full, 2 * x + 1);
      expect(alphas(narrow, x)).toEqual(left.map((value, row) => Math.max(value, right[row]!)));
    }
    expect(alphas(narrow, 0).filter(Boolean)).toHaveLength(2);
    expect(alphas(narrow, 1)[199]).toBeGreaterThan(0);
  });
});

describe.each([true, false])("isolated spike spacing with Areas %s", (areas) => {
  function spikes(bins: number, plotWidth: number, stride: number, columns: number[]) {
    const samples = new Uint8Array(bins * 4).fill(BASELINE);
    for (const column of columns) {
      samples[4 * column] = LOW;
      samples[4 * column + 1] = HIGH;
    }
    const raster = createSampleDensityRaster(stride, 200, undefined, bins);
    shadeSampleDensityRgba(buildSampleDensity(samples, UNIT_AXIS, bins), UNIT_AXIS, "off", COLOR, raster, areas, plotWidth);
    return columns.map((i) => [raster.lowEdgeRows[i], raster.highEdgeRows[i]]);
  }

  it("checks just the adjacent bin for wide 8/div ticks", () => {
    const bins = densityBinCount(1024, 8);
    expect(spikes(bins, 1024, bins, [0, 1, 3, 5])).toEqual([[-1, -1], [-1, -1], [40, 160], [40, 160]]);
    // The same 96 bins on a plot narrower than the bin count.
    expect(spikes(bins, 48, 48, [0, 6, 13])).toEqual([[-1, -1], [-1, -1], [40, 160]]);
  });

  it.each([1024, 2048])("checks three logical pixels at 256/div with raster stride %i", (stride) => {
    const bins = densityBinCount(1024, 256);
    // Three bins per logical pixel. Include observations sharing one pixel,
    // then a pair exactly three pixels apart, followed by a lone tick.
    expect(spikes(bins, 1024, stride, [0, 1, 20, 29, 39])).toEqual([
      [-1, -1], [-1, -1], [-1, -1], [-1, -1], [40, 160],
    ]);
  });

  it("ignores neighbouring area fill when no sample actually occupies the spike row", () => {
    const samples = Uint8Array.of(BASELINE, BASELINE, BASELINE, HIGH, HIGH - 2, HIGH - 2, HIGH + 2, HIGH + 2);
    const raster = render(buildSampleDensity(samples, UNIT_AXIS, 2), "off", UNIT_AXIS, 200, areas);
    expect(Boolean(alphas(raster, 1)[160])).toBe(areas);
    expect(raster.highEdgeRows[0]).toBe(160);
  });
});

describe("continuous density areas", () => {
  it.each([80, 801, 1800])("keeps every column inside its own dot bounds at height %i", (height) => {
    // Both ends, a narrow band beside a spike, then a flat trace.
    const samples = Uint8Array.from([
      27, 28, 29, 30, 125, 126, 127, 187, 124, 125, 126, 127,
      127, 127, 127, 127, 224, 225, 226, 227,
    ]);
    const histogram = buildSampleDensity(samples, UNIT_AXIS, 5);
    const bounds = (rows: number[]) => {
      const occupied = rows.flatMap((alpha, row) => alpha ? [row] : []);
      return [occupied[0], occupied.at(-1)];
    };
    for (const view of [UNIT_AXIS, { lo: 0.49, hi: 0.52 }]) {
      const dots = render(histogram, "median", view, height);
      const areas = render(histogram, "median", view, height, true);
      expect(areas.centerRows).toEqual(dots.centerRows);
      for (let x = 0; x < histogram.width; x++) {
        expect(bounds(alphas(areas, x))).toEqual(bounds(alphas(dots, x)));
      }
      expect(alphas(areas, 3).filter(Boolean)).toHaveLength(1);
    }
  });

  it("joins adjacent levels on a tall plot and keeps remote spikes separate", () => {
    const histogram = buildSampleDensity(Uint8Array.of(127, 127, 128, HIGH), UNIT_AXIS, 1);
    const raster = render(histogram, "median", UNIT_AXIS, 1800, true);
    const alpha = alphas(raster);
    expect(alpha.slice(900, 910).every(Boolean)).toBe(true);
    expect(alpha[899]).toBe(0);
    expect(alpha[910]).toBe(0);
    expect(alpha.filter(Boolean)).toHaveLength(11);
    expect(raster.highEdgeRows[0]).toBe(1440);
    shadeSampleDensityRgba(histogram, UNIT_AXIS, "median", COLOR, raster, false);
    expect(alphas(raster).filter(Boolean)).toHaveLength(3);
  });

  it("preserves PWM contrast and keeps both rails one pixel thick", () => {
    const samples = Uint8Array.from({ length: 2000 }, (_, i) => i % 10 === 0 ? LOW : HIGH);
    const areas = render(buildSampleDensity(samples, UNIT_AXIS, 20), "off", UNIT_AXIS, 800, true);
    const alpha = alphas(areas, 10);
    expect(alpha[160]).toBeGreaterThan(0);
    expect(alpha[640]).toBeGreaterThan(alpha[160]!);
    expect(alpha.filter(Boolean)).toHaveLength(2);
  });

  it("keeps an unobserved midpoint out of the median even if shading covers it", () => {
    const histogram = buildSampleDensity(Uint8Array.of(125, 129), UNIT_AXIS, 1);
    const raster = render(histogram, "median", UNIT_AXIS, 800, true);
    expect(alphas(raster)[400]).toBeGreaterThan(0);
    expect(raster.centerRows[0]).toBe(-1);
  });
});

describe("sample density histograms", () => {
  it("handles empty and singleton slices, including a sample outside the viewport", () => {
    const empty = buildSampleDensity(new Uint8Array(), UNIT_AXIS, 2);
    expect([...empty.totals]).toEqual([0, 0]);
    expect(getSampleDensityCenter(empty, 0, "median")).toBeNull();
    expect(alphas(render(empty)).every((alpha) => alpha === 0)).toBe(true);

    const singleton = buildSampleDensity(Uint8Array.of(255), UNIT_AXIS, 0.3);
    expect(singleton.width).toBe(1);
    expect([...singleton.totals]).toEqual([1]);
    expect(singleton.counts[255]).toBe(1);
    expect(singleton.minima[0]).toBe(255);
    expect(singleton.maxima[0]).toBe(255);
    expect(getSampleDensityCenter(singleton, 0, "median")).toBe(255);
    expect(buildSampleDensity(Uint8Array.of(255), { lo: 0.1, hi: 1 }, 1).totals[0]).toBe(0);
  });

  it("bins fractional viewport boundaries, excludes neighbours and includes the right endpoint once", () => {
    const samples = Uint8Array.of(0, 1, 2, 3, 4, 5, 6, 7, 8);
    const fractional = buildSampleDensity(samples, { lo: 0.21, hi: 0.76 }, 2.9);
    const exact = buildSampleDensity(samples, { lo: 0.25, hi: 0.75 }, 2);
    expect([...exact.totals]).toEqual([2, 3]);
    expect([...exact.minima]).toEqual([2, 4]);
    expect([...exact.maxima]).toEqual([3, 6]);
    expect(exact.counts[256 + 6]).toBe(1);
    expect(fractional.counts).toEqual(exact.counts);
  });

  it("keeps full 32-bit counts and resets all values when reusing the histogram", () => {
    const samples = new Uint8Array(70_000).fill(255);
    const histogram = buildSampleDensity(samples, UNIT_AXIS, 1);
    expect(histogram.counts[255]).toBe(70_000);
    expect(histogram.totals[0]).toBe(70_000);
    expect(histogram.sums[0]).toBe(70_000 * 255);

    const next = buildSampleDensity(Uint8Array.of(0, 2), UNIT_AXIS, 1, histogram);
    expect(next).toBe(histogram);
    expect(next.counts[255]).toBe(0);
    expect(next.counts[0]).toBe(1);
    expect(next.totals[0]).toBe(2);
    expect(next.sums[0]).toBe(2);
    expect(next.minima[0]).toBe(0);
    expect(next.maxima[0]).toBe(2);
  });

  it("computes the midpoint median, arithmetic mean and only unique modes", () => {
    const odd = buildSampleDensity(Uint8Array.of(17, 18, 19, 20, 20), UNIT_AXIS, 1);
    expect(getSampleDensityCenter(odd, 0, "median")).toBe(19);
    expect(getSampleDensityCenter(odd, 0, "average")).toBe(18.8);
    expect(getSampleDensityCenter(odd, 0, "mode")).toBe(20);
    expect(getSampleDensityCenter(odd, 0, "off")).toBeNull();

    const even = buildSampleDensity(Uint8Array.of(67, 67, 188, 188), UNIT_AXIS, 1);
    expect(getSampleDensityCenter(even, 0, "median")).toBe(127.5);
    expect(getSampleDensityCenter(even, 0, "mode")).toBeNull();
  });

  it("uses four actual visible samples per logical column at the inclusive zoom boundary", () => {
    expect(isSampleDensityEligible(7, UNIT_AXIS, 2)).toBe(false);
    expect(isSampleDensityEligible(8, UNIT_AXIS, 2.9)).toBe(true);
    expect(isSampleDensityEligible(9, UNIT_AXIS, 2)).toBe(true);
    expect(isSampleDensityEligible(16, { lo: 0.2, hi: 0.66 }, 2)).toBe(false);
    expect(isSampleDensityEligible(16, { lo: 0.2, hi: 0.67 }, 2)).toBe(true);
  });

  it("normalizes missing and malformed centre preferences to median", () => {
    expect([undefined, null, "invalid", {}, "median"].map(normalizeDensityCenter))
      .toEqual(["median", "median", "median", "median", "median"]);
    expect(["average", "mode", "off"].map(normalizeDensityCenter)).toEqual(["average", "mode", "off"]);
  });
});

describe("sample density raster", () => {
  it("leaves gaps transparent and highlights a lone remote spike", () => {
    const samples = new Uint8Array(100).fill(BASELINE);
    samples[99] = HIGH;
    const histogram = buildSampleDensity(samples, UNIT_AXIS, 1);
    const raster = render(histogram, "median");
    const alpha = alphas(raster);
    expect(alpha.filter(Boolean)).toHaveLength(2);
    expect(alpha[100]).toBeGreaterThan(alpha[160]!);
    expect(alpha[160]).toBeGreaterThanOrEqual(0.45 * 255);
    expect(raster.centerRows[0]).toBe(100);
    expect(raster.highEdgeRows[0]).toBe(160);
  });

  it("marks an isolated excursion spanning several samples, while nearby codes stay ordinary", () => {
    const samples = new Uint8Array(80).fill(BASELINE);
    samples.fill(HIGH, 4, 13);
    samples[24] = BASELINE + 4;
    const raster = render(buildSampleDensity(samples, UNIT_AXIS, 4));
    expect([...raster.highEdgeRows]).toEqual([160, -1, -1, -1]);
  });

  it("preserves PWM levels and suppresses a midpoint in the gap between equal levels", () => {
    const samples = new Uint8Array(100).fill(LOW);
    samples.fill(HIGH, 50);
    const histogram = buildSampleDensity(samples, UNIT_AXIS, 1);
    const median = render(histogram, "median");
    expect(alphas(median).filter(Boolean)).toHaveLength(2);
    expect(alphas(median)[40]).toBe(alphas(median)[160]);
    expect(median.centerRows[0]).toBe(-1);
    expect(render(histogram, "mode").centerRows[0]).toBe(-1);
    expect(render(histogram, "average").centerRows[0]).toBe(100);

    samples.fill(LOW, 50, 90);
    const pwm = render(buildSampleDensity(samples, UNIT_AXIS, 1), "median");
    expect(alphas(pwm)[40]).toBeGreaterThan(alphas(pwm)[160]!);
    expect(alphas(pwm)[160]).toBeGreaterThan(0);
    expect(pwm.centerRows[0]).toBe(40);
  });

  it("keeps ordinary edge opacity for a minority level supported by nearby columns", () => {
    const samples = new Uint8Array(16).fill(LOW);
    samples[1] = HIGH;
    samples[5] = HIGH;
    const raster = render(buildSampleDensity(samples, UNIT_AXIS, 4));
    expect(alphas(raster, 0)[160]).toBeGreaterThan(0);
    expect(alphas(raster, 1)[160]).toBeGreaterThan(0);
    expect([...raster.highEdgeRows]).toEqual([-1, -1, -1, -1]);
  });

  it("allows an even median between adjacent quantized levels", () => {
    const histogram = buildSampleDensity(Uint8Array.of(127, 128), UNIT_AXIS, 1);
    const raster = render(histogram, "median", UNIT_AXIS, 801);
    expect(alphas(raster)[402]).toBe(0);
    expect(raster.centerRows[0]).toBe(402);
  });

  it("renders constant voltage as just one occupied row with no separate edge markers", () => {
    const histogram = buildSampleDensity(new Uint8Array(100).fill(BASELINE), UNIT_AXIS, 1);
    const raster = render(histogram, "median");
    expect(alphas(raster).filter(Boolean)).toHaveLength(1);
    expect(raster.centerRows[0]).toBe(100);
    expect(raster.lowEdgeRows[0]).toBe(-1);
    expect(raster.highEdgeRows[0]).toBe(-1);
  });

  it("merges codes on each display row before shading", () => {
    const inputs = buildSampleDensity(Uint8Array.of(LOW, 87, HIGH), UNIT_AXIS, 1);
    const merged = buildSampleDensity(Uint8Array.of(LOW, LOW, HIGH), UNIT_AXIS, 1);
    expect(alphas(render(inputs, "off", UNIT_AXIS, 2))).toEqual(alphas(render(merged, "off", UNIT_AXIS, 2)));
  });

  it("clips off-screen extrema without overweighting interior rows or recalculating the centre", () => {
    const samples = new Uint8Array(100).fill(27);
    samples[98] = BASELINE;
    samples[99] = 227;
    const histogram = buildSampleDensity(samples, UNIT_AXIS, 1);
    const full = render(histogram, "median");
    expect(full.centerRows[0]).toBe(0);
    expect(alphas(full)[199]).toBeGreaterThan(0);

    const clipped = render(histogram, "median", { lo: 0.2, hi: 0.8 });
    const remaining = alphas(clipped).filter(Boolean);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toBeLessThan(0.45 * 255);
    expect(clipped.centerRows[0]).toBe(-1);
    expect(histogram.totals[0]).toBe(100);
    expect(getSampleDensityCenter(histogram, 0, "median")).toBe(27);
  });

  it("keeps alpha monotonic with row counts and recolours without changing statistics", () => {
    const codes = [47, 67, 107, 127, 187];
    const samples = Uint8Array.from(codes.flatMap((code, index) => Array<number>(index + 1).fill(code)));
    const histogram = buildSampleDensity(samples, UNIT_AXIS, 1);
    const raster = render(histogram);
    const alpha = alphas(raster);
    expect(alpha.filter(Boolean)).toHaveLength(codes.length);
    const interiorAlphas = codes.slice(1, -1).map((code) => alpha[Math.floor(screenByteToUnitY(code) * 200)]!);
    expect(interiorAlphas[0]).toBeLessThan(interiorAlphas[1]!);
    expect(interiorAlphas[1]).toBeLessThan(interiorAlphas[2]!);

    shadeSampleDensityRgba(histogram, UNIT_AXIS, "off", [100, 50, 25], raster);
    expect(alphas(raster)).toEqual(alpha);
    expect([...raster.rgba.slice(40 * 4, 40 * 4 + 3)]).toEqual([100, 50, 25]);
    expect(histogram.totals[0]).toBe(samples.length);
  });

  it("samples a single Density column identically to buildSampleDensity across centre modes and zoom", () => {
    const samples = Uint8Array.from({ length: 120 }, (_, i) => 60 + ((i * 17) % 130));
    for (const xView of [UNIT_AXIS, { lo: 0.2, hi: 0.8 }] as const) {
      const bins = 6;
      const histogram = buildSampleDensity(samples, xView, bins);
      for (let col = 0; col < bins; col++) {
        const screenX = (col + 0.5) / bins;
        for (const center of ["median", "average", "mode", "off"] as const) {
          const single = sampleDensityColumnAtScreenX(samples, xView, bins, screenX, center);
          expect(single).not.toBeNull();
          expect(single!.column).toBe(col);
          expect(single!.count).toBe(histogram.totals[col]);
          expect(single!.minCode).toBe(histogram.minima[col]);
          expect(single!.maxCode).toBe(histogram.maxima[col]);
          expect(single!.centerCode).toBe(getSampleDensityCenter(histogram, col, center));
        }
      }
    }
  });
});
