import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createPhosphorDemoCapture } from "../dsp/demo-traces.ts";
import { capturesToZwCapRecords, DEFAULT_MANUAL_SCALE, resolveCaptureScale, sampleCodeToVolts, type CaptureItem, type WaveformChannel } from "../model/capture.ts";
import {
  isSrOrZbsArchive, MAX_CONTAINER_FILE_BYTES, parseCaptureContainer, parseSampleRate,
  readContainerFile, serializeCaptureContainer,
} from "./sr-container.ts";
import { buildZipArchive, readZipArchive } from "./zip.ts";

const encode = (value: string) => new TextEncoder().encode(value);

function capture(): CaptureItem {
  return {
    ...createPhosphorDemoCapture(),
    rawBytes: Uint8Array.of(1, 2, 3),
    deviceFirmware: "5.2",
    timing: { startS: -2e-6, stepS: 1 / 25e6 },
    visibleRange: { start: 1, end: 3 },
    ch1: { label: "Input", kind: "raw", samples: Uint8Array.of(0, 100, 255) },
    ch2: { label: "Output", kind: "raw", samples: Uint8Array.of(2, 6, 12), calibration: { zeroCode: 6, voltsPerCode: 0.5 } },
  };
}

function volts(ch: WaveformChannel | null) {
  if (ch?.kind !== "raw") throw new Error("Missing raw samples");
  return Array.from(ch.samples, code => sampleCodeToVolts(ch, code, 1, 0));
}

function pack(files: Map<string, Uint8Array>) {
  return buildZipArchive(Array.from(files, ([name, data]) => ({ name, data })));
}

describe("capture containers", () => {
  it("checks the file size before allocating the input buffer", async () => {
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(1));
    await expect(readContainerFile({ size: MAX_CONTAINER_FILE_BYTES + 1, arrayBuffer })).rejects.toThrow(/128 MiB/);
    expect(arrayBuffer).not.toHaveBeenCalled();
    await readContainerFile({ size: MAX_CONTAINER_FILE_BYTES, arrayBuffer });
    expect(arrayBuffer).toHaveBeenCalledOnce();
  });

  it.each([[11, 9], [15, 11, 13, 9]].map(indices => ({ indices })))(
    "loads sparse analog indices $indices in numeric order and reports omissions", async ({ indices }) => {
      const metadata = ["[device 1]", "total probes=8", `total analog=${indices.length}`, "samplerate=2 MHz",
        ...indices.map(index => `analog${index}=A${index - 9}`)];
      const data = buildZipArchive([
        { name: "version", data: encode("2") },
        { name: "metadata", data: encode(metadata.join("\n")) },
        ...indices.map(index => ({
          name: `analog-1-${index}-1`, data: new Uint8Array(Float32Array.of(0, index).buffer),
        })),
      ]);
      const warn = vi.fn();
      const [item] = await parseCaptureContainer(data, "session.sr", warn);
      expect(item).toMatchObject({ ch1: { label: "A0" }, ch2: { label: "A2" } });
      expect(volts(item!.ch1)[1]).toBeCloseTo(9);
      expect(volts(item!.ch2)[1]).toBeCloseTo(11);
      if (indices.length > 2) expect(warn).toHaveBeenCalledWith("Imported first 2 of 4 analog channels from session.sr.");
      else expect(warn).not.toHaveBeenCalled();
    },
  );

  it("falls back to contiguous positions after logic probes when analog keys are absent", async () => {
    const data = buildZipArchive([
      { name: "version", data: encode("2") },
      { name: "metadata", data: encode("[device 1]\ntotal probes=8\ntotal analog=1\nsamplerate=500 Hz") },
      { name: "analog-1-9-1", data: new Uint8Array(8) },
    ]);
    expect((await parseCaptureContainer(data))[0]).toMatchObject({ ch1: { label: "CH1" }, ch2: null });
  });

  it.each([[0.5, 1], [2.75, 3], [25e6, 25e6]])("reports sigrok rounding for %d Hz and keeps exact timing", async (rate, expected) => {
    const original = capture();
    original.timing = { startS: 0, stepS: 1 / rate };
    const onWarning = vi.fn();
    const data = serializeCaptureContainer(original, { format: "sr", onWarning });
    expect(new TextDecoder().decode((await readZipArchive(data)).get("metadata"))).toContain(`samplerate=${expected} Hz`);
    expect((await parseCaptureContainer(data))[0]?.timing).toEqual(original.timing);
    if (rate === expected) expect(onWarning).not.toHaveBeenCalled();
    else expect(onWarning).toHaveBeenCalledWith(expect.stringContaining(`${rate} Hz to ${expected} Hz`));
  });

  it("recognizes oversized sessions before enforcing the extraction entry limit", async () => {
    const data = buildZipArchive([
      { name: "version", data: encode("2") },
      { name: "metadata", data: encode("[device 1]") },
      ...Array.from({ length: 257 }, (_, i) => ({ name: `analog-1-1-${i + 1}`, data: new Uint8Array(4) })),
    ]);
    expect(isSrOrZbsArchive(data)).toBe(true);
    await expect(parseCaptureContainer(data)).rejects.toThrow(/ZIP entry count exceeds limit/);
  });

  it.each(["sr", "zbs"] as const)("round-trips both channels and instrument state in .%s", async format => {
    const original = capture();
    const bytes = serializeCaptureContainer(original, { format });
    expect(isSrOrZbsArchive(bytes)).toBe(true);
    const [item] = await parseCaptureContainer(bytes, "renamed.sr");
    expect(item?.id).not.toEqual(original.id);
    expect(item).toMatchObject({ ...original, id: item!.id });
  });

  it("preserves envelope edges and legacy payload while publishing midpoints", async () => {
    const original = capture();
    original.kind = "live-envelope";
    original.ch1 = { kind: "envelope", min: Uint8Array.of(10, 20, 30), max: Uint8Array.of(20, 30, 40) };
    original.ch2 = null;
    delete original.timing;
    const bytes = serializeCaptureContainer(original, { format: "zbs", includeZeebenchMeta: false });
    const [item] = await parseCaptureContainer(bytes);
    expect(item?.ch1).toMatchObject(original.ch1);
    expect(item?.timing).toBeUndefined();
    expect(item?.rawBytes).toEqual(original.rawBytes);
    const files = await readZipArchive(bytes);
    expect(new DataView(files.get("analog-1-1-1")!.slice().buffer).getFloat32(0, true))
      .toBeCloseTo(sampleCodeToVolts(original.ch1, 15, 1, 0));
  });

  it("keeps a timed CH2-only input in its original slot", async () => {
    const original = { ...capture(), ch1: null };
    const [item] = await parseCaptureContainer(serializeCaptureContainer(original));
    expect(item?.ch1).toBeNull();
    expect(item?.ch2).toEqual(original.ch2);
    expect(capturesToZwCapRecords([item!])).toHaveLength(0);
  });

  it("retains manual scales and original wm-tools payload for legacy captures", async () => {
    const original = capture();
    delete original.timing;
    original.scopeState = null;
    original.ch2 = null;
    original.kind = "ascii-dump";
    const manualScale = { ...DEFAULT_MANUAL_SCALE, vPerDivCh1: 0.1, vOffCh1: -3, tPerDivMs: 2 };
    const [item] = await parseCaptureContainer(serializeCaptureContainer(original, { format: "zbs", manualScale }));
    expect(resolveCaptureScale(item!, DEFAULT_MANUAL_SCALE)).toMatchObject(manualScale);
    expect(capturesToZwCapRecords([item!])).toEqual(capturesToZwCapRecords([original]));
  });

  it("opens the standard entries alone as a sigrok session", async () => {
    const original = capture();
    const files = await readZipArchive(serializeCaptureContainer(original));
    files.delete("zeebench.json");
    const plain = serializeCaptureContainer(original, { format: "sr", includeZeebenchMeta: false });
    expect([...(await readZipArchive(plain)).keys()]).toEqual(["version", "metadata", "analog-1-1-1", "analog-1-2-1"]);
    for (const data of [pack(files), plain]) {
      const [item] = await parseCaptureContainer(data, "session.sr");
      expect(item).toMatchObject({ title: "session.sr", timing: { stepS: 1 / 25e6 }, ch1: { label: "Input" }, ch2: { label: "Output" } });
      for (const id of ["ch1", "ch2"] as const) {
        const values = volts(item![id]);
        volts(original[id]).forEach((value, i) => expect(values[i]).toBeCloseTo(value, 5));
      }
    }
  });

  it("sorts chunk numbers numerically and fits constant voltages", async () => {
    const files = await readZipArchive(serializeCaptureContainer(capture(), { format: "sr", includeZeebenchMeta: false }));
    for (const [chunk, sample] of [[10, 3], [2, 2], [1, 1]] as const) {
      files.set(`analog-1-1-${chunk}`, new Uint8Array(Float32Array.of(sample).buffer));
    }
    files.set("analog-1-2-1", new Uint8Array(Float32Array.of(-5, -5, -5).buffer));
    const [item] = await parseCaptureContainer(pack(files));
    expect(volts(item!.ch1)[1]).toBeCloseTo(2, 2);
    expect(volts(item!.ch1)[2]).toBeCloseTo(3);
    expect(volts(item!.ch2)).toEqual([-5, -5, -5]);
  });

  it("imports deflated analog channels following eight logic probes", async () => {
    // Generated with sigrok-cli -d demo --samples 10 -C D0,D1,A0,A1 -o sigrok-demo.sr
    const bytes = new Uint8Array(readFileSync(new URL("./fixtures/sigrok-demo.sr", import.meta.url)));
    const [item] = await parseCaptureContainer(bytes);
    expect(item).toMatchObject({ timing: { stepS: 1 / 200000 }, ch1: { label: "A0" }, ch2: { label: "A1" } });
    expect(volts(item!.ch1)).toEqual([...Array(5).fill(-10), ...Array(5).fill(10)]);
    expect(volts(item!.ch2)[5]).toBeCloseTo(10);
  });

  it.each([["500 Hz", 500], ["250 kHz", 250e3], ["25 MHz", 25e6], ["1.5 GHz", 1.5e9]] as const)(
    "parses %s", (text, expected) => expect(parseSampleRate(text)).toBe(expected),
  );

  it("distinguishes history ZIPs and rejects unsupported content", async () => {
    expect(isSrOrZbsArchive(buildZipArchive([{ name: "history.json", data: encode("{}") }]))).toBe(false);
    expect(() => serializeCaptureContainer({ ...capture(), kind: "lcd-screenshot" })).toThrow(/LCD/);
    const files = await readZipArchive(serializeCaptureContainer(capture()));
    files.set("zeebench.json", encode('{"schemaVersion":2}'));
    await expect(parseCaptureContainer(pack(files))).rejects.toThrow(/schemaVersion/);
    files.delete("zeebench.json");
    files.set("metadata", encode("[device 1]\ntotal probes=8\n"));
    await expect(parseCaptureContainer(pack(files))).rejects.toThrow(/Logic-only/);
  });

  it("round-trips triggerSample and rollMode through .zbs container", async () => {
    const original: CaptureItem = {
      ...capture(),
      triggerSample: 1,
      rollMode: true,
    };
    const data = serializeCaptureContainer(original, { format: "zbs" });
    const [restored] = await parseCaptureContainer(data, "trig.zbs");
    expect(restored?.triggerSample).toBe(1);
    expect(restored?.rollMode).toBe(true);
  });
});
