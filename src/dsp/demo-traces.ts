/**
 * Purpose-built synthetic showcase captures demonstrating:
 *  1. Digital-Phosphor intensity shading (60k-sample noisy AM signal + rare glitches)
 *  2. Blackman-windowed Sinc interpolation (48-sample sparse 50 ns/div fast pulse)
 */

import type { CaptureItem } from "../model/capture.ts";
import { PIXELS_PER_DIV, SCREEN_CENTER_ADC } from "../parsers/units.ts";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function voltsToScreenByte(volts: number, vPerDiv: number): number {
  const px = (volts / vPerDiv) * PIXELS_PER_DIV;
  return Math.max(0, Math.min(255, Math.round(SCREEN_CENTER_ADC - px)));
}

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 60,000-sample dual-channel capture where:
 *  - CH1 is a 1 kHz envelope modulating a high-frequency carrier with Gaussian noise
 *    plus 3 narrow transient spikes (looks like a solid block in Line mode, but
 *    reveals the bright core, soft noise haze, and rare spikes in Phosphor mode).
 *  - CH2 is a jittery clock / digital burst on the lower half of the screen.
 */
export function createPhosphorDemoCapture(): CaptureItem {
  const n = 60_000;
  const ch1 = new Uint8Array(n);
  const ch2 = new Uint8Array(n);
  const rand = mulberry32(4242);

  for (let i = 0; i < n; i++) {
    const u = i / n; // 0..1 across 12 ms (1 ms/div)
    const mod = 0.55 + 0.45 * Math.sin(2 * Math.PI * 3 * u);
    const carrier = Math.sin(2 * Math.PI * 420 * u);
    // Concentrated Gaussian noise around the signal + occasional wide outlier
    const noise = gaussian(rand) * 0.28;
    let v1 = 1.0 + mod * 1.4 * carrier + noise;

    // 3 narrow glitch spikes (~10 samples wide each)
    if (Math.abs(i - 15200) < 5 || Math.abs(i - 34800) < 5 || Math.abs(i - 49100) < 5) {
      v1 = 3.55;
    }
    ch1[i] = voltsToScreenByte(v1, 1.0);

    // CH2: pulse train with slight timing jitter & slight ring on lower half
    const phase = (u * 18 + Math.sin(u * 90) * 0.03) % 1;
    const v2 = (phase < 0.35 ? -1.1 : -2.6) + gaussian(rand) * 0.12;
    ch2[i] = voltsToScreenByte(v2, 1.0);
  }

  return {
    id: makeId("demo_phosphor"),
    kind: "fpga-dump",
    title: "Demo: Phosphor (60k AM + Noise + Glitches)",
    createdAt: new Date().toISOString(),
    deviceModel: "zeebench Demo",
    rawBytes: ch1.slice(),
    ch1: { kind: "raw", samples: ch1 },
    ch2: { kind: "raw", samples: ch2 },
    visibleRange: null,
    scopeState: {
      timebaseLabel: "1ms",
      timebaseNsPerDiv: 1_000_000,
      sampleRateHz: 5_000_000,
      bufferDepth: n,
      triggerSource: "CH1",
      triggerMode: "Auto",
      triggerEdge: "Rise",
      triggerLevelV: 1.0,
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
      ch2: {
        vdivV: 1.0,
        coupling: "DC",
        probe: "×1",
        probeMode: 0,
        vOffsetV: 0,
        zeroVoltPixels: 0,
        measurements: null,
      },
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
}

/**
 * 48-sample sparse fast-timebase (50 ns/div, 80 MSa/s) damped ringing pulse.
 * With only ~3.5 samples per cycle, Line mode looks polygonal/jagged while
 * Sinc mode reconstructs the smooth continuous analog waveform through every sample.
 */
export function createSincDemoCapture(): CaptureItem {
  const n = 48;
  const ch1 = new Uint8Array(n);
  const ch2 = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    // Damped high-frequency sine (~3.4 samples per cycle -> classic sinc showcase)
    const t = Math.max(0, u - 0.12);
    const step = u < 0.12 ? -1.5 : 1.5;
    const ring = u < 0.12 ? 0 : 1.8 * Math.exp(-4.2 * t) * Math.sin(2 * Math.PI * 13.5 * t);
    ch1[i] = voltsToScreenByte(step + ring, 1.0);

    // Pure high-frequency sine near Nyquist (~3.2 samples/cycle)
    const v2 = -1.8 + 1.25 * Math.sin(2 * Math.PI * 14.2 * u);
    ch2[i] = voltsToScreenByte(v2, 1.0);
  }

  return {
    id: makeId("demo_sinc"),
    kind: "fpga-dump",
    title: "Demo: Sinc (48-pt 50ns Ringing)",
    createdAt: new Date().toISOString(),
    deviceModel: "zeebench Demo",
    rawBytes: ch1.slice(),
    ch1: { kind: "raw", samples: ch1 },
    ch2: { kind: "raw", samples: ch2 },
    visibleRange: null,
    scopeState: {
      timebaseLabel: "50ns",
      timebaseNsPerDiv: 50,
      sampleRateHz: 80_000_000,
      bufferDepth: n,
      triggerSource: "CH1",
      triggerMode: "Normal",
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
      ch2: {
        vdivV: 1.0,
        coupling: "DC",
        probe: "×1",
        probeMode: 0,
        vOffsetV: 0,
        zeroVoltPixels: 0,
        measurements: null,
      },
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
}

/**
 * 12,000-sample dual-channel 1 kHz quadrature/60° phase-shift Lissajous capture
 * with subtle Gaussian noise (classic RC phase-shift network look in XY Phosphor mode).
 */
export function createXyLissajousDemoCapture(): CaptureItem {
  const n = 12_000;
  const ch1 = new Uint8Array(n);
  const ch2 = new Uint8Array(n);
  const rand = mulberry32(9060);
  const cycles = 12; // 1 kHz over 12 ms (1 ms/div)
  const phaseRad = (60 * Math.PI) / 180; // CH2 leads CH1 by 60°

  for (let i = 0; i < n; i++) {
    const theta = (2 * Math.PI * cycles * i) / n;
    const v1 = 2.6 * Math.sin(theta) + gaussian(rand) * 0.06;
    const v2 = 2.2 * Math.sin(theta + phaseRad) + gaussian(rand) * 0.06;
    ch1[i] = voltsToScreenByte(v1, 1.0);
    ch2[i] = voltsToScreenByte(v2, 1.0);
  }

  return {
    id: makeId("demo_xy"),
    kind: "fpga-dump",
    title: "Demo: XY Lissajous (1 kHz · 60° Phase)",
    createdAt: new Date().toISOString(),
    deviceModel: "zeebench Demo",
    rawBytes: ch1.slice(),
    ch1: { kind: "raw", samples: ch1 },
    ch2: { kind: "raw", samples: ch2 },
    visibleRange: null,
    scopeState: {
      timebaseLabel: "1ms",
      timebaseNsPerDiv: 1_000_000,
      sampleRateHz: 1_000_000,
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
      ch2: {
        vdivV: 1.0,
        coupling: "DC",
        probe: "×1",
        probeMode: 0,
        vOffsetV: 0,
        zeroVoltPixels: 0,
        measurements: null,
      },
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
}
