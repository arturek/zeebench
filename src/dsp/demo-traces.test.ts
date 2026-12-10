import { describe, expect, it } from "vitest";
import { DEFAULT_MANUAL_SCALE, resolveCaptureScale, sampleChannelAtUnitX } from "../model/capture.ts";
import {
  createAddressableLedDemoCapture,
  createFftDemoCapture,
  createModbusDemoCapture,
  createOneWireDemoCapture,
  createPhosphorDemoCapture,
  createSincDemoCapture,
} from "./demo-traces.ts";
import { DEFAULT_FFT_CONFIG, computeCaptureFft } from "./fft.ts";
import { decodeCaptureProtocol, normalizeProtocolConfig, type ProtocolDecodeConfig } from "./protocol-decode.ts";
import type { CaptureItem } from "../model/capture.ts";

function decodeDemo(capture: CaptureItem, config: Partial<ProtocolDecodeConfig>) {
  return decodeCaptureProtocol(
    capture,
    resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE),
    normalizeProtocolConfig({ ...config, enabled: true }),
    true,
  )!;
}

describe("Demo showcase captures", () => {
  it("creates 60k-sample dual-channel Phosphor demo with glitch spikes", () => {
    const cap = createPhosphorDemoCapture();
    expect(cap.ch1?.kind).toBe("raw");
    expect(cap.ch2?.kind).toBe("raw");
    if (cap.ch1?.kind === "raw") {
      expect(cap.ch1.samples.length).toBe(60_000);
      // Verify spike near sample 15200 reaches near top of grid
      expect(cap.ch1.samples[15200] ?? 127).toBeLessThan(50);
    }
  });

  it("creates 48-sample fast 50 ns/div Sinc demo", () => {
    const cap = createSincDemoCapture();
    expect(cap.scopeState?.timebaseLabel).toBe("50ns");
    expect(cap.ch1?.kind).toBe("raw");
    if (cap.ch1?.kind === "raw") {
      expect(cap.ch1.samples.length).toBe(48);
    }
  });

  it("shows a valid ROM ID and DS18B20 temperature in the 1-Wire demo", () => {
    const result = decodeDemo(createOneWireDemoCapture(), { protocol: "onewire", oneWireDs18b20: true });
    expect(result.items.map((item) => item.label)).toEqual([
      "Reset", "Presence", "Read ROM", "ROM 28 4C 3A 97 05 00 00 7D",
      "Reset", "Presence", "Skip ROM", "Read Scratchpad", "85 °C",
    ]);
    expect(result.items.every((item) => item.kind !== "error")).toBe(true);
  });

  it("shows two eight-pixel updates in the LED demo", () => {
    const result = decodeDemo(createAddressableLedDemoCapture(), { protocol: "ws2812", ledColorOrder: "GRB" });
    expect(result.items).toHaveLength(16);
    expect(result.items[0]?.swatch).toBe("#FF0000");
    expect(result.items[8]?.label).toBe("Pixel 1 #FF8000");
  });

  it("shows an RS-485 register read and a CRC error in the Modbus demo", () => {
    const capture = createModbusDemoCapture();
    const scale = resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE);
    expect([scale.vPerDivCh1, scale.vPerDivCh2]).toEqual([2, 2]);
    expect(sampleChannelAtUnitX(capture, capture.ch1, 0, true, scale.vPerDivCh1, scale.vOffCh1)?.volts)
      .toBeCloseTo(3.6, 0);
    expect(sampleChannelAtUnitX(capture, capture.ch2, 0, true, scale.vPerDivCh2, scale.vOffCh2)?.volts)
      .toBeCloseTo(1.4, 0);
    const result = decodeDemo(capture, {
      protocol: "modbus", modbusDifferential: true, modbusBaud: 19200, modbusFraming: "8E1",
    });
    expect(result.items.map((item) => item.kind)).toEqual(["data", "data", "error"]);
    expect(result.items.map((item) => item.shortLabel)).toEqual(["Req 03", "Resp 03", "CRC!"]);
    expect(result.items.map((item) => item.direction)).toEqual(["request", "response", "response"]);
    expect(result.items.map((item) => item.modbus)).toMatchObject([
      { unit: 1, role: "Request", functionCode: "0x03", summary: "Start 0, count 1" },
      { unit: 1, role: "Response", functionCode: "0x03", summary: "Registers 0x002A" },
      { unit: 1, role: "Response", functionCode: "0x03", summary: "Registers 0x002A", warning: "CRC error" },
    ]);
    expect(result.items.map((item) => item.intermediateLabels)).toEqual([
      ["Request · Unit 1 · 03", "Request 03"],
      ["Response · Unit 1 · 03", "Response 03"],
      ["CRC error · Response", "CRC error"],
    ]);
    expect(result.items.map((item) => item.label)).toEqual([
      "Request · Unit 1 · Read Holding Registers",
      "Response · Unit 1 · Read Holding Registers",
      "CRC error · Response · Unit 1 · Read Holding Registers",
    ]);
    expect(result.items[1]?.detail).toContain("Registers 0x002A");
    expect(result.items[2]?.detail).toContain("CRC error");
  });

  it.each([createOneWireDemoCapture, createAddressableLedDemoCapture, createModbusDemoCapture])(
    "adds repeatable noise to the idle level of %s",
    (createDemo) => {
      const capture = createDemo();
      const repeat = createDemo();
      for (const channel of ["ch1", "ch2"] as const) {
        const trace = capture[channel];
        const repeatedTrace = repeat[channel];
        if (trace?.kind !== "raw" || repeatedTrace?.kind !== "raw") continue;
        const idle = trace.samples.subarray(0, 100);
        expect(new Set(idle).size).toBeGreaterThan(2);
        expect(idle).toEqual(repeatedTrace.samples.subarray(0, 100));
      }
    },
  );

  it("creates 60k-sample FFT demo with ~10 kHz fundamental, ~5.1% THD, and 137.5 kHz spur", () => {
    const cap = createFftDemoCapture();
    const scale = resolveCaptureScale(cap, DEFAULT_MANUAL_SCALE);
    const res = computeCaptureFft(
      cap,
      scale,
      { ...DEFAULT_FFT_CONFIG, window: "blackman" },
      false,
      true,
      true,
    )!;
    expect(res).not.toBeNull();
    expect(res.primary!.harmonics!.fundamental.freqHz).toBeCloseTo(10_000, -1);
    expect(res.primary!.harmonics!.thdPct).toBeGreaterThan(4.5);
    expect(res.primary!.harmonics!.thdPct).toBeLessThan(5.8);
    expect(res.primary!.peaks.some((p) => Math.abs(p.freqHz - 137_500) < 200)).toBe(true);
    expect(res.ch2!.peaks[0]!.freqHz).toBeCloseTo(25_000, -1);
  });
});
