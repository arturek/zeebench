import { describe, expect, it } from "vitest";
import { extractXyData } from "../dsp/xy.ts";
import {
  DEFAULT_MANUAL_SCALE,
  resolveCaptureScale,
  type CaptureItem,
  type ResolvedScale,
} from "../model/capture.ts";
import {
  PERSIST_XY_SIZE,
  PERSIST_YT_HEIGHT,
  PERSIST_YT_WIDTH,
  PhosphorPersistenceAccumulator,
  formatPersistenceShortLabel,
  normalizePersistenceMode,
  replayWaveformPersistence,
  shadePersistenceRgba,
} from "./persistence.ts";

function makeScale(overrides: Partial<ResolvedScale> = {}): ResolvedScale {
  return {
    vPerDivCh1: 1,
    vPerDivCh2: 1,
    vOffCh1: 0,
    vOffCh2: 0,
    tPerDivMs: 1,
    fromMetadata: true,
    probeCh1: "1X",
    probeCh2: "1X",
    couplingCh1: "DC",
    couplingCh2: "DC",
    ...overrides,
  };
}

function makeEnvelopeCapture(
  ch1Min: Uint8Array,
  ch1Max: Uint8Array,
  ch2Min?: Uint8Array,
  ch2Max?: Uint8Array,
): CaptureItem {
  return {
    id: "live-envelope-preview",
    kind: "live-envelope",
    title: "Live Envelope",
    createdAt: "2026-12-07T00:00:00.000Z",
    deviceModel: "DSO3D12",
    rawBytes: new Uint8Array(0),
    ch1: { kind: "envelope", min: ch1Min, max: ch1Max },
    ch2: ch2Min && ch2Max ? { kind: "envelope", min: ch2Min, max: ch2Max } : null,
    visibleRange: null,
    scopeState: null,
    lcd: null,
  };
}

function makeSampleCapture(
  ch1Samples: Uint8Array,
  ch2Samples?: Uint8Array,
  visibleRange?: { start: number; end: number } | null,
): CaptureItem {
  return {
    id: "live-fpga-preview",
    kind: "fpga-dump",
    title: "Live FPGA",
    createdAt: "2026-12-07T00:00:00.000Z",
    deviceModel: "DSO3D12",
    rawBytes: new Uint8Array(0),
    ch1: { kind: "raw", samples: ch1Samples },
    ch2: ch2Samples ? { kind: "raw", samples: ch2Samples } : null,
    visibleRange: visibleRange ?? null,
    scopeState: null,
    lcd: null,
  };
}

describe("Multi-frame digital-phosphor persistence accumulator", () => {
  it("normalizes persistence modes and formats short labels safely", () => {
    expect(normalizePersistenceMode("off")).toBe("off");
    expect(normalizePersistenceMode("1s")).toBe("1s");
    expect(normalizePersistenceMode("3s")).toBe("3s");
    expect(normalizePersistenceMode("10s")).toBe("10s");
    expect(normalizePersistenceMode("infinite")).toBe("infinite");
    expect(normalizePersistenceMode("bogus")).toBe("off");
    expect(normalizePersistenceMode(undefined)).toBe("off");

    expect(formatPersistenceShortLabel("infinite")).toBe("∞");
    expect(formatPersistenceShortLabel("3s")).toBe("3s");
    expect(formatPersistenceShortLabel("off")).toBe("Off");
  });

  it("accumulates multiple jittered FM chirp envelope sweeps without vertical breaks", () => {
    const acc = new PhosphorPersistenceAccumulator();
    const scale = makeScale();
    const cols = 300;

    // 6 sweeps of an FM chirp with different trigger phases + a shared baseline segment
    for (let sweep = 0; sweep < 6; sweep++) {
      const phase = sweep * 0.85;
      const mn = new Uint8Array(cols);
      const mx = new Uint8Array(cols);
      for (let i = 0; i < cols; i++) {
        const t = (i / (cols - 1)) * 2 * Math.PI + phase;
        // Make columns 0..20 constant DC (128) so all 6 sweeps overlap there
        const y = i <= 20 ? 128 : Math.round(128 - 65 * Math.sin(t + 3 * Math.sin(2 * t)));
        mn[i] = y;
        mx[i] = y;
      }
      const cap = makeEnvelopeCapture(mn, mx);
      const count = acc.accumulateYt(cap, scale, true, "infinite", 1000 + sweep * 40);
      expect(count).toBe(sweep + 1);
    }

    // Requires >= 2 sweeps to activate multi-frame render data
    const render = acc.getRenderData("yt", "infinite");
    expect(render).not.toBeNull();
    expect(render!.frameCount).toBe(6);
    expect(render!.ch1).not.toBeNull();
    expect(render!.ch2).toBeNull();

    const ch1 = render!.ch1!;
    expect(ch1.width).toBe(PERSIST_YT_WIDTH);
    expect(ch1.height).toBe(PERSIST_YT_HEIGHT);

    // Shared DC segment (gx = 10, y = 128) should have density ~6 (all 6 sweeps)
    const sharedHit = ch1.counts[128 * PERSIST_YT_WIDTH + 10]!;
    expect(sharedHit).toBeCloseTo(6, 3);

    // Verify steep envelope jump has continuous vertical bridging (no empty row gaps)
    const jumpAcc = new PhosphorPersistenceAccumulator();
    const stepMin = new Uint8Array(cols).fill(60);
    const stepMax = new Uint8Array(cols).fill(60);
    for (let i = 150; i < cols; i++) {
      stepMin[i] = 190;
      stepMax[i] = 190;
    }
    const stepCap = makeEnvelopeCapture(stepMin, stepMax);
    jumpAcc.accumulateYt(stepCap, scale, true, "infinite", 1000);
    jumpAcc.accumulateYt(stepCap, scale, true, "infinite", 1040);
    const stepPlane = jumpAcc.getRenderData("yt", "infinite")!.ch1!;
    // Check that intermediate rows between 60 and 190 around gx ~ 300 were bridged
    let bridgedRows = 0;
    for (let y = 70; y <= 180; y++) {
      let rowHit = false;
      for (let x = 296; x <= 304; x++) {
        if (stepPlane.counts[y * PERSIST_YT_WIDTH + x]! > 0) {
          rowHit = true;
          break;
        }
      }
      if (rowHit) bridgedRows++;
    }
    expect(bridgedRows).toBe(111);
  });

  it("preserves accumulated persistence when Live Fast envelope transitions to 60k FPGA dump", () => {
    const acc = new PhosphorPersistenceAccumulator();
    const scale = makeScale();

    // 4 Live Fast (300-col envelope) sweeps at y = 128
    const envMin = new Uint8Array(300).fill(128);
    const envMax = new Uint8Array(300).fill(128);
    const envCap = makeEnvelopeCapture(envMin, envMax);
    for (let k = 0; k < 4; k++) {
      acc.accumulateYt(envCap, scale, true, "infinite", 1000 + k * 40);
    }
    expect(acc.frameCount).toBe(4);

    // Stop Live Fast -> auto-fetch 60k FPGA dump with visibleRange (Screen Window enabled)
    const fpgaSamples = new Uint8Array(60000).fill(128);
    // Inject a single rare spike inside the visible window
    fpgaSamples[30000] = 60;
    const fpgaCap = makeSampleCapture(fpgaSamples, undefined, { start: 28800, end: 31200 });
    acc.accumulateYt(fpgaCap, scale, true, "infinite", 1200);

    // Should keep all 4 previous sweeps + add the 5th (normalized on the same [0, 1] per-sweep scale)
    expect(acc.frameCount).toBe(5);
    const plane = acc.getRenderData("yt", "infinite")!.ch1!;
    expect(plane.maxCount).toBeCloseTo(5.0, 2);
    // Unperturbed baseline column gets ~+0.9..+1.0 from the 60k sweep -> ~4.9..5.0 total
    const baselineHit = plane.counts[128 * PERSIST_YT_WIDTH + 100]!;
    expect(baselineHit).toBeGreaterThan(4.8);
    expect(baselineHit).toBeLessThanOrEqual(5.001);
    // Rare spike at y = 60, x = 300 should be visible (> 0) and fainter than the 5-sweep baseline
    const spikeHit = plane.counts[60 * PERSIST_YT_WIDTH + 300]!;
    expect(spikeHit).toBeGreaterThan(0);
    expect(spikeHit).toBeLessThan(baselineHit);
  });

  it("applies time-based exponential decay in 1s/3s/10s modes and holds steady in infinite mode", () => {
    const scale = makeScale();
    const capTop = makeEnvelopeCapture(new Uint8Array(300).fill(80), new Uint8Array(300).fill(80));
    const capBot = makeEnvelopeCapture(new Uint8Array(300).fill(180), new Uint8Array(300).fill(180));

    // 1s decay: after 1.0 second, old trace decays by exp(-1) ~= 0.3679
    const decayAcc = new PhosphorPersistenceAccumulator();
    decayAcc.accumulateYt(capTop, scale, true, "1s", 1000);
    decayAcc.accumulateYt(capBot, scale, true, "1s", 2000);
    const decayPlane = decayAcc.getRenderData("yt", "1s")!.ch1!;
    const oldVal = decayPlane.counts[80 * PERSIST_YT_WIDTH + 300]!;
    const newVal = decayPlane.counts[180 * PERSIST_YT_WIDTH + 300]!;
    expect(oldVal).toBeCloseTo(Math.exp(-1), 2);
    expect(newVal).toBeCloseTo(1.0, 2);

    // Infinite mode: old trace stays at 1.0 after 10 seconds
    const infAcc = new PhosphorPersistenceAccumulator();
    infAcc.accumulateYt(capTop, scale, true, "infinite", 1000);
    infAcc.accumulateYt(capBot, scale, true, "infinite", 11000);
    const infPlane = infAcc.getRenderData("yt", "infinite")!.ch1!;
    expect(infPlane.counts[80 * PERSIST_YT_WIDTH + 300]!).toBeCloseTo(1.0, 4);
    expect(infPlane.counts[180 * PERSIST_YT_WIDTH + 300]!).toBeCloseTo(1.0, 4);
  });

  it("auto-resets when scope scale changes and resets cleanly on clear()", () => {
    const acc = new PhosphorPersistenceAccumulator();
    const cap = makeEnvelopeCapture(new Uint8Array(300).fill(128), new Uint8Array(300).fill(128));
    acc.accumulateYt(cap, makeScale({ tPerDivMs: 1 }), true, "infinite", 1000);
    acc.accumulateYt(cap, makeScale({ tPerDivMs: 1 }), true, "infinite", 1040);
    expect(acc.frameCount).toBe(2);

    // Timebase changes from 1 ms/div to 5 ms/div -> resets to frame 1
    acc.accumulateYt(cap, makeScale({ tPerDivMs: 5 }), true, "infinite", 1080);
    expect(acc.frameCount).toBe(1);
    expect(acc.getRenderData("yt", "infinite")).toBeNull();

    // Explicit clear resets completely
    acc.clear();
    expect(acc.frameCount).toBe(0);
  });

  it("replays a history window using capture timestamps in Y-T and XY", async () => {
    const first = makeSampleCapture(new Uint8Array(8).fill(80), new Uint8Array(8).fill(128));
    const selected = {
      ...makeSampleCapture(new Uint8Array(8).fill(180), new Uint8Array(8).fill(128)),
      createdAt: "2026-12-07T00:00:01.000Z",
    };
    const signal = new AbortController().signal;
    const options = {
      mode: "1s",
      manualScale: DEFAULT_MANUAL_SCALE,
      useVisibleSlice: true,
      xySwapAxes: false,
    } as const;

    expect(await replayWaveformPersistence([first], { ...options, plotMode: "yt" }, signal))
      .toBeNull();
    const yt = await replayWaveformPersistence([first, selected], { ...options, plotMode: "yt" }, signal);
    expect(yt?.frameCount).toBe(2);
    expect(yt?.ch1?.counts[80 * PERSIST_YT_WIDTH + 300]).toBeCloseTo(Math.exp(-1));
    expect(yt?.ch1?.counts[180 * PERSIST_YT_WIDTH + 300]).toBeCloseTo(1);

    const xy = await replayWaveformPersistence([first, selected], { ...options, plotMode: "xy" }, signal);
    expect(xy?.frameCount).toBe(2);
    expect(xy?.xy?.counts[128 * PERSIST_XY_SIZE + 175]).toBeCloseTo(Math.exp(-1));
    expect(xy?.xy?.counts[128 * PERSIST_XY_SIZE + 75]).toBeCloseTo(1);
  });

  it("accumulates XY (Lissajous) multi-frame sweeps with proper horizontal orientation", () => {
    const acc = new PhosphorPersistenceAccumulator();
    const n = 256;

    // Two XY frames: sweep 1 has positive X (xByte = 50 -> right half gx = 205), y = 128
    const makeXyFrame = (xConst: number, yConst: number): CaptureItem =>
      makeSampleCapture(new Uint8Array(n).fill(xConst), new Uint8Array(n).fill(yConst));

    const cap1 = makeXyFrame(50, 128);
    const cap2 = makeXyFrame(200, 128);
    const scale1 = resolveCaptureScale(cap1, DEFAULT_MANUAL_SCALE);
    const xy1 = extractXyData(cap1, scale1, true, false);
    const xy2 = extractXyData(cap2, scale1, true, false);

    acc.accumulateXy(xy1, scale1, false, false, "infinite", 1000);
    acc.accumulateXy(xy2, scale1, false, false, "infinite", 1040);

    const render = acc.getRenderData("xy", "infinite");
    expect(render).not.toBeNull();
    expect(render!.xy).not.toBeNull();
    expect(render!.xy!.width).toBe(PERSIST_XY_SIZE);
    // xByte = 50 -> gx = 255 - 50 = 205; xByte = 200 -> gx = 255 - 200 = 55
    expect(render!.xy!.counts[128 * PERSIST_XY_SIZE + 205]!).toBeGreaterThan(0);
    expect(render!.xy!.counts[128 * PERSIST_XY_SIZE + 55]!).toBeGreaterThan(0);
  });

  it("shades dark and light persistence planes with faded decay trails and bright hot cores", () => {
    const plane = {
      width: 4,
      height: 1,
      counts: new Float32Array([0, 0.25, 1.0, 20.0]),
      maxCount: 20.0,
    };

    const darkDecay = shadePersistenceRgba(plane, [232, 232, 0], "3s", "dark");
    // Pixel 0 (empty): transparent
    expect(darkDecay[3]).toBe(0);
    // Pixel 1 (decayed < 1): fainter alpha than Pixel 2 (fresh 1.0)
    expect(darkDecay[1 * 4 + 3]!).toBeGreaterThan(0);
    expect(darkDecay[1 * 4 + 3]!).toBeLessThan(darkDecay[2 * 4 + 3]!);
    // Pixel 3 (dense core 20.0): brightest alpha & hot-core blue channel lifted above 0
    expect(darkDecay[3 * 4 + 3]!).toBeGreaterThan(darkDecay[2 * 4 + 3]!);
    expect(darkDecay[3 * 4 + 2]!).toBeGreaterThan(0);

    const lightInf = shadePersistenceRgba(plane, [180, 130, 0], "infinite", "light");
    expect(lightInf[3]).toBe(0);
    // On light theme, dense core deepens rather than washing out toward 255 white
    expect(lightInf[3 * 4]!).toBeLessThanOrEqual(180);
    expect(lightInf[3 * 4 + 3]!).toBeGreaterThan(lightInf[2 * 4 + 3]!);
  });
});
