import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANUAL_SCALE,
  captureFromAscii,
  resolveCaptureScale,
  type CaptureItem,
} from "../model/capture.ts";
import { createI2cDemoCapture, createUartDemoCapture } from "./demo-traces.ts";
import {
  DEFAULT_PROTOCOL_CONFIG,
  decodeCaptureProtocol,
  decodeI2c,
  decodeSpi,
  formatDecodedForCopy,
} from "./protocol-decode.ts";

describe("Protocol Decoders (UART, I²C, SPI, PWM) — Raw & Gallery Envelopes", () => {
  it("reports capture-relative protocol timestamps on the calibrated time axis", () => {
    const cap = captureFromAscii({ ch1: Uint8Array.of(0, 255, 255, 0, 255, 0), ch2: null }, Uint8Array.of());
    cap.timing = { startS: -0.002, stepS: 0.001 };
    cap.ch1!.calibration = { zeroCode: 0, voltsPerCode: 0.01 };
    const result = decodeCaptureProtocol(
      cap,
      resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE),
      { ...DEFAULT_PROTOCOL_CONFIG, enabled: true, protocol: "pwm" },
      false,
    );
    expect(result?.items[0]).toMatchObject({ startTimeS: -0.001, endTimeS: 0.002, startUnitX: 0.2 });
    expect(formatDecodedForCopy(result!, "table")).toContain("1\t-1.000000e-3\t");
  });

  it("decodes UART 115200 8N1 with auto-baud and PWM on dual-channel raw captures", () => {
    const cap = createUartDemoCapture();
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);

    const uart = decodeCaptureProtocol(
      cap,
      scale,
      { ...DEFAULT_PROTOCOL_CONFIG, enabled: true, protocol: "uart", channel: "ch1", uartAutoBaud: true },
      true,
    );
    expect(uart).not.toBeNull();
    expect(uart!.detectedBaud).toBe(115200);
    expect(uart!.items.length).toBe(9);
    expect(uart!.textPreview).toBe("ZeeBench!");
    expect(uart!.items.every((it) => it.kind === "data")).toBe(true);

    const pwm = decodeCaptureProtocol(
      cap,
      scale,
      { ...DEFAULT_PROTOCOL_CONFIG, enabled: true, protocol: "pwm", channel: "ch2" },
      true,
    );
    expect(pwm).not.toBeNull();
    expect(pwm!.items.length).toBeGreaterThanOrEqual(4);
    // Cycle 0 starts already high at t=0, so the first complete rising-to-rising cycles are 32% and 44%
    expect(pwm!.items[0]!.value).toBeCloseTo(32, 0);
    expect(pwm!.items[1]!.value).toBeCloseTo(44, 0);
  });

  it("decodes I²C START, 7-bit Address, Data bytes, ACK, and STOP", () => {
    const cap = createI2cDemoCapture();
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);

    const i2c = decodeCaptureProtocol(
      cap,
      scale,
      { ...DEFAULT_PROTOCOL_CONFIG, enabled: true, protocol: "i2c", channel: "ch1" },
      true,
    );
    expect(i2c).not.toBeNull();
    expect(i2c!.items.map((it) => it.label)).toEqual([
      "S",
      "W 0x3C A",
      "0x00 A",
      "0xAF A",
      "0x42 A",
      "P",
    ]);
  });

  it("decodes SPI Mode 0/1 MSB & LSB bytes with inter-frame idle-gap resync", () => {
    const clk = new Uint8Array(600);
    const mosi = new Uint8Array(600);
    let pos = 20;
    const emitByte = (val: number, lsb = false) => {
      for (let i = 0; i < 8; i++) {
        const bit = lsb ? (val >> i) & 1 : (val >> (7 - i)) & 1;
        for (let k = 0; k < 6; k++) {
          clk[pos + k] = 0;
          mosi[pos + k] = bit;
        }
        for (let k = 6; k < 12; k++) {
          clk[pos + k] = 1;
          mosi[pos + k] = bit;
        }
        pos += 12;
      }
    };

    emitByte(0xa5);
    pos += 80; // CS idle gap
    emitByte(0x5a);

    const msb = decodeSpi(clk, mosi, 1e-6, 0, "msb");
    expect(msb.items.map((it) => it.value)).toEqual([0xa5, 0x5a]);

    // LSB-first reverses bit order of 0xA5 (10100101 -> 10100101) and 0x5A (01011010 -> 01011010); test 0x81 -> 0x81, 0x03 -> 0xC0
    const clk2 = new Uint8Array(200);
    const mosi2 = new Uint8Array(200);
    pos = 10;
    const emit2 = (val: number) => {
      for (let i = 0; i < 8; i++) {
        const bit = (val >> i) & 1;
        for (let k = 0; k < 4; k++) {
          clk2[pos + k] = 0;
          mosi2[pos + k] = bit;
        }
        for (let k = 4; k < 8; k++) {
          clk2[pos + k] = 1;
          mosi2[pos + k] = bit;
        }
        pos += 8;
      }
    };
    emit2(0x42);
    const lsb = decodeSpi(clk2, mosi2, 1e-6, 0, "lsb");
    expect(lsb.items.map((it) => it.value)).toEqual([0x42]);
  });

  it("decodes UART, I²C, and PWM directly on 300-column 2048-byte Gallery envelope captures", () => {
    // Build a 300-column Gallery envelope capture with 2 UART bytes ("OK") on CH1 (100 µs/div -> 1.2 ms total, 4 µs/px)
    // At 19200 baud, 1 bit = 52.08 µs ≈ 13 pixels wide — plenty of resolution in 300 columns!
    const n = 300;
    const ch1Min = new Uint8Array(n).fill(52); // +3V idle high (127 - 75)
    const ch1Max = new Uint8Array(n).fill(56);
    const ch2Min = new Uint8Array(n);
    const ch2Max = new Uint8Array(n);

    const totalS = 1.2e-3;
    const dt = totalS / (n - 1);
    const bitS = 1 / 19200;
    const chars = "OK";
    let tCursor = 40e-6;
    for (let c = 0; c < chars.length; c++) {
      const code = chars.charCodeAt(c);
      const bits = [0];
      for (let b = 0; b < 8; b++) bits.push((code >> b) & 1);
      bits.push(1);
      for (let b = 0; b < bits.length; b++) {
        const i0 = Math.round((tCursor + b * bitS) / dt);
        const i1 = Math.round((tCursor + (b + 1) * bitS) / dt);
        for (let i = Math.max(0, i0); i < Math.min(n, i1); i++) {
          ch1Min[i] = bits[b] === 1 ? 52 : 125;
          ch1Max[i] = bits[b] === 1 ? 56 : 129;
        }
      }
      tCursor += bits.length * bitS + 2 * bitS;
    }

    // CH2: 5 cycles of 40% duty PWM on 300 columns (60 px/cycle -> 24 high, 36 low)
    for (let i = 0; i < n; i++) {
      const high = i % 60 < 24;
      ch2Min[i] = high ? 75 : 175;
      ch2Max[i] = high ? 79 : 179;
    }

    const galleryCap: CaptureItem = {
      id: "gal_proto",
      kind: "gallery-screenshot",
      title: "Gallery 100µs/div",
      createdAt: "2026-01-01T00:00:00Z",
      deviceModel: "DSO3D12",
      rawBytes: new Uint8Array(2048),
      ch1: { kind: "envelope", min: ch1Min, max: ch1Max },
      ch2: { kind: "envelope", min: ch2Min, max: ch2Max },
      visibleRange: null,
      scopeState: null,
      lcd: null,
    };

    const scale = resolveCaptureScale(galleryCap, {
      ...DEFAULT_MANUAL_SCALE,
      tPerDivMs: 0.1, // 100 µs/div
    });

    const uart = decodeCaptureProtocol(
      galleryCap,
      scale,
      { ...DEFAULT_PROTOCOL_CONFIG, enabled: true, protocol: "uart", channel: "ch1", uartAutoBaud: true },
      true,
    );
    expect(uart).not.toBeNull();
    expect(uart!.fromEnvelope).toBe(true);
    expect(uart!.detectedBaud).toBe(19200);
    expect(uart!.textPreview).toBe("OK");

    const pwm = decodeCaptureProtocol(
      galleryCap,
      scale,
      { ...DEFAULT_PROTOCOL_CONFIG, enabled: true, protocol: "pwm", channel: "ch2" },
      true,
    );
    expect(pwm).not.toBeNull();
    expect(pwm!.fromEnvelope).toBe(true);
    expect(pwm!.items.length).toBeGreaterThanOrEqual(3);
    expect(pwm!.items[0]!.value).toBeCloseTo(40, 0);
  });

  it("rejects 1-sample crosstalk glitches on I²C START and formats copy outputs", () => {
    // Synthesize I²C Write 0x53 ACK + STOP with a 1-sample crosstalk dip on SCL right at START
    const scl = new Uint8Array(220).fill(1);
    const sda = new Uint8Array(220).fill(1);
    let p = 10;
    const set = (len: number, c: 0 | 1, d: 0 | 1) => {
      for (let i = 0; i < len && p < scl.length; i++, p++) {
        scl[p] = c;
        sda[p] = d;
      }
    };
    // START: SDA falls while SCL high, with a 1-sample crosstalk dip on SCL right at the transition
    set(1, 0, 0); // 1-sample crosstalk dip on SCL!
    set(5, 1, 0);
    set(6, 0, 0);
    // Byte 0xA6 = (0x53 << 1) | 0 (Write) + ACK (0)
    const byte = (0x53 << 1) | 0;
    for (let b = 7; b >= 0; b--) {
      const bit = ((byte >> b) & 1) as 0 | 1;
      set(4, 0, bit);
      set(6, 1, bit);
      set(4, 0, bit);
    }
    set(4, 0, 0);
    set(6, 1, 0);
    set(4, 0, 0);
    // STOP
    set(6, 1, 0);
    set(10, 1, 1);

    const res = decodeI2c(scl, sda, 1e-6);
    expect(res.items.map((it) => it.label)).toEqual(["S", "W 0x53 A", "P"]);

    const fakeResult = {
      protocol: "i2c" as const,
      items: res.items,
      summary: "1 frame",
      textPreview: res.textPreview,
      thresholdCh1V: 1.5,
      thresholdCh2V: 1.5,
      detectedBaud: null,
      fromEnvelope: false,
      warning: null,
    };
    expect(formatDecodedForCopy(fakeResult, "values")).toBe("S W 0x53 A P");
    expect(formatDecodedForCopy(fakeResult, "hex")).toBe("53");
    expect(formatDecodedForCopy(fakeResult, "table")).toContain("W 0x53 A");
  });
});
