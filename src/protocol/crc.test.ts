import { describe, expect, it } from "vitest";
import { crc16CcittFalse, crc16Xmodem, crc32, jamCrc32 } from "./crc.ts";

const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);

describe("CRC implementations", () => {
  it("computes standard CRC-16/CCITT-FALSE check value for '123456789'", () => {
    expect(crc16CcittFalse(ascii("123456789"))).toBe(0x29b1);
    expect(crc16CcittFalse(new Uint8Array(0))).toBe(0xffff);
  });

  it("computes standard CRC-16/XMODEM check value for '123456789'", () => {
    expect(crc16Xmodem(ascii("123456789"))).toBe(0x31c3);
    expect(crc16Xmodem(new Uint8Array(0))).toBe(0x0000);
  });

  it("computes standard IEEE CRC-32 check value for '123456789'", () => {
    expect(crc32(ascii("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0x00000000);
  });

  it("computes standard JAMCRC-32 check value for '123456789'", () => {
    expect(jamCrc32(ascii("123456789"))).toBe(0x340bc6d9);
    expect(jamCrc32(new Uint8Array(0))).toBe(0xffffffff);
  });
});
