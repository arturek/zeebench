import { describe, expect, it } from "vitest";
import {
  FS9922_PACKET_LEN,
  Fs9922StreamParser,
  computeDmmStats,
  exportDmmCsv,
  formatDmmSiValue,
  isValidFs9922Packet,
  looksLikeLowBaudDmmBurst,
  parseFs9922Packet,
} from "./fs9922.ts";

function buildFs9922(opts: {
  sign?: "+" | "-";
  digits: string;
  point: number;
  sb1?: number;
  sb2?: number;
  sb3?: number;
  sb4?: number;
  bar?: number;
}): Uint8Array {
  const buf = new Uint8Array(FS9922_PACKET_LEN);
  buf[0] = (opts.sign ?? "+").charCodeAt(0);
  for (let i = 0; i < 4; i++) {
    buf[1 + i] = opts.digits.charCodeAt(i);
  }
  buf[5] = 0x20;
  buf[6] = opts.point;
  buf[7] = opts.sb1 ?? 0;
  buf[8] = opts.sb2 ?? 0;
  buf[9] = opts.sb3 ?? 0;
  buf[10] = opts.sb4 ?? 0;
  buf[11] = opts.bar ?? 0;
  buf[12] = 0x0d;
  buf[13] = 0x0a;
  return buf;
}

describe("FS9922-DMM4 multimeter parser", () => {
  it("decodes DC voltage (+5.012 V, AUTO, DC, bargraph)", () => {
    const pkt = buildFs9922({
      sign: "+",
      digits: "5012",
      point: 0x31, // X.XXX
      sb1: 0x20 | 0x10, // AUTO | DC
      sb4: 0x80, // V
      bar: 25,
    });
    expect(isValidFs9922Packet(pkt)).toBe(true);
    const r = parseFs9922Packet(pkt, 1000);
    expect(r).not.toBeNull();
    expect(r?.overload).toBe(false);
    expect(r?.displayDigits).toBe("5.012");
    expect(r?.displayValue).toBeCloseTo(5.012, 6);
    expect(r?.value).toBeCloseTo(5.012, 6);
    expect(r?.unitLabel).toBe("V");
    expect(r?.baseUnit).toBe("V");
    expect(r?.modeLabel).toBe("DC Voltage");
    expect(r?.flags.auto).toBe(true);
    expect(r?.flags.dc).toBe(true);
    expect(r?.flags.ac).toBe(false);
    expect(r?.barCount).toBe(25);
    expect(r?.barNegative).toBe(false);
  });

  it("decodes negative millivolts (-12.34 mV) and SI scaling", () => {
    const pkt = buildFs9922({
      sign: "-",
      digits: "1234",
      point: 0x32, // XX.XX
      sb1: 0x10 | 0x02, // DC | HOLD
      sb3: 0x40, // m
      sb4: 0x80, // V
      bar: 0x80 | 12,
    });
    const r = parseFs9922Packet(pkt, 2000);
    expect(r?.displayDigits).toBe("-12.34");
    expect(r?.displayValue).toBeCloseTo(-12.34, 6);
    expect(r?.value).toBeCloseTo(-0.01234, 8);
    expect(r?.unitLabel).toBe("mV");
    expect(r?.flags.hold).toBe(true);
    expect(r?.barNegative).toBe(true);
    expect(r?.barCount).toBe(12);
  });

  it("decodes kilo-ohms, nanofarads, continuity, diode, and overload (?0:?)", () => {
    const ohm = parseFs9922Packet(
      buildFs9922({
        digits: "0470",
        point: 0x34, // XXX.X -> 47.0 kΩ
        sb1: 0x20,
        sb3: 0x20, // k
        sb4: 0x20, // Ω
      }),
    );
    expect(ohm?.displayDigits).toBe("47.0");
    expect(ohm?.unitLabel).toBe("kΩ");
    expect(ohm?.value).toBeCloseTo(47_000, 3);
    expect(ohm?.modeLabel).toBe("Resistance");

    const cap = parseFs9922Packet(
      buildFs9922({
        digits: "1025",
        point: 0x32, // 10.25 nF
        sb2: 0x02, // n
        sb4: 0x04, // F
      }),
    );
    expect(cap?.displayDigits).toBe("10.25");
    expect(cap?.unitLabel).toBe("nF");
    expect(cap?.value).toBeCloseTo(10.25e-9, 15);
    expect(cap?.modeLabel).toBe("Capacitance");

    const ol = parseFs9922Packet(
      buildFs9922({
        digits: "?0:?",
        point: 0x30,
        sb3: 0x08, // Beep
        sb4: 0x20, // Ω
      }),
    );
    expect(ol?.overload).toBe(true);
    expect(ol?.displayDigits).toBe("OL");
    expect(ol?.value).toBeNull();
    expect(ol?.modeLabel).toBe("Continuity");
  });

  it("streams and resynchronizes across fragmented chunks with leading garbage", () => {
    const p1 = buildFs9922({ digits: "3301", point: 0x31, sb1: 0x10, sb4: 0x80 });
    const p2 = buildFs9922({ digits: "3305", point: 0x31, sb1: 0x10, sb4: 0x80 });
    const garbage = new Uint8Array([0x00, 0xff, 0xaa, 0x0d, 0x0a, 0x12]);

    const combined = new Uint8Array(garbage.length + p1.length + p2.length);
    combined.set(garbage, 0);
    combined.set(p1, garbage.length);
    combined.set(p2, garbage.length + p1.length);

    const parser = new Fs9922StreamParser();
    const out = [];
    // Feed 5 bytes at a time to exercise arbitrary USB chunk splits
    for (let i = 0; i < combined.length; i += 5) {
      out.push(...parser.feed(combined.subarray(i, Math.min(combined.length, i + 5)), 1000 + i));
    }

    expect(out.length).toBe(2);
    expect(out[0]?.displayDigits).toBe("3.301");
    expect(out[1]?.displayDigits).toBe("3.305");
  });

  it("detects 2400-baud bursts received at high baud without confusing ASCII dumps", () => {
    const lowBaudGarbage = new Uint8Array(64);
    lowBaudGarbage[10] = 0x80;
    lowBaudGarbage[25] = 0xf8;
    expect(looksLikeLowBaudDmmBurst(lowBaudGarbage)).toBe(true);

    const ascii = new TextEncoder().encode("--------CH1--------\n128 \0 129 \0 130 \0");
    expect(looksLikeLowBaudDmmBurst(ascii)).toBe(false);
  });

  it("computes contiguous unit stats, SI formatting, and CSV export", () => {
    const r1 = parseFs9922Packet(
      buildFs9922({ digits: "1000", point: 0x31, sb1: 0x10, sb4: 0x80 }),
      1000,
    )!;
    const r2 = parseFs9922Packet(
      buildFs9922({ digits: "5000", point: 0x32, sb1: 0x10, sb3: 0x40, sb4: 0x80 }), // 50.00 mV = 0.05 V
      2000,
    )!;
    const stats = computeDmmStats([r1, r2]);
    expect(stats?.validCount).toBe(2);
    expect(stats?.minSi).toBeCloseTo(0.05, 6);
    expect(stats?.maxSi).toBeCloseTo(1.0, 6);
    expect(stats?.avgSi).toBeCloseTo(0.525, 6);
    expect(formatDmmSiValue(0.05, "V")).toBe("50.00 mV");

    const csv = exportDmmCsv([r1, r2]);
    expect(csv).toContain("timestamp_iso,elapsed_s,display,unit,value_si,base_unit,mode,flags");
    expect(csv).toContain("1.000,V,");
    expect(csv).toContain("50.00,mV,");

    // Enriched CSV with Software Tare + Shunt Calculator
    const enrichedCsv = exportDmmCsv([r1, r2], {
      tare: { enabled: true, referenceSi: 0.05, unit: "V" },
      shunt: { enabled: true, resistanceOhms: 0.1 },
    });
    const lines = enrichedCsv.trim().split("\n");
    expect(lines[0]).toBe(
      "timestamp_iso,elapsed_s,display,unit,value_si,base_unit,mode,flags,rel_value_si,tare_ref_si,shunt_r_ohm,calc_current_a,calc_voltage_v,calc_power_w",
    );
    // Row 1: 1.00 V - 0.05 V = 0.95 V -> I = 9.5 A, P = 9.025 W
    expect(lines[1]).toContain("9.500000e-1,5.000000e-2,1.000000e-1,9.500000e+0,9.500000e-1,9.025000e+0");
    // Row 2: 0.05 V - 0.05 V = 0 V -> I = 0 A, P = 0 W
    expect(lines[2]).toContain("0.000000e+0,5.000000e-2,1.000000e-1,0.000000e+0,0.000000e+0,0.000000e+0");
  });
});
