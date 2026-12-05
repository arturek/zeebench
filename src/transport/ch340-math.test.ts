import { describe, expect, it } from "vitest";
import { calcCh340Divisor } from "./ch340-math.ts";

describe("CH340 baud divisor calculation", () => {
  const verifiedCases: [number, number, number][] = [
    [115200, 0xcc83, 0.002],
    [460800, 0xf383, 0.002],
    [921600, 0xf387, 0.002],
    [1000000, 0xfa83, 0.0001],
    [1500000, 0xfc83, 0.0001],
    [2000000, 0xfd83, 0.0001],
  ];

  for (const [baud, expectedHex, maxErr] of verifiedCases) {
    it(`computes hardware-verified divisor 0x${expectedHex.toString(16)} for ${baud} baud`, () => {
      const d = calcCh340Divisor(baud);
      expect(d.val).toBe(expectedHex);
      expect(d.err).toBeLessThanOrEqual(maxErr);
      expect((d.val & 0x80) !== 0).toBe(true); // RX holdback disabled
    });
  }

  it("rejects invalid baud rates", () => {
    expect(() => calcCh340Divisor(0)).toThrow();
    expect(() => calcCh340Divisor(-115200)).toThrow();
    expect(() => calcCh340Divisor(Number.NaN)).toThrow();
  });
});
