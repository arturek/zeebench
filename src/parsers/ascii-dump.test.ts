import { describe, expect, it } from "vitest";
import { isAsciiDump, parseAsciiCaptures } from "./ascii-dump.ts";

describe("Stock ASCII debug dump parser", () => {
  it("parses dual-channel NUL-separated dumps and normalizes to screen coordinates", () => {
    const raw =
      "noise\r\n--------CH1--------\r\n0 \x00127 \x00255 \x00bad 999 100 \x00" +
      "--------CH2--------\r\n10 \x0020 \x00" +
      "\n---DSO3D12-META---\ncaptured=2026-01-01\n";
    const bytes = new TextEncoder().encode(raw);
    expect(isAsciiDump(bytes)).toBe(true);

    const captures = parseAsciiCaptures(bytes);
    expect(captures.length).toBe(1);
    const cap = captures[0];
    expect(Array.from(cap?.ch1 ?? [])).toEqual([255, 128, 0, 155]);
    expect(Array.from(cap?.ch2 ?? [])).toEqual([245, 235]);
  });

  it("parses multiple consecutive captures in a single file", () => {
    const raw = "--------CH1--------\n1 2\n--------CH1--------\n3 4\n";
    const captures = parseAsciiCaptures(new TextEncoder().encode(raw));
    expect(captures.length).toBe(2);
    expect(Array.from(captures[0]?.ch1 ?? [])).toEqual([254, 253]);
    expect(Array.from(captures[1]?.ch1 ?? [])).toEqual([252, 251]);
  });
});
