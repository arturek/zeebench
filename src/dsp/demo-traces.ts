/**
 * Purpose-built synthetic showcase captures demonstrating:
 *  1. Digital-Phosphor intensity shading (60k-sample noisy AM signal + rare glitches)
 *  2. Blackman-windowed Sinc interpolation (48-sample sparse 50 ns/div fast pulse)
 */

import type { CaptureItem } from "../model/capture.ts";
import { HORIZONTAL_DIVS, PIXELS_PER_DIV, SCREEN_CENTER_ADC } from "../parsers/units.ts";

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

function serialDemoCapture(
  name: string, bits: Uint8Array, sampleRateHz: number, timebaseLabel: string,
  { seed, riseResponse = 0.8, differential = false }: {
    seed: number; riseResponse?: number; differential?: boolean;
  },
): CaptureItem {
  const vPerDiv = differential ? 2 : 1;
  const rand = mulberry32(seed);
  const ch1 = new Uint8Array(bits.length);
  const ch2 = differential ? new Uint8Array(bits.length) : null;
  let level = bits[0] ?? 0;
  let commonNoise = 0;
  for (let i = 0; i < bits.length; i++) {
    const target = bits[i]!;
    level += (target - level) * (target ? riseResponse : 0.8);
    if (ch2) {
      // Common-mode pickup moves both conductors together, with independent noise on each probe.
      commonNoise = 0.85 * commonNoise + 0.04 * gaussian(rand);
      const swing = 2.2 * (level - 0.5);
      ch1[i] = voltsToScreenByte(2.5 + swing + commonNoise + 0.035 * gaussian(rand), vPerDiv);
      ch2[i] = voltsToScreenByte(2.5 - swing + commonNoise + 0.035 * gaussian(rand), vPerDiv);
    } else {
      ch1[i] = voltsToScreenByte(3.3 * level + 0.05 * gaussian(rand), vPerDiv);
    }
  }
  const channelScale = {
    vdivV: vPerDiv, coupling: "DC", probe: "×1", probeMode: 0,
    vOffsetV: 0, zeroVoltPixels: 0, measurements: null,
  };
  return {
    id: makeId("demo_serial"), title: `Demo: ${name}`, kind: "fpga-dump",
    createdAt: new Date().toISOString(), deviceModel: "zeebench Demo", rawBytes: ch1.slice(),
    ch1: { kind: "raw", samples: ch1 }, ch2: ch2 ? { kind: "raw", samples: ch2 } : null,
    visibleRange: null, lcd: null,
    scopeState: {
      timebaseLabel, timebaseNsPerDiv: (bits.length - 1) * 1e9 / (sampleRateHz * HORIZONTAL_DIVS),
      sampleRateHz, bufferDepth: bits.length,
      triggerSource: "CH1", triggerMode: "Normal", triggerEdge: "Fall",
      triggerLevelV: differential ? 2.5 : 1.65, triggerDelayS: 0,
      ch1: channelScale, ch2: differential ? { ...channelScale } : null,
      cursorsXEnable: false, cursorsYEnable: false,
      cursorX1Frac: 0.25, cursorX2Frac: 0.75, cursorY1Frac: 0.25, cursorY2Frac: 0.75, activeChannel: 0,
    },
  };
}

export function createOneWireDemoCapture(): CaptureItem {
  const samplesPerUs = 2;
  const bits = new Uint8Array(24_000 * samplesPerUs + 1).fill(1);
  let timeUs = 1_500;
  const pullLow = (durationUs: number, recoveryUs: number) => {
    bits.fill(0, timeUs * samplesPerUs, (timeUs + durationUs) * samplesPerUs);
    timeUs += durationUs + recoveryUs;
  };
  const reset = () => {
    pullLow(500, 30);
    pullLow(120, 350);
  };
  const send = (bytes: number[], zeroUs: number) => {
    for (const byte of bytes) {
      for (let bit = 0; bit < 8; bit++) {
        const lowUs = (byte >>> bit) & 1 ? 6 : zeroUs;
        pullLow(lowUs, 70 - lowUs);
      }
    }
  };

  reset();
  send([0x33], 60); // Read ROM
  send([0x28, 0x4c, 0x3a, 0x97, 0x05, 0, 0, 0x7d], 45);
  timeUs += 1_500;
  reset();
  send([0xcc, 0xbe], 60); // Skip ROM, Read Scratchpad
  send([0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10, 0x1c], 45); // DS18B20 power-on scratchpad

  // The open-drain bus rises more slowly through its pull-up than it falls.
  return serialDemoCapture("1-Wire DS18B20", bits, samplesPerUs * 1e6, "2ms", {
    seed: 1820, riseResponse: 0.38,
  });
}

export function createAddressableLedDemoCapture(): CaptureItem {
  const sampleRateHz = 20_000_000;
  const bits = new Uint8Array(24_001); // 1.2 ms across the grid
  let position = 3_000; // 150 µs idle before the first update
  const rgb = [0xff0000, 0xff8000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0x8000ff, 0xff00ff];
  const send = (pixels: number[]) => {
    for (const pixel of pixels) {
      const grb = ((pixel & 0x00ff00) << 8) | ((pixel & 0xff0000) >>> 8) | (pixel & 0xff);
      for (let bit = 23; bit >= 0; bit--) {
        bits.fill(1, position, position + (((grb >>> bit) & 1) ? 16 : 6));
        position += 25; // 1.25 µs per bit
      }
    }
  };
  send(rgb);
  position += 6_000; // 300 µs reset gap
  send([...rgb.slice(1), rgb[0]!]);
  return serialDemoCapture("WS2812 / SK6812 GRB pixels", bits, sampleRateHz, "100µs", { seed: 2812 });
}

export function createModbusDemoCapture(): CaptureItem {
  const samplesPerBit = 25;
  const sampleRateHz = 19_200 * samplesPerBit;
  const bits = new Uint8Array(11_521).fill(1); // 24 ms across the grid
  const idleGap = 1_100; // Over 3.5 character times at 19200 baud, 8E1
  let position = idleGap;
  const send = (frame: number[]) => {
    for (const byte of frame) {
      bits.fill(0, position, position + samplesPerBit);
      position += samplesPerBit;
      let parity = 0;
      for (let bit = 0; bit < 8; bit++) {
        const level = (byte >>> bit) & 1;
        bits.fill(level, position, position + samplesPerBit);
        position += samplesPerBit;
        parity ^= level;
      }
      bits.fill(parity, position, position + samplesPerBit);
      position += 2 * samplesPerBit; // Even parity bit and one idle-high stop bit
    }
    position += idleGap;
  };
  send([0x01, 0x03, 0, 0, 0, 1, 0x84, 0x0a]); // Read one holding register at address 0
  send([0x01, 0x03, 2, 0, 42, 0x39, 0x9b]);
  send([0x01, 0x03, 2, 0, 42, 0x39, 0x9a]); // Deliberate CRC error
  return serialDemoCapture("Modbus RTU over RS-485", bits, sampleRateHz, "2ms", {
    seed: 485, differential: true,
  });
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

/**
 * Dual-channel digital protocol demo:
 *  - CH1: 115200 8N1 UART transmitting "ZeeBench!" (3.3 V logic)
 *  - CH2: 5 kHz variable-duty PWM ramping 20% -> 80% (3.3 V logic)
 */
export function createUartDemoCapture(): CaptureItem {
  const n = 6_000; // 1.2 ms total (100 µs/div) -> 5 MSa/s (0.2 µs/sample)
  const totalTimeS = 1.2e-3;
  const dt = totalTimeS / (n - 1);
  const ch1 = new Uint8Array(n);
  const ch2 = new Uint8Array(n);
  const rand = mulberry32(115200);

  const msg = "ZeeBench!";
  const baud = 115200;
  const bitS = 1 / baud;
  const startOffsetS = 80e-6;
  const byteGapS = 1.5 * bitS;

  // Precompute UART bit timeline on CH1
  const uartBits = new Uint8Array(n).fill(1); // idle high
  let cursorS = startOffsetS;
  for (let c = 0; c < msg.length; c++) {
    const code = msg.charCodeAt(c);
    // 1 start (0), 8 data bits LSB-first, 1 stop (1)
    const bits = [0];
    for (let b = 0; b < 8; b++) bits.push((code >> b) & 1);
    bits.push(1);
    for (let b = 0; b < bits.length; b++) {
      const i0 = Math.max(0, Math.round((cursorS + b * bitS) / dt));
      const i1 = Math.min(n, Math.round((cursorS + (b + 1) * bitS) / dt));
      for (let i = i0; i < i1; i++) uartBits[i] = bits[b]!;
    }
    cursorS += bits.length * bitS + byteGapS;
  }

  // Build CH1 (upper half: +0.4V..+3.5V) and CH2 (lower half: -3.2V..-0.2V PWM)
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    const v1 = (uartBits[i] === 1 ? 3.3 : 0.0) + gaussian(rand) * 0.04;
    ch1[i] = voltsToScreenByte(v1, 1.0);

    const pwmPeriod = 200e-6; // 5 kHz -> 6 cycles
    const cycIdx = Math.floor(t / pwmPeriod);
    const phase = (t % pwmPeriod) / pwmPeriod;
    const duty = Math.min(0.85, 0.2 + cycIdx * 0.12);
    const v2 = (phase < duty ? -0.3 : -3.3) + gaussian(rand) * 0.04;
    ch2[i] = voltsToScreenByte(v2, 1.0);
  }

  return {
    id: makeId("demo_uart"),
    kind: "fpga-dump",
    title: "Demo: UART 115.2k + PWM (CH1/CH2)",
    createdAt: new Date().toISOString(),
    deviceModel: "zeebench Demo",
    rawBytes: ch1.slice(),
    ch1: { kind: "raw", samples: ch1 },
    ch2: { kind: "raw", samples: ch2 },
    visibleRange: null,
    scopeState: {
      timebaseLabel: "100µs",
      timebaseNsPerDiv: 100_000,
      sampleRateHz: 5_000_000,
      bufferDepth: n,
      triggerSource: "CH1",
      triggerMode: "Normal",
      triggerEdge: "Fall",
      triggerLevelV: 1.65,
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
 * Dual-channel 100 kHz I²C write demo (CH1 = SCL, CH2 = SDA):
 *  START -> W 0x3C ACK -> 0x00 ACK -> 0xAF ACK -> 0x42 ACK -> STOP
 */
export function createI2cDemoCapture(): CaptureItem {
  const n = 4_800; // 600 µs total (50 µs/div) -> 8 MSa/s
  const ch1 = new Uint8Array(n);
  const ch2 = new Uint8Array(n);
  const scl = new Uint8Array(n).fill(1);
  const sda = new Uint8Array(n).fill(1);
  const rand = mulberry32(40033);

  let pos = 300;
  const setLevel = (len: number, c: 0 | 1, d: 0 | 1) => {
    const end = Math.min(n, pos + len);
    for (let i = pos; i < end; i++) {
      scl[i] = c;
      sda[i] = d;
    }
    pos = end;
  };

  // START: SDA falls while SCL high, then SCL falls
  setLevel(40, 1, 0);
  setLevel(40, 0, 0);

  const sendByte = (byteVal: number, ack: 0 | 1) => {
    for (let b = 7; b >= 0; b--) {
      const bit = ((byteVal >> b) & 1) as 0 | 1;
      setLevel(22, 0, bit);
      setLevel(44, 1, bit);
      setLevel(22, 0, bit);
    }
    // 9th clock = ACK (0) / NACK (1)
    setLevel(22, 0, ack);
    setLevel(44, 1, ack);
    setLevel(22, 0, ack);
    setLevel(30, 0, 0);
  };

  sendByte((0x3c << 1) | 0, 0); // Write 0x3C + ACK
  sendByte(0x00, 0); // Register 0x00 + ACK
  sendByte(0xaf, 0); // Display ON 0xAF + ACK
  sendByte(0x42, 0); // Data 0x42 + ACK

  // STOP: SCL rises while SDA low, then SDA rises
  setLevel(40, 1, 0);
  setLevel(120, 1, 1);

  for (let i = 0; i < n; i++) {
    const v1 = (scl[i] === 1 ? 3.2 : 0.4) + gaussian(rand) * 0.03;
    const v2 = (sda[i] === 1 ? -0.4 : -3.2) + gaussian(rand) * 0.03;
    ch1[i] = voltsToScreenByte(v1, 1.0);
    ch2[i] = voltsToScreenByte(v2, 1.0);
  }

  return {
    id: makeId("demo_i2c"),
    kind: "fpga-dump",
    title: "Demo: I²C 100kHz Write 0x3C (SCL/SDA)",
    createdAt: new Date().toISOString(),
    deviceModel: "zeebench Demo",
    rawBytes: ch1.slice(),
    ch1: { kind: "raw", samples: ch1 },
    ch2: { kind: "raw", samples: ch2 },
    visibleRange: null,
    scopeState: {
      timebaseLabel: "50µs",
      timebaseNsPerDiv: 50_000,
      sampleRateHz: 8_000_000,
      bufferDepth: n,
      triggerSource: "CH2",
      triggerMode: "Normal",
      triggerEdge: "Fall",
      triggerLevelV: -1.8,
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
 * 60,000-sample dual-channel FFT Spectrum Analyzer showcase (500 kSa/s, Nyquist 250 kHz):
 *  - CH1: 10 kHz fundamental (+3 dBV) with H2 (4%), H3 (3%), H5 (1.2%) harmonics (~5.1% THD)
 *         plus an unrelated 137.5 kHz switching-regulator spur and low noise floor.
 *  - CH2: 25 kHz reference tone + 180 kHz secondary carrier for dual-channel spectrum comparison.
 */
export function createFftDemoCapture(): CaptureItem {
  const n = 60_000;
  const fs = 500_000; // 120 ms span (10 ms/div) -> 500 kSa/s, Nyquist 250 kHz
  const ch1 = new Uint8Array(n);
  const ch2 = new Uint8Array(n);
  const rand = mulberry32(250_010);

  const f1 = 10_000;
  const a1 = 2.0; // 1.414 Vrms (+3.01 dBV)

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const v1 =
      a1 * Math.sin(2 * Math.PI * f1 * t) +
      0.04 * a1 * Math.sin(2 * Math.PI * 2 * f1 * t + 0.3) +
      0.03 * a1 * Math.sin(2 * Math.PI * 3 * f1 * t - 0.5) +
      0.012 * a1 * Math.sin(2 * Math.PI * 5 * f1 * t + 0.8) +
      0.025 * a1 * Math.sin(2 * Math.PI * 137_500 * t) +
      gaussian(rand) * 0.015;
    ch1[i] = voltsToScreenByte(v1, 1.0);

    const v2 =
      1.2 * Math.sin(2 * Math.PI * 25_000 * t) +
      0.4 * Math.sin(2 * Math.PI * 180_000 * t) +
      gaussian(rand) * 0.015;
    ch2[i] = voltsToScreenByte(v2, 1.0);
  }

  return {
    id: makeId("demo_fft"),
    kind: "fpga-dump",
    title: "Demo: FFT Spectrum (10kHz · 5.1% THD + Spur)",
    createdAt: new Date().toISOString(),
    deviceModel: "zeebench Demo",
    rawBytes: ch1.slice(),
    ch1: { kind: "raw", samples: ch1 },
    ch2: { kind: "raw", samples: ch2 },
    visibleRange: null,
    scopeState: {
      timebaseLabel: "10ms",
      timebaseNsPerDiv: 10_000_000,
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
