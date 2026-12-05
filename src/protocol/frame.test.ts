import { describe, expect, it } from "vitest";
import { concatBytes } from "./bytes.ts";
import {
  FRAME_DATA,
  FRAME_HELLO,
  FRAME_INFO,
  FRAME_VERSION,
  FrameParser,
  packFrame,
} from "./frame.ts";

describe("ZeeTweak FrameParser", () => {
  it("round-trips empty and non-empty frames byte-by-byte", () => {
    const f1 = packFrame(FRAME_HELLO, 1);
    const payload = new Uint8Array([1, 2, 3, 4, 0xa5, 0x5a, 99]);
    const f2 = packFrame(FRAME_DATA, 0x1234, payload);
    const stream = concatBytes([new Uint8Array([0x00, 0xaa, 0xa5, 0x00]), f1, f2]);

    let t = 0;
    const parser = new FrameParser({ nowMs: () => t });
    for (let i = 0; i < stream.length; i++) {
      parser.feed(stream.subarray(i, i + 1));
    }

    const out1 = parser.pop();
    expect(out1).not.toBeNull();
    expect(out1?.version).toBe(FRAME_VERSION);
    expect(out1?.type).toBe(FRAME_HELLO);
    expect(out1?.seq).toBe(1);
    expect(out1?.payload.length).toBe(0);
    expect(out1?.crcOk).toBe(true);

    const out2 = parser.pop();
    expect(out2).not.toBeNull();
    expect(out2?.type).toBe(FRAME_DATA);
    expect(out2?.seq).toBe(0x1234);
    expect(Array.from(out2?.payload ?? [])).toEqual(Array.from(payload));
    expect(out2?.crcOk).toBe(true);
    expect(parser.pop()).toBeNull();
  });

  it("reports corrupt CRC frame and resyncs to subsequent valid frame", () => {
    const bad = packFrame(FRAME_INFO, 7, new Uint8Array([1, 2, 3, 4]));
    bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 0xff;
    const good = packFrame(FRAME_INFO, 8, new Uint8Array([9, 8, 7]));

    const parser = new FrameParser({ nowMs: () => 10 });
    parser.feed(concatBytes([bad, good]));

    const fBad = parser.pop();
    expect(fBad?.crcOk).toBe(false);
    const fGood = parser.pop();
    expect(fGood?.crcOk).toBe(true);
    expect(fGood?.seq).toBe(8);
    expect(Array.from(fGood?.payload ?? [])).toEqual([9, 8, 7]);
  });

  it("flushes stale partial fragments after staleTimeoutMs", () => {
    let now = 100;
    const parser = new FrameParser({ nowMs: () => now, staleTimeoutMs: 150 });
    const frame = packFrame(FRAME_HELLO, 42);
    parser.feed(frame.subarray(0, 5));
    expect(parser.bufferedBytes).toBe(5);

    now += 200;
    const fresh = packFrame(FRAME_HELLO, 43);
    parser.feed(fresh);
    const out = parser.pop();
    expect(out?.crcOk).toBe(true);
    expect(out?.seq).toBe(43);
  });
});
