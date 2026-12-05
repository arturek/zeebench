import { encode } from "cborg";
import { describe, expect, it } from "vitest";
import {
  ZWCAP_MAGIC,
  deserializeZwCap,
  isZwCap,
  serializeZwCap,
  type ZwCapRecord,
} from "./zwcap.ts";

describe(".zwcap CBOR container", () => {
  it("round-trips schema v2 records with waveforms and scope state", () => {
    const rec: ZwCapRecord = {
      schemaVersion: 2,
      sourceFormat: "HiddenAsciiDump",
      deviceModel: "DSO3D12",
      capturedAt: "2026-12-05T21:00:00Z",
      rawPayload: new Uint8Array([1, 2, 3]),
      scopeState: null,
      waveforms: [
        {
          kind: "raw",
          channel: 1,
          samples: new Uint8Array([100, 127, 200]),
          sampleIntervalS: 1e-6,
          voltsPerCount: null,
        },
      ],
    };

    const bytes = serializeZwCap([rec]);
    expect(isZwCap(bytes)).toBe(true);
    const decoded = deserializeZwCap(bytes);
    expect(decoded.length).toBe(1);
    expect(decoded[0]?.deviceModel).toBe("DSO3D12");
    const wf = decoded[0]?.waveforms[0];
    expect(wf?.kind).toBe("raw");
    if (wf?.kind === "raw") {
      expect(Array.from(wf.samples)).toEqual([100, 127, 200]);
    }
  });

  it("inverts legacy schema v1 ASCII CH1 samples on load", () => {
    const legacy = encode([
      {
        schema_version: 1,
        source_format: "HiddenAsciiDump",
        device_model: "DSO3D12",
        captured_at: null,
        raw_payload: [],
        scope_state: null,
        waveforms: [
          {
            RawSamples: {
              channel: 1,
              counts: [10, 20],
              sample_interval_s: null,
              volts_per_count: null,
            },
          },
        ],
      },
    ]);
    const buf = new Uint8Array(ZWCAP_MAGIC.length + legacy.length);
    buf.set(ZWCAP_MAGIC, 0);
    buf.set(legacy, ZWCAP_MAGIC.length);

    const decoded = deserializeZwCap(buf);
    const wf = decoded[0]?.waveforms[0];
    expect(wf?.kind).toBe("raw");
    if (wf?.kind === "raw") {
      expect(Array.from(wf.samples)).toEqual([245, 235]);
    }
  });

  it("rejects non-.zwcap files", () => {
    expect(() => deserializeZwCap(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]))).toThrow(/magic/i);
  });
});
