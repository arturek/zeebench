import { describe, expect, it } from "vitest";
import { DEFAULT_MANUAL_SCALE, resolveCaptureScale, type CaptureItem } from "../model/capture.ts";
import { PIXELS_PER_DIV, SCREEN_CENTER_ADC } from "../parsers/units.ts";
import {
  DEFAULT_FFT_CONFIG,
  buildWindow,
  computeCaptureFft,
  computeChannelFft,
  dbvToDbmOffset,
  exportFftCsv,
  fftFreqToUnitX,
  fftRadix2,
  fftUnitXToFreq,
  fftUnitYToValue,
  fftValueToUnitY,
  normalizeFftConfig,
  sampleFftAtScreenX,
  sampleFftAtUnitX,
  type FftConfig,
  type FftWindowKind,
} from "./fft.ts";

function makeSine(n: number, sampleRateHz: number, freqHz: number, vRms: number, dcV = 0): Float32Array {
  const amp = vRms * Math.SQRT2;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = dcV + amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRateHz);
  }
  return out;
}

function voltsToScreenByte(volts: number, vPerDiv: number): number {
  const px = (volts / vPerDiv) * PIXELS_PER_DIV;
  return Math.max(0, Math.min(255, Math.round(SCREEN_CENTER_ADC - px)));
}

describe("fftRadix2", () => {
  it("transforms a unit impulse into flat magnitude 1 across all bins", () => {
    const n = 64;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    re[0] = 1;
    fftRadix2(re, im);
    for (let k = 0; k < n; k++) {
      expect(re[k]).toBeCloseTo(1, 10);
      expect(im[k]).toBeCloseTo(0, 10);
    }
  });

  it("satisfies Parseval's theorem on arbitrary real signals", () => {
    const n = 512;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    let timeEnergy = 0;
    for (let i = 0; i < n; i++) {
      const v = Math.sin(0.17 * i) + 0.4 * Math.cos(0.93 * i) - 0.25;
      re[i] = v;
      timeEnergy += v * v;
    }
    fftRadix2(re, im);
    let freqEnergy = 0;
    for (let k = 0; k < n; k++) {
      freqEnergy += re[k]! * re[k]! + im[k]! * im[k]!;
    }
    expect(freqEnergy / n).toBeCloseTo(timeEnergy, 8);
  });
});

describe("window amplitude calibration & units", () => {
  it.each<FftWindowKind>(["rectangular", "hann", "blackman", "flattop"])(
    "calibrates a 1.0 Vrms coherent tone to 0.0 dBV with %s window",
    (win) => {
      const fs = 100_000;
      const n = 4096;
      // Exact bin 256 -> 6250 Hz
      const freq = (256 * fs) / n;
      const sig = makeSine(n, fs, freq, 1.0);
      const cfg: FftConfig = { ...DEFAULT_FFT_CONFIG, window: win, unit: "dbv", fftSize: 4096 };
      const spec = computeChannelFft(sig, fs, "ch1", cfg);
      expect(spec).not.toBeNull();
      expect(spec!.peaks[0]).toBeDefined();
      expect(spec!.peaks[0]!.freqHz).toBeCloseTo(freq, 1);
      expect(spec!.peaks[0]!.dbv).toBeCloseTo(0.0, 1);
      expect(spec!.peaks[0]!.vRms).toBeCloseTo(1.0, 2);
    },
  );

  it("Flat-top window preserves peak amplitude (< 0.05 dB error) even halfway between FFT bins", () => {
    const fs = 100_000;
    const n = 4096;
    // Halfway between bin 200 and 201 -> worst-case scalloping
    const freq = (200.5 * fs) / n;
    const sig = makeSine(n, fs, freq, 1.0);
    const cfg: FftConfig = { ...DEFAULT_FFT_CONFIG, window: "flattop", unit: "dbv", fftSize: 4096 };
    const spec = computeChannelFft(sig, fs, "ch1", cfg)!;
    expect(Math.abs(spec.peaks[0]!.dbv - 0.0)).toBeLessThan(0.05);
    expect(Math.abs(spec.peaks[0]!.freqHz - freq)).toBeLessThan(spec.binWidthHz * 0.2);
  });

  it("converts dBV to dBm accurately for 50, 75, and 600 Ohm loads", () => {
    expect(dbvToDbmOffset(50)).toBeCloseTo(13.0103, 3);
    expect(dbvToDbmOffset(75)).toBeCloseTo(11.2494, 3);
    expect(dbvToDbmOffset(600)).toBeCloseTo(2.2185, 3);

    const fs = 64_000;
    const n = 2048;
    const sig = makeSine(n, fs, 4_000, 1.0);
    const spec50 = computeChannelFft(sig, fs, "ch1", {
      ...DEFAULT_FFT_CONFIG,
      window: "hann",
      unit: "dbm",
      impedanceOhm: 50,
    })!;
    expect(spec50.peaks[0]!.value).toBeCloseTo(13.01, 1);

    const specVrms = computeChannelFft(sig, fs, "ch1", {
      ...DEFAULT_FFT_CONFIG,
      window: "hann",
      unit: "vrms",
    })!;
    expect(specVrms.peaks[0]!.value).toBeCloseTo(1.0, 2);
  });

  it("computes standard ENBW values for Hann, Blackman, and Flat-top windows", () => {
    expect(buildWindow("rectangular", 1024).enbwBins).toBeCloseTo(1.0, 2);
    expect(buildWindow("hann", 1024).enbwBins).toBeCloseTo(1.5, 2);
    expect(buildWindow("blackman", 1024).enbwBins).toBeCloseTo(1.727, 2);
    expect(buildWindow("flattop", 1024).enbwBins).toBeCloseTo(3.77, 1);
  });
});

describe("peak detection, harmonics, THD, and SFDR", () => {
  it("recovers off-bin frequency via parabolic interpolation", () => {
    const fs = 1_000_000;
    const n = 4096;
    const targetHz = 37_543.2; // not an exact FFT bin multiple
    const sig = makeSine(n, fs, targetHz, 0.5);
    const spec = computeChannelFft(sig, fs, "ch1", {
      ...DEFAULT_FFT_CONFIG,
      window: "hann",
    })!;
    expect(Math.abs(spec.peaks[0]!.freqHz - targetHz)).toBeLessThan(spec.binWidthHz * 0.15);
  });

  it("measures exact THD (5.0%) and harmonics for 4% H2 + 3% H3 distortion", () => {
    const fs = 1_000_000;
    const n = 16384;
    const f1 = 10_000;
    const amp1 = 1.0 * Math.SQRT2;
    const sig = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / fs;
      sig[i] =
        amp1 * Math.sin(2 * Math.PI * f1 * t) +
        0.04 * amp1 * Math.sin(2 * Math.PI * 2 * f1 * t) +
        0.03 * amp1 * Math.sin(2 * Math.PI * 3 * f1 * t);
    }

    const spec = computeChannelFft(sig, fs, "ch1", {
      ...DEFAULT_FFT_CONFIG,
      window: "blackman",
    })!;
    expect(spec.harmonics).not.toBeNull();
    const h = spec.harmonics!;
    expect(h.fundamental.freqHz).toBeCloseTo(f1, -1);
    expect(h.thdPct).toBeCloseTo(5.0, 1); // sqrt(4^2 + 3^2) = 5.0%
    expect(h.thdDb).toBeCloseTo(20 * Math.log10(0.05), 0); // -26.02 dB
    // Dominant spur is H2 at -27.96 dBc -> SFDR ≈ 28.0 dBc
    expect(h.sfdrDbc).toBeCloseTo(27.96, 0);
    expect(h.harmonics[1]!.order).toBe(2);
    expect(h.harmonics[1]!.dbc).toBeCloseTo(-27.96, 0);
    expect(h.harmonics[2]!.order).toBe(3);
    expect(h.harmonics[2]!.dbc).toBeCloseTo(-30.46, 0);
  });

  it("measures and optionally removes DC offset cleanly", () => {
    const fs = 100_000;
    const n = 4096;
    const sig = makeSine(n, fs, 5_000, 0.5, 2.25);

    const specRemoved = computeChannelFft(sig, fs, "ch1", {
      ...DEFAULT_FFT_CONFIG,
      removeDc: true,
    })!;
    expect(specRemoved.dcOffsetV).toBeCloseTo(2.25, 2);
    expect(specRemoved.vRms[0]).toBeLessThan(1e-4);

    const specKept = computeChannelFft(sig, fs, "ch1", {
      ...DEFAULT_FFT_CONFIG,
      removeDc: false,
    })!;
    expect(specKept.vRms[0]).toBeCloseTo(2.25, 2);
  });
});

describe("capture integration, 60k FPGA zero-pad, axis mapping & CSV", () => {
  it("handles a 60,000-sample FPGA capture using exact scopeState.sampleRateHz", () => {
    const n = 60_000;
    const fs = 5_000_000;
    const f1 = 25_000;
    const ch1 = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const v = 2.0 * Math.sin((2 * Math.PI * f1 * i) / fs);
      ch1[i] = voltsToScreenByte(v, 1.0);
    }

    const cap: CaptureItem = {
      id: "cap-60k",
      kind: "fpga-dump",
      title: "60k Test",
      createdAt: "2026-01-01T00:00:00Z",
      deviceModel: "DSO3D12",
      rawBytes: ch1,
      ch1: { kind: "raw", samples: ch1 },
      ch2: null,
      visibleRange: null,
      scopeState: {
        timebaseLabel: "1ms",
        timebaseNsPerDiv: 1_000_000,
        sampleRateHz: fs,
        bufferDepth: n,
        triggerSource: "CH1",
        triggerMode: "Auto",
        triggerEdge: "Rise",
        triggerLevelV: 0,
        triggerDelayS: 0,
        ch1: {
          vdivV: 1.0,
          coupling: "DC",
          probe: "×1",
          probeMode: 0,
          vOffsetV: 0,
          zeroVoltPixels: 0,
          measurements: null,
        },
        ch2: null,
        cursorsXEnable: false,
        cursorsYEnable: false,
        cursorX1Frac: 0.25,
        cursorX2Frac: 0.75,
        cursorY1Frac: 0.25,
        cursorY2Frac: 0.75,
        activeChannel: 0,
      },
      lcd: null,
    };

    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);
    const res = computeCaptureFft(cap, scale, DEFAULT_FFT_CONFIG, false, true, true)!;
    expect(res).not.toBeNull();
    expect(res.exactSampleRate).toBe(true);
    expect(res.fromEnvelope).toBe(false);
    expect(res.primary!.sampleCount).toBe(60_000);
    expect(res.primary!.fftSize).toBe(65_536);
    expect(res.primary!.peaks[0]!.freqHz).toBeCloseTo(f1, -1);
    // 2.0 Vpk = 1.414 Vrms = +3.01 dBV
    expect(res.primary!.peaks[0]!.dbv).toBeCloseTo(3.01, 0);

    // Axis round-trip checks (linear and log)
    const uLin = fftFreqToUnitX(f1, res);
    expect(fftUnitXToFreq(uLin, res)).toBeCloseTo(f1, 2);

    const logRes = computeCaptureFft(
      cap,
      scale,
      { ...DEFAULT_FFT_CONFIG, freqScale: "log" },
      false,
      true,
      true,
    )!;
    const uLog = fftFreqToUnitX(f1, logRes);
    expect(fftUnitXToFreq(uLog, logRes)).toBeCloseTo(f1, 1);

    const uY = fftValueToUnitY(-20, res);
    expect(fftUnitYToValue(uY, res)).toBeCloseTo(-20, 6);

    const sampled = sampleFftAtUnitX(res.primary, uLin, res)!;
    expect(Math.abs(sampled.freqHz - f1)).toBeLessThan(res.primary!.binWidthHz);

    const csv = exportFftCsv(res);
    expect(csv.startsWith("bin,freq_Hz,ch1_dBV,ch1_Vrms\n")).toBe(true);
    expect(csv.split("\n").length).toBe(res.primary!.binCount + 2);
  });

  it("derives effective sample rate for 300-px Gallery envelope captures", () => {
    const n = 300;
    const min = new Uint8Array(n);
    const max = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      // 12 cycles across 12 ms (1 ms/div) -> 1 kHz
      const v = 1.5 * Math.sin((2 * Math.PI * 12 * i) / n);
      const b = voltsToScreenByte(v, 1.0);
      min[i] = b;
      max[i] = b;
    }
    const cap: CaptureItem = {
      id: "cap-gal",
      kind: "gallery-screenshot",
      title: "Gallery 1ms",
      createdAt: "2026-01-01T00:00:00Z",
      deviceModel: "DSO3D12",
      rawBytes: new Uint8Array(0),
      ch1: { kind: "envelope", min, max },
      ch2: null,
      visibleRange: null,
      scopeState: null,
      lcd: null,
    };
    const scale = resolveCaptureScale(cap, { ...DEFAULT_MANUAL_SCALE, tPerDivMs: 1.0 });
    const res = computeCaptureFft(cap, scale, DEFAULT_FFT_CONFIG, false, true, true)!;
    expect(res.fromEnvelope).toBe(true);
    expect(res.exactSampleRate).toBe(false);
    expect(res.sampleRateHz).toBeCloseTo(25_000, 0);
    expect(res.primary!.peaks[0]!.freqHz).toBeCloseTo(1_000, -1);
  });

  it("normalizes partial or invalid persisted FFT settings safely", () => {
    const norm = normalizeFftConfig({
      window: "bogus" as FftWindowKind,
      dbPerDiv: 99 as 15,
      maxPeaks: 50,
    });
    expect(norm.window).toBe("hann");
    expect(norm.dbPerDiv).toBe(15);
    expect(norm.maxPeaks).toBe(10);
    expect(norm.unit).toBe("dbv");
  });

  it("samples peak-preserving column max in sampleFftAtScreenX when decimated and exact bin when zoomed in", () => {
    const fs = 5_000_000;
    const n = 60_000;
    const ch1 = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      ch1[i] = voltsToScreenByte(1.5 * Math.sin((2 * Math.PI * 100_000 * i) / fs), 1.0);
    }
    const cap: CaptureItem = {
      id: "cap-fft-probe",
      kind: "fpga-dump",
      title: "FFT Probe",
      createdAt: "2026-01-01T00:00:00Z",
      deviceModel: "DSO3D12",
      rawBytes: ch1,
      ch1: { kind: "raw", samples: ch1 },
      ch2: null,
      visibleRange: null,
      scopeState: {
        timebaseLabel: "1ms",
        timebaseNsPerDiv: 1_000_000,
        sampleRateHz: fs,
        bufferDepth: n,
        triggerSource: "CH1",
        triggerMode: "Auto",
        triggerEdge: "Rise",
        triggerLevelV: 0,
        triggerDelayS: 0,
        ch1: {
          vdivV: 1.0,
          coupling: "DC",
          probe: "×1",
          probeMode: 0,
          vOffsetV: 0,
          zeroVoltPixels: 0,
          measurements: null,
        },
        ch2: null,
        cursorsXEnable: false,
        cursorsYEnable: false,
        cursorX1Frac: 0.25,
        cursorX2Frac: 0.75,
        cursorY1Frac: 0.25,
        cursorY2Frac: 0.75,
        activeChannel: 0,
      },
      lcd: null,
    };
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);
    const result = computeCaptureFft(cap, scale, DEFAULT_FFT_CONFIG, false, true, false)!;
    const spec = result.ch1!;
    const screenX = 100_000 / result.nyquistHz;

    // Decimated: 32,768 bins into 300 columns -> column peak must capture the 100 kHz tone
    const decimated = sampleFftAtScreenX(spec, result, { lo: 0, hi: 1 }, 300, screenX)!;
    expect(decimated.value).toBeGreaterThan(-5);

    // Zoomed in: fewer visible bins than columns -> falls back to exact unitX bin
    const zoomedView = { lo: screenX - 0.0005, hi: screenX + 0.0005 };
    const zoomed = sampleFftAtScreenX(spec, result, zoomedView, 600, 0.5)!;
    const exact = sampleFftAtUnitX(spec, screenX, result)!;
    expect(zoomed.bin).toBe(exact.bin);
    expect(zoomed.value).toBe(exact.value);
  });
});
