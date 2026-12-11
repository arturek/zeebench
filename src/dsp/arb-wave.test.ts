import { describe, expect, it } from "vitest";
import type { CaptureItem } from "../model/capture.ts";
import {
  ARB_PRESETS,
  ARB_WAVE_LEN,
  createWaveHistory,
  drawWaveSegment,
  evaluateFormulaWave,
  exportWaveCsv,
  extractWaveFromCapture,
  formatGenFreqHz,
  generatePresetWave,
  invertWave,
  normalizeWave,
  parseImportedWave,
  pushWaveHistory,
  redoWaveHistory,
  reverseWave,
  shiftWavePhase,
  smoothWave,
  undoWaveHistory,
  wavesEqual,
} from "./arb-wave.ts";

function makeTestCapture(samples: Uint8Array, visibleRange?: { start: number; end: number }): CaptureItem {
  return {
    id: "test-cap",
    kind: "fpga-dump",
    title: "Test Capture",
    createdAt: "2026-01-01T00:00:00.000Z",
    deviceModel: "DSO3D12",
    rawBytes: new Uint8Array(0),
    ch1: { kind: "raw", samples },
    ch2: null,
    visibleRange: visibleRange ?? null,
    scopeState: null,
    lcd: null,
  };
}

describe("arb-wave presets and transforms", () => {
  it("synthesizes all presets as 256-byte tables in [0..255]", () => {
    for (const preset of ARB_PRESETS) {
      const wave = generatePresetWave(preset.id);
      expect(wave.length).toBe(ARB_WAVE_LEN);
      let min = 255;
      let max = 0;
      for (const v of wave) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
      expect(max - min).toBeGreaterThan(200);
    }
  });

  it("applies invert, reverse, phase shift, smooth, normalize, and segment drawing", () => {
    const saw = generatePresetWave("sawtooth");
    expect(saw[0]).toBe(0);
    expect(saw[255]).toBe(255);

    const inv = invertWave(saw);
    expect(inv[0]).toBe(255);
    expect(inv[255]).toBe(0);

    const rev = reverseWave(saw);
    expect(rev[0]).toBe(255);
    expect(rev[255]).toBe(0);

    const shifted = shiftWavePhase(saw, 64);
    expect(shifted[64]).toBe(0);
    expect(shifted[0]).toBe(192);

    const flat = new Uint8Array(ARB_WAVE_LEN).fill(100);
    flat[10] = 150;
    const norm = normalizeWave(flat);
    expect(norm[0]).toBe(0);
    expect(norm[10]).toBe(255);

    const sm = smoothWave(generatePresetWave("square"));
    expect(sm[127]).toBe(191);
    expect(sm[128]).toBe(64);

    const seg = drawWaveSegment(new Uint8Array(ARB_WAVE_LEN), 10, 0, 20, 100);
    expect(seg[10]).toBe(0);
    expect(seg[15]).toBe(50);
    expect(seg[20]).toBe(100);
  });
});

describe("arb-wave safe math formula parser", () => {
  it("evaluates trigonometric, exponential, and multi-arg functions accurately", () => {
    const sinRes = evaluateFormulaWave("sin(t)", false);
    expect(sinRes.samples[0]).toBe(128);
    expect(sinRes.samples[64]).toBe(255);
    expect(sinRes.samples[192]).toBe(0);

    const clamped = evaluateFormulaWave("clamp(2 * sin(t), -0.5, 0.5)", false);
    expect(clamped.maxRaw).toBeCloseTo(0.5, 5);
    expect(clamped.minRaw).toBeCloseTo(-0.5, 5);

    const powRes = evaluateFormulaWave("2^-1 + 0*x", false);
    expect(powRes.minRaw).toBeCloseTo(0.5, 5);

    const sincRes = evaluateFormulaWave("sinc(6*(x - 0.5))", true);
    expect(Math.max(...sincRes.samples)).toBe(255);
    expect(Math.min(...sincRes.samples)).toBe(0);
  });

  it("rejects unknown identifiers, malformed syntax, and unsafe inputs", () => {
    expect(() => evaluateFormulaWave("")).toThrow();
    expect(() => evaluateFormulaWave("window")).toThrow();
    expect(() => evaluateFormulaWave("eval(1)")).toThrow();
    expect(() => evaluateFormulaWave("sin(t")).toThrow();
    expect(() => evaluateFormulaWave("clamp(1, 2)")).toThrow();
  });
});

describe("arb-wave capture replay and file import/export", () => {
  it("replays calibrated ADC and inverted screen ramps with the same rising polarity", () => {
    const rising = Uint8Array.from({ length: ARB_WAVE_LEN }, (_, i) => i);
    const adc = makeTestCapture(rising);
    adc.ch1!.calibration = { zeroCode: 128, voltsPerCode: 0.01 };
    const screen = makeTestCapture(rising.map((code) => 255 - code));
    const options = { channel: 1, autoNormalize: false } as const;
    expect(extractWaveFromCapture(adc, options)).toEqual(rising);
    expect(extractWaveFromCapture(screen, options)).toEqual(rising);
  });

  it("extracts and inverts screen coordinates from raw FPGA captures and cursor subranges", () => {
    // 1024-sample ramp from screen top (0 -> DAC 255) to bottom (255 -> DAC 0)
    const raw = new Uint8Array(1024);
    for (let i = 0; i < raw.length; i++) {
      raw[i] = Math.round((i / (raw.length - 1)) * 255);
    }
    const cap = makeTestCapture(raw);
    const wave = extractWaveFromCapture(cap, { channel: 1, autoNormalize: false });
    expect(wave.length).toBe(ARB_WAVE_LEN);
    expect(wave[0]).toBeGreaterThan(250);
    expect(wave[255]).toBeLessThan(5);

    // Subrange extraction with upsampling + auto-normalization
    const sub = extractWaveFromCapture(cap, {
      channel: 1,
      unitRange: { start: 0.25, end: 0.35 },
      autoNormalize: true,
    });
    expect(sub[0]).toBe(255);
    expect(sub[255]).toBe(0);
  });

  it("extracts waveform from 300-column envelope captures", () => {
    const min = new Uint8Array(300).fill(60);
    const max = new Uint8Array(300).fill(80);
    min.fill(180, 150);
    max.fill(200, 150);
    const cap: CaptureItem = {
      ...makeTestCapture(new Uint8Array(0)),
      kind: "live-envelope",
      ch1: { kind: "envelope", min, max },
    };
    const wave = extractWaveFromCapture(cap, { channel: 1, autoNormalize: true });
    expect(wave[0]).toBe(255);
    expect(wave[255]).toBe(0);
  });

  it("round-trips 256-byte .bin and CSV files and formats frequencies", () => {
    const wave = generatePresetWave("ecg");
    const csv = exportWaveCsv(wave);
    const fromCsv = parseImportedWave(new TextEncoder().encode(csv), "ecg.csv");
    expect(fromCsv).toEqual(wave);

    const fromBin = parseImportedWave(wave, "custom.bin");
    expect(fromBin).toEqual(wave);

    expect(formatGenFreqHz(1000)).toBe("1.000 kHz");
    expect(formatGenFreqHz(2_500_000)).toBe("2.500 MHz");
    expect(formatGenFreqHz(42.5)).toBe("42.5 Hz");
  });
});

describe("arb-wave undo/redo history", () => {
  it("records changes, ignores no-op pushes, supports undo/redo, and trims to maxEntries", () => {
    const sine = generatePresetWave("sine");
    const square = generatePresetWave("square");
    const tri = generatePresetWave("triangle");
    const saw = generatePresetWave("sawtooth");

    let h = createWaveHistory(sine);
    expect(h.past.length).toBe(0);
    expect(h.future.length).toBe(0);

    // No-op push should not add an entry
    const same = pushWaveHistory(h, sine.slice());
    expect(same).toBe(h);

    h = pushWaveHistory(h, square, 2);
    h = pushWaveHistory(h, tri, 2);
    h = pushWaveHistory(h, saw, 2);
    // Max 2 past entries retained (square, tri)
    expect(h.past.length).toBe(2);
    expect(wavesEqual(h.present, saw)).toBe(true);
    expect(wavesEqual(h.past[0]!, square)).toBe(true);
    expect(wavesEqual(h.past[1]!, tri)).toBe(true);

    h = undoWaveHistory(h);
    expect(wavesEqual(h.present, tri)).toBe(true);
    expect(h.future.length).toBe(1);

    h = undoWaveHistory(h);
    expect(wavesEqual(h.present, square)).toBe(true);
    expect(h.past.length).toBe(0);
    expect(h.future.length).toBe(2);

    // Extra undo at beginning is a no-op
    expect(undoWaveHistory(h)).toBe(h);

    h = redoWaveHistory(h);
    expect(wavesEqual(h.present, tri)).toBe(true);
    expect(h.future.length).toBe(1);

    // New edit clears redo future
    h = pushWaveHistory(h, sine, 2);
    expect(h.future.length).toBe(0);
    expect(wavesEqual(h.present, sine)).toBe(true);
  });
});
