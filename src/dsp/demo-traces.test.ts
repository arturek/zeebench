import { describe, expect, it } from "vitest";
import { createPhosphorDemoCapture, createSincDemoCapture } from "./demo-traces.ts";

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
});
