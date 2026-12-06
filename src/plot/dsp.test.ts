import { describe, expect, it } from "vitest";
import { UNIT_VIEW } from "./decimate.ts";
import {
  blackmanSincAt,
  blackmanSincFloatAt,
  buildPhosphorDensity,
  buildPhosphorDensityFloat,
  interpolateSincCurve,
  shadePhosphorRgba,
} from "./dsp.ts";
import { getScopePalette, parseHexColor } from "./scope-canvas.ts";

describe("Clean-room DSP: Blackman-sinc interpolation & Phosphor density", () => {
  it("preserves exact integer sample values and unity DC gain in blackmanSincAt", () => {
    const flat = new Uint8Array(32).fill(142);
    expect(blackmanSincAt(flat, 10)).toBe(142);
    expect(blackmanSincAt(flat, 10.35)).toBeCloseTo(142, 4);
    expect(blackmanSincAt(flat, 10.75)).toBeCloseTo(142, 4);

    // Band-limited sine wave reconstruction accuracy
    const sine = new Uint8Array(64);
    for (let i = 0; i < sine.length; i++) {
      sine[i] = Math.round(127 + 60 * Math.sin((2 * Math.PI * i) / 16));
    }
    const mid = blackmanSincAt(sine, 20.5);
    const exact = 127 + 60 * Math.sin((2 * Math.PI * 20.5) / 16);
    expect(Math.abs(mid - exact)).toBeLessThan(1.5);
  });

  it("produces smooth resampled curves across sub-ranges", () => {
    const samples = Uint8Array.from([50, 100, 150, 200, 150, 100, 50]);
    const curve = interpolateSincCurve(samples, 0, 1, 61);
    expect(curve.length).toBe(61);
    expect(curve[0]).toBeCloseTo(50, 3);
    expect(curve[60]).toBeCloseTo(50, 3);
  });

  it("accumulates phosphor hit counts and shades dense bands brighter than rare hits", () => {
    const samples = new Uint8Array(1000).fill(127);
    samples[500] = 50; // single spike

    const buf = buildPhosphorDensity(samples, UNIT_VIEW, 200, 100);
    expect(buf.maxCount).toBeGreaterThan(5);

    const rgba = shadePhosphorRgba(buf, [232, 232, 0]);
    expect(rgba.length).toBe(200 * 100 * 4);
    // Count non-transparent pixels
    let lit = 0;
    for (let i = 3; i < rgba.length; i += 4) {
      if ((rgba[i] ?? 0) > 0) lit++;
    }
    expect(lit).toBeGreaterThan(100);
  });

  it("parses custom hex trace colors and overrides theme palette RGB for phosphor", () => {
    expect(parseHexColor("#22c55e")).toEqual([34, 197, 94]);
    expect(parseHexColor("#f0a")).toEqual([255, 0, 170]);
    expect(parseHexColor("not-a-color")).toBeNull();

    const darkDefault = getScopePalette("dark");
    const lightDefault = getScopePalette("light");
    expect(darkDefault.ch1).not.toBe(lightDefault.ch1);

    const custom = getScopePalette("dark", "#22c55e", "#ec4899", "#f97316");
    expect(custom.ch1).toBe("#22c55e");
    expect(custom.ch1Rgb).toEqual([34, 197, 94]);
    expect(custom.ch2).toBe("#ec4899");
    expect(custom.ch2Rgb).toEqual([236, 72, 153]);
    expect(custom.math).toBe("#f97316");
    expect(custom.mathRgb).toEqual([249, 115, 22]);

    // Invalid custom hex gracefully falls back to theme default
    const fallback = getScopePalette("light", "invalid", null, "bad");
    expect(fallback.ch1).toBe(lightDefault.ch1);
    expect(fallback.ch2).toBe(lightDefault.ch2);
    expect(fallback.math).toBe(lightDefault.math);
  });

  it("supports unclamped Float32 sinc interpolation and phosphor density for Math traces", () => {
    const arr = new Float32Array(32).fill(-12.5);
    expect(blackmanSincFloatAt(arr, 10.4)).toBeCloseTo(-12.5, 4);

    const wave = new Float32Array(200);
    for (let i = 0; i < wave.length; i++) {
      wave[i] = Math.sin((2 * Math.PI * i) / 40);
    }
    const buf = buildPhosphorDensityFloat(wave, (v) => 0.5 - v / 8, UNIT_VIEW, 100, 60);
    expect(buf.maxCount).toBeGreaterThan(0);
  });
});
