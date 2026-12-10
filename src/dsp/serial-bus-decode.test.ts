import { describe, expect, it } from "vitest";
import { DEFAULT_MANUAL_SCALE, resolveCaptureScale, type CaptureItem } from "../model/capture.ts";
import { HORIZONTAL_DIVS } from "../parsers/units.ts";
import {
  decodeCaptureProtocol, formatDecodedForCopy, normalizeProtocolConfig, type ProtocolDecodeConfig,
} from "./protocol-decode.ts";

function decode(samples: number[], dtS: number, config: Partial<ProtocolDecodeConfig>, differential = false) {
  const capture: CaptureItem = {
    id: "fixture", title: "Synthetic bus capture", kind: "fpga-dump",
    createdAt: "", deviceModel: "", rawBytes: new Uint8Array(), lcd: null, visibleRange: null, scopeState: null,
    ch1: { kind: "raw", samples: Uint8Array.from(samples, (bit) => bit ? 100 : 150) },
    ch2: differential ? { kind: "raw", samples: Uint8Array.from(samples, (bit) => bit ? 150 : 100) } : null,
  };
  const scale = resolveCaptureScale(capture, {
    ...DEFAULT_MANUAL_SCALE, tPerDivMs: (samples.length - 1) * dtS * 1000 / HORIZONTAL_DIVS,
  });
  return decodeCaptureProtocol(capture, scale, normalizeProtocolConfig({ ...config, enabled: true }), false)!;
}

function fill(samples: number[], level: number, count: number) {
  for (let i = 0; i < count; i++) samples.push(level);
}

describe("1-Wire captures", () => {
  const reset = [
    ...Array<number>(20).fill(1), ...Array<number>(500).fill(0),
    ...Array<number>(30).fill(1), ...Array<number>(120).fill(0), ...Array<number>(350).fill(1),
  ];
  function slots(samples: number[], bytes: number[], zeroWidth = 60) {
    for (const byte of bytes) {
      for (let bit = 0; bit < 8; bit++) {
        const low = (byte >>> bit) & 1 ? 6 : zeroWidth;
        fill(samples, 0, low);
        fill(samples, 1, 70 - low);
      }
    }
  }

  it("decodes a DS18B20 read with the datasheet scratchpad and CRC", () => {
    const samples = [...reset];
    slots(samples, [0xcc, 0xbe]);
    slots(samples, [0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10, 0x1c], 15);
    const result = decode(samples, 1e-6, { protocol: "onewire", oneWireDs18b20: true });
    expect(result.items.map((item) => item.label)).toEqual([
      "Reset", "Presence", "Skip ROM", "Read Scratchpad", "85 °C",
    ]);
    expect(result.items.at(-1)?.detail).toContain("CRC OK");
    expect(formatDecodedForCopy(result, "hex")).toBe("CC BE 50 05 4B 46 7F FF 0C 10 1C");
  });

  it("groups a ROM ID and flags its bad CRC", () => {
    const samples = [...reset];
    slots(samples, [0x33, 0x28, 1, 2, 3, 4, 5, 6, 0]);
    const result = decode(samples, 1e-6, { protocol: "onewire" });
    expect(result.items.at(-1)).toMatchObject({
      kind: "error", label: "ROM 28 01 02 03 04 05 06 00",
    });
  });

  it("waits for a reset before grouping a capture into bytes", () => {
    const samples = [1];
    slots(samples, [0xcc, 0xbe]);
    const result = decode(samples, 1e-6, { protocol: "onewire" });
    expect(result.items).toEqual([]);
    expect(result.warning).toContain("reset");
  });
});

describe("addressable LED captures", () => {
  function pixels(samples: number[], bytes: number[], oneSamples: number) {
    for (const byte of bytes) {
      for (let bit = 7; bit >= 0; bit--) {
        const high = (byte >>> bit) & 1 ? oneSamples : 6;
        fill(samples, 1, high);
        fill(samples, 0, 25 - high);
      }
    }
  }

  it("aligns GRB pixels across idle gaps and skips an incomplete trailing pixel", () => {
    const samples = Array<number>(1200).fill(0);
    pixels(samples, [0x12, 0x34, 0x56, 1, 2, 3], 16);
    fill(samples, 0, 6000);
    pixels(samples, [0xaa, 0xbb, 0xcc, 0x08], 16);
    const result = decode(samples, 50e-9, { protocol: "ws2812" });
    expect(result.items.map((item) => item.label)).toEqual(["Pixel 1 #341256", "Pixel 2 #020103", "Pixel 1 #BBAACC"]);
    expect(result.items[0]?.swatch).toBe("#341256");
    expect(formatDecodedForCopy(result, "hex")).toBe("12 34 56 01 02 03 AA BB CC");
  });

  it("decodes SK6812 RGBW and reports insufficient time resolution", () => {
    const samples = Array<number>(1600).fill(0);
    pixels(samples, [0x18, 0x30, 0x48, 0x02], 12);
    const result = decode(samples, 50e-9, { protocol: "ws2812", ledColorOrder: "RGBW" });
    expect(result.items[0]).toMatchObject({ label: "Pixel 1 #183048 W=2", swatch: "#1A324A" });
    expect(decode(samples, 120e-9, { protocol: "ws2812" }).warning).toContain("10 MS/s");
  });
});

describe("Modbus RTU captures", () => {
  const request = [0x01, 0x03, 0, 0, 0, 0x0a, 0xc5, 0xcd];
  const response = [0x01, 0x03, 0x02, 0, 0x0a, 0x38, 0x43];
  function serial(samples: number[], bytes: number[], mode: "8E1" | "8N2", idleBetween = 0) {
    for (const byte of bytes) {
      fill(samples, 0, 16);
      let parity = 0;
      for (let bit = 0; bit < 8; bit++) {
        const value = (byte >>> bit) & 1;
        fill(samples, value, 16);
        parity ^= value;
      }
      fill(samples, mode === "8E1" ? parity : 1, 16);
      fill(samples, 1, 16 + idleBetween);
    }
  }

  it("groups back-to-back bytes, shows the register operation, and flags a bad CRC", () => {
    const samples = Array<number>(650).fill(1);
    serial(samples, request, "8E1");
    fill(samples, 1, 616);
    serial(samples, response, "8E1");
    fill(samples, 1, 650);
    serial(samples, [...request.slice(0, -1), 0], "8E1");
    fill(samples, 1, 650);
    const result = decode(samples, 1 / (16 * 19200), { protocol: "modbus" });
    expect(result.items.map((item) => item.kind)).toEqual(["data", "data", "error"]);
    expect(result.items[0]?.detail).toContain("Addresses 0–9");
    expect(result.items[1]?.detail).toContain("Registers 0x000A");
    expect(result.items[2]?.detail).toContain("CRC error");
    expect(formatDecodedForCopy(result, "hex")).toContain("01 03 00 00 00 0A C5 CD");
  });

  it.each([9600, 38400, 25000])("auto-detects %i baud from a valid Modbus RTU frame", (baud) => {
    const samples = Array<number>(1200).fill(1);
    serial(samples, request, "8E1");
    fill(samples, 1, 1200);
    const result = decode(samples, 1 / (16 * baud), { protocol: "modbus", modbusAutoBaud: true });
    expect(result.detectedBaud).toBe(baud);
    expect(result.items[0]).toMatchObject({ kind: "data", bytes: request });
  });

  it("keeps the auto baud undetected when the only frame has a bad CRC", () => {
    const samples = Array<number>(650).fill(1);
    serial(samples, [...request.slice(0, -1), 0], "8E1");
    fill(samples, 1, 650);
    const result = decode(samples, 1 / (16 * 19200), { protocol: "modbus", modbusAutoBaud: true });
    expect(result.detectedBaud).toBeNull();
    expect(result.items).toHaveLength(0);
    expect(result.warning).toContain("valid CRC");
  });

  it("decodes two differential traces and uses fixed gaps above 19200 baud", () => {
    const samples = Array<number>(1100).fill(1);
    serial(samples, request, "8N2");
    fill(samples, 1, 300); // enough for 3.5 characters, below the fixed 1.75 ms
    serial(samples, response, "8N2");
    fill(samples, 1, 1100);
    serial(samples, request, "8N2");
    const config = {
      protocol: "modbus", modbusBaud: 38400, modbusFraming: "8N2",
      modbusDifferential: true, channel: "ch2", modbusIdleHigh: false,
    } as const;
    const result = decode(samples, 1 / (16 * 38400), config, true);
    expect(result.thresholdCh2V).toBeNull();
    expect(result.thresholdDifferentialV).toBeCloseTo(0);
    expect(result.items.map((item) => item.kind)).toEqual(["error", "data"]);
    expect(result.items[1]?.bytes).toEqual(request);
    expect(decode(samples, 1 / (16 * 38400), config).warning).toContain("CH1 and CH2");
  });

  it("uses a neutral direction label for an echoed single-register write", () => {
    const samples = Array<number>(650).fill(1);
    serial(samples, [1, 6, 0, 1, 0, 42, 0x59, 0xd5], "8E1");
    fill(samples, 1, 650);
    const result = decode(samples, 1 / (16 * 19200), { protocol: "modbus" });
    expect(result.items[0]).toMatchObject({
      kind: "data", label: "Unit 1 · Write Single Register", shortLabel: "06",
    });
    expect(result.items[0]?.direction).toBeUndefined();
  });

  it("distinguishes a broadcast write and a standalone exception response", () => {
    const samples = Array<number>(650).fill(1);
    serial(samples, [0, 6, 0, 1, 0, 42, 0x58, 0x04], "8E1");
    fill(samples, 1, 650);
    const broadcast = decode(samples, 1 / (16 * 19200), { protocol: "modbus" });
    expect(broadcast.items).toHaveLength(1);
    expect(broadcast.items[0]).toMatchObject({
      direction: "request", label: "Broadcast · Unit 0 · Write Single Register",
    });

    const isolatedResponse = Array<number>(650).fill(1);
    serial(isolatedResponse, [1, 0x83, 2, 0xc0, 0xf1], "8E1");
    fill(isolatedResponse, 1, 650);
    const response = decode(isolatedResponse, 1 / (16 * 19200), { protocol: "modbus" });
    expect(response.items[0]).toMatchObject({
      direction: "response", label: "Exception response · Unit 1 · Read Holding Registers", shortLabel: "Exc 83",
    });
  });
});
