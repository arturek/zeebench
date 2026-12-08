import { describe, expect, it } from "vitest";
import {
  isScreenshotPacket,
  parseScreenshot,
  pixelToVolts,
  type ChannelSettings,
} from "./screenshot.ts";
import { ADC_VALUE_MID, formatFreq, formatMicrovolts, formatPicoseconds } from "./units.ts";

describe("2048-byte Gallery screenshot parser & formatters", () => {
  it("formats voltages, times, and frequencies cleanly", () => {
    expect(formatMicrovolts(0, 0)).toBe("0.00V");
    expect(formatMicrovolts(1_000_000, 0)).toBe("1.00V");
    expect(formatMicrovolts(500_000, 0)).toBe("500.0mV");
    expect(formatMicrovolts(500, 0)).toBe("500.0µV");
    expect(formatPicoseconds(1_000_000_000)).toBe("1.00ms");
    expect(formatPicoseconds(1_000_000_000_000)).toBe("1.00s");
    expect(formatFreq(1000)).toBe("1.00kHz");
    expect(formatFreq(1_000_000)).toBe("1.00MHz");
  });

  it("matches pixelToVolts device calibration formula", () => {
    const ch: ChannelSettings = {
      enabled: true,
      vdivIndex: 7,
      voltScaleUv: 100_000,
      zeroVoltPixels: 0,
      zeroVoltUv: 0,
      triggerLevelUv: 0,
      triggerLevelPixels: 0,
      coupling: 0,
      probeMode: 0,
      enabledMeasurements: 0,
    };
    expect(pixelToVolts(ch, ADC_VALUE_MID)).toBeCloseTo(-0.004, 6);
  });

  it("parses DSO3D12, DSO2512G v2, and DSO2512G v1 offsets and filters garbage measurements", () => {
    expect(isScreenshotPacket(new Uint8Array(2048))).toBe(true);
    expect(isScreenshotPacket(new Uint8Array(100))).toBe(false);

    const buf = new Uint8Array(2048);
    const dv = new DataView(buf.buffer);
    // DSO3D12 settings
    buf[1202] = 1; // CH2 enabled
    buf[1216] = 18; // 1ms/div
    dv.setBigUint64(1220, 1_000_000n, true);
    dv.setUint32(1268, 1_000_000, true); // CH1 1V/div
    dv.setUint32(1332, 500_000, true); // CH2 500mV/div
    // CH1 measurements at 1540: pk_pk = 3.3V, uninitialized max = 9e15 uV -> NaN
    dv.setBigInt64(1540, 3_300_000n, true);
    dv.setBigInt64(1540 + 32, 9_000_000_000_000_000n, true);
    dv.setBigInt64(1540 + 88, 1_000_000_000n, true); // 1 kHz in uHz
    dv.setInt16(1540 + 96, 500, true); // 50.0% duty

    const pkt3d = parseScreenshot(buf, "dso3d12");
    expect(pkt3d.settings.ch2.enabled).toBe(true);
    expect(pkt3d.ch2Min?.length).toBe(300);
    expect(pkt3d.scopeState.ch1?.measurements?.pkPkV).toBeCloseTo(3.3, 5);
    expect(Number.isNaN(pkt3d.scopeState.ch1?.measurements?.maxV ?? 0)).toBe(true);
    expect(pkt3d.scopeState.ch1?.measurements?.freqHz).toBeCloseTo(1000, 3);
    expect(pkt3d.scopeState.ch1?.measurements?.posDutyPct).toBeCloseTo(50.0, 2);

    // Ensure v2 and v1 parse cleanly too
    const bufV1 = new Uint8Array(2048);
    const dv1 = new DataView(bufV1.buffer);
    dv1.setBigUint64(1408, 1_000_000n, true); // V1 scales x10 -> 10 MSa/s
    const pktV1 = parseScreenshot(bufV1, "dso2512g-v1");
    expect(pktV1.settings.sampleRateMeasHz).toBe(10_000_000);

    const pktV2 = parseScreenshot(bufV1, "dso2512g-v2");
    expect(pktV2.settings.sampleRateMeasHz).toBe(1_000_000);
  });

  it("computes screen-center vOffsetV and physical triggerLevelV when channel is offset", () => {
    const buf = new Uint8Array(2048);
    const dv = new DataView(buf.buffer);
    // CH1 @ 1 V/div, x1 probe, 0V ground moved 2 divs DOWN (-50 px => zeroVoltUv = -2 V)
    // Trigger physically at +1.5 V above 0V => screen-relative triggerLevelUv = -0.5 V (-12.5 px)
    dv.setUint32(1268, 1_000_000, true);
    dv.setInt32(1272, -50, true);
    dv.setBigInt64(1276, -2_000_000n, true);
    dv.setBigInt64(1292, -500_000n, true);
    dv.setInt32(1300, -12, true);

    const pkt = parseScreenshot(buf, "dso3d12");
    // Screen center is +2.0 V when 0 V sits 2 divs below center
    expect(pkt.scopeState.ch1?.vOffsetV).toBeCloseTo(2.0, 6);
    // Physical trigger level relative to 0 V is +1.5 V
    expect(pkt.scopeState.triggerLevelV).toBeCloseTo(1.5, 6);
    // Canvas marker unitY = 0.5 - (triggerLevelV - vOffsetV) / (8 * vDiv) = 0.5 - (-0.5)/8 = 0.5625
    const unitY = 0.5 - (pkt.scopeState.triggerLevelV - (pkt.scopeState.ch1?.vOffsetV ?? 0)) / 8;
    expect(unitY).toBeCloseTo(0.5625, 6);
  });
});
