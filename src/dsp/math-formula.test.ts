import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANUAL_SCALE,
  captureFromAscii,
  resolveCaptureScale,
  type CaptureItem,
} from "../model/capture.ts";
import {
  MATH_FORMULA_DEFAULT,
  computeMathTrace,
  computeMathTraces,
  createMathChannelConfig,
  getMathFormulaError,
  normalizeMathChannel,
  type MathChannelConfig,
} from "./math.ts";

const N = 120;

function makeCapture(withCh2 = true): CaptureItem {
  const ch1 = new Uint8Array(N);
  const ch2 = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    ch1[i] = 127 + Math.round(50 * Math.sin((i / N) * 2 * Math.PI));
    ch2[i] = 100 + (i % 20);
  }
  const cap = captureFromAscii({ ch1, ch2 }, new Uint8Array());
  return withCh2 ? cap : { ...cap, ch2: null };
}

const manual = { ...DEFAULT_MANUAL_SCALE, vPerDivCh1: 2, vPerDivCh2: 1, tPerDivMs: 1 };

function fn(slot: number, formula: string, extra: Partial<MathChannelConfig> = {}): MathChannelConfig {
  return createMathChannelConfig(slot, { enabled: true, op: "func", formula, filter: "none", ...extra });
}

describe("formula Math Channels", () => {
  it("generates a periodic waveform spanning the record", () => {
    const cap = makeCapture();
    const scale = resolveCaptureScale(cap, manual);
    // 12 ms record; 1 kHz -> 12 whole periods
    const tr = computeMathTrace(cap, scale, fn(1, MATH_FORMULA_DEFAULT, { freqHz: 1000 }), false);
    expect(tr).not.toBeNull();
    expect(tr!.samples.length).toBe(N);
    expect(tr!.unit).toBe("V");
    expect(tr!.stats.max).toBeGreaterThan(0.95);
    expect(tr!.stats.min).toBeLessThan(-0.95);
  });

  it("aligns t to the supplied time zero", () => {
    const cap = makeCapture();
    const scale = resolveCaptureScale(cap, manual);
    const traces = computeMathTraces(cap, scale, [fn(1, "t")], false, 0.5);
    const s = traces[0]!.samples;
    const span = 0.012;
    expect(s[0]).toBeCloseTo(-span / 2, 6);
    expect(s[N - 1]).toBeCloseTo(span / 2, 6);
    expect(Math.abs(s[Math.floor(N / 2)]!)).toBeLessThan(span / N);
  });

  it("formula ch1 equals the plain CH1 op", () => {
    const cap = makeCapture();
    const scale = resolveCaptureScale(cap, manual);
    const a = computeMathTrace(cap, scale, fn(1, "ch1"), false)!;
    const b = computeMathTrace(
      cap,
      scale,
      createMathChannelConfig(2, { enabled: true, op: "ch1", filter: "none" }),
      false,
    )!;
    for (let i = 0; i < N; i++) expect(a.samples[i]).toBeCloseTo(b.samples[i]!, 5);
  });

  it("chains math channels as sources regardless of list order", () => {
    const cap = makeCapture();
    const scale = resolveCaptureScale(cap, manual);
    const m1 = fn(1, "2*ch1");
    const m2 = fn(2, "m1 - ch1");
    const ch1 = computeMathTrace(cap, scale, fn(3, "ch1"), false)!;
    for (const list of [[m1, m2], [m2, m1]]) {
      const traces = computeMathTraces(cap, scale, list, false);
      expect(traces.length).toBe(2);
      const t2 = traces.find((t) => t.id === "m2")!;
      for (let i = 0; i < N; i++) expect(t2.samples[i]).toBeCloseTo(ch1.samples[i]!, 4);
    }
  });

  it("rejects cycles, self references and syntax errors", () => {
    const cap = makeCapture();
    const scale = resolveCaptureScale(cap, manual);
    expect(computeMathTraces(cap, scale, [fn(1, "m2"), fn(2, "m1")], false)).toEqual([]);
    expect(computeMathTrace(cap, scale, fn(1, "m1 + 1"), false)).toBeNull();
    expect(computeMathTrace(cap, scale, fn(1, "sin("), false)).toBeNull();
    expect(getMathFormulaError("sin(")).not.toBeNull();
    expect(getMathFormulaError("sin(tau*f*t) + ch1 - m3")).toBeNull();
  });

  it("returns null when referencing a missing channel", () => {
    const cap = makeCapture(false);
    const scale = resolveCaptureScale(cap, manual);
    expect(computeMathTrace(cap, scale, fn(1, "ch2"), false)).toBeNull();
    expect(computeMathTrace(cap, scale, fn(1, "ch1"), false)).not.toBeNull();
  });

  it("normalizes formula and frequency fields", () => {
    const kept = normalizeMathChannel({ op: "func", formula: "ch1*2", freqHz: 50 }, 0);
    expect(kept.op).toBe("func");
    expect(kept.formula).toBe("ch1*2");
    expect(kept.freqHz).toBe(50);
    const dflt = normalizeMathChannel({}, 0);
    expect(dflt.formula).toBe(MATH_FORMULA_DEFAULT);
    expect(dflt.freqHz).toBe(1000);
    expect(normalizeMathChannel({ freqHz: -1 }, 0).freqHz).toBe(1000);
    expect(normalizeMathChannel({ freqHz: Number.NaN }, 0).freqHz).toBe(1000);
  });
});
