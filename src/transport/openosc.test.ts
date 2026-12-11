import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MANUAL_SCALE,
  captureTimeAtUnitX,
  exportCaptureCsv,
  resolveCaptureScale,
  sampleChannelAtUnitX,
  toScreenChannel,
} from "../model/capture.ts";
import { computeCaptureFft, DEFAULT_FFT_CONFIG } from "../dsp/fft.ts";
import { extractXyData } from "../dsp/xy.ts";
import type { ByteStreamTransport } from "./byte-transport.ts";
import { connectOpenOsc, parseOpenOscWaveform, ScpiReplyReader, serialDeviceFamily } from "./openosc.ts";

const encode = (text: string) => new TextEncoder().encode(text);
const waveform = (header: string, codes: number[]) => Uint8Array.from([...encode(header), ...codes]);
const block = (payload: Uint8Array) => {
  const header = encode("#9" + String(payload.length).padStart(9, "0"));
  const bytes = new Uint8Array(header.length + payload.length + 1);
  bytes.set(header);
  bytes.set(payload, header.length);
  bytes[bytes.length - 1] = 10;
  return bytes;
};

const ch2Record = waveform("5,1\nCHAN2,0,0,3,1,0.001,-0.002,0,0.1,2,128\n", [120, 130, 140]);
const preview = waveform("6,2\nCHAN1,0,1,2,1,0.002,-0.002,0,0.1,0,128\nCHAN2,0,1,2,1,0.002,-0.002,0,0.1,2,128\n", [
  120, 140, 128, 132, 125, 135, 120, 130,
]);

function fakeTransport(profile = "DS1052", capabilities = "MODEL=ZT703S,FW=0.23.20,DATA=WAVE;VIEW,UNKNOWN=1") {
  let onData: ((bytes: Uint8Array) => void) | undefined;
  let onDisconnect: ((reason: string) => void) | undefined;
  const emit = (data: Uint8Array) => onData?.(data);
  const transport: ByteStreamTransport = {
    deviceLabel: "0483:572a",
    isConnected: true,
    onData(listener) {
      onData = listener;
      return () => { onData = undefined; };
    },
    onDisconnect(listener) {
      onDisconnect = listener;
      return () => { onDisconnect = undefined; };
    },
    close: vi.fn(async () => {}),
    write: vi.fn(async (command: Uint8Array) => {
      const request = new TextDecoder().decode(command);
      if (request === "*IDN?\n") emit(encode(`OpenOSC,${profile},serial,0.23.20\n`));
      if (request === "SYST:CAP?\n") emit(encode(capabilities + "\n"));
    }),
  };
  return { transport, emit, drop: () => onDisconnect?.("USB disconnected") };
}

describe("OpenOSC port selection", () => {
  it("only identifies known CDC ports as OpenOSC in Auto", () => {
    expect(serialDeviceFamily({ usbVendorId: 0x0483, usbProductId: 0x572a }, "auto")).toBe("openosc");
    expect(serialDeviceFamily({ usbVendorId: 0x1a86, usbProductId: 0x572a }, "auto")).toBe("zeeweii");
    expect(serialDeviceFamily({ usbVendorId: 0x1a86 }, "openosc")).toBeNull();
    expect(serialDeviceFamily({ usbVendorId: 0x0483, usbProductId: 0x5740 }, "auto")).toBeNull();
    expect(serialDeviceFamily({}, "auto")).toBeNull();
    expect(serialDeviceFamily({}, "openosc")).toBe("openosc");
  });
});

describe("SCPI reply framing", () => {
  it("accepts fragmented blocks, embedded LF and a separate terminator", () => {
    const data = block(Uint8Array.of(10, 13, 35));
    const reader = new ScpiReplyReader(true);
    for (const byte of data.slice(0, -1)) expect(reader.push(Uint8Array.of(byte))).toBeUndefined();
    expect(reader.push(data.slice(-1))).toEqual(Uint8Array.of(10, 13, 35));
  });

  it("accepts CRLF together or split across chunks and rejects an extra CR", () => {
    const data = encode("#13abc\r\n");
    const reader = new ScpiReplyReader(true);
    expect(new ScpiReplyReader(true).push(data)).toEqual(encode("abc"));
    expect(reader.push(data.slice(0, -1))).toBeUndefined();
    expect(reader.push(data.slice(-1))).toEqual(encode("abc"));
    expect(() => new ScpiReplyReader(true).push(encode("#13abc\r\r\n"))).toThrow(/terminator/);
  });

  it("validates the length and terminator, and accepts a text reply to a binary query", () => {
    expect(() => new ScpiReplyReader(true).push(encode("#199"))).not.toThrow();
    expect(() => new ScpiReplyReader(true).push(encode("#9999999999"))).toThrow(/size/);
    expect(() => new ScpiReplyReader(true).push(encode("#1x"))).toThrow(/length/);
    expect(() => new ScpiReplyReader(true).push(encode("#11xx"))).toThrow(/terminator/);
    expect(new ScpiReplyReader(true).push(encode("NAN\n"))).toBe("NAN");
  });
});

describe("OpenOSC waveform calibration", () => {
  it("uses the shared capture ID fallback without Web Crypto", () => {
    vi.stubGlobal("crypto", undefined);
    try {
      expect(parseOpenOscWaveform(ch2Record, "ZT703S", false).id).toMatch(/^cap_/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([false, true])("rejects one-point waveforms (preview=%s)", (isPreview) => {
    const payload = waveform(
      `5,1\nCHAN2,0,${Number(isPreview)},1,1,0.001,-0.002,0,0.1,2,128\n`,
      isPreview ? [120, 130] : [120],
    );
    expect(() => parseOpenOscWaveform(payload, "ZT703S", isPreview)).toThrow(/at least two points/);
  });

  it("preserves CH2 identity, sign and absolute sample timing through cursor and CSV", () => {
    const capture = parseOpenOscWaveform(ch2Record, "ZT703S", false);
    const scale = resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE);
    expect(capture.ch1).toBeNull();
    expect(capture.ch2).toMatchObject({ samples: Uint8Array.of(120, 130, 140) });
    expect(capture.rawBytes.length).toBe(0);
    expect(captureTimeAtUnitX(capture, scale, 0.5)).toBe(-0.001);
    expect(sampleChannelAtUnitX(capture, capture.ch2, 1, false, scale.vPerDivCh2, scale.vOffCh2))
      .toEqual({ index: 2, volts: 1, screenByte: 115 });
    expect(exportCaptureCsv(capture, scale)).toBe(
      "index,time_s,ch2_V\n0,-2.000000e-3,-1.000000\n1,-1.000000e-3,0.000000\n2,0.000000e+0,1.000000\n",
    );
  });

  it("keeps the physical envelope bounds and projects them to the screen in the right order", () => {
    const capture = parseOpenOscWaveform(preview, "ZT706S", true);
    const scale = resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE);
    expect(capture.ch1).toMatchObject({ min: Uint8Array.of(120, 128), max: Uint8Array.of(140, 132) });
    expect(toScreenChannel(capture.ch1!)).toMatchObject({ min: Uint8Array.of(115, 123), max: Uint8Array.of(135, 127) });
    expect(exportCaptureCsv(capture, scale)).toContain("0,-2.000000e-3,-0.800000,1.200000,-0.500000,0.500000");
    expect(computeCaptureFft(capture, scale, DEFAULT_FFT_CONFIG, false)).toBeNull();
    expect(() => parseOpenOscWaveform(preview.slice(0, -1), "ZT706S", true)).toThrow(/payload/);
  });

  it("shares calibrated dual-channel data with XY and uses the reported sample interval for FFT", () => {
    const codes = Array.from({ length: 64 }, (_, i) => Math.round(128 + 16 * Math.sin(i * Math.PI / 8)));
    const payload = waveform(
      "7,2\nCHAN1,0,0,64,1,0.001,0,0,0.05,0,128\nCHAN2,0,0,64,1,0.001,0,0,0.1,0,128\n",
      [...codes, ...codes],
    );
    const capture = parseOpenOscWaveform(payload, "ZT703S", false);
    const scale = resolveCaptureScale(capture, DEFAULT_MANUAL_SCALE);
    const xy = extractXyData(capture, scale, false);
    expect(xy?.correlation).toBeCloseTo(1);
    expect(xy?.xMaxV).toBeCloseTo(0.8);
    expect(xy?.yMaxV).toBeCloseTo(1.6);
    const fft = computeCaptureFft(capture, scale, DEFAULT_FFT_CONFIG, false);
    expect(fft?.sampleRateHz).toBe(1000);
    expect(fft?.exactSampleRate).toBe(true);
  });
});

describe("OpenOSC session", () => {
  it("trims padded identity and capability fields and list entries", async () => {
    const { transport } = fakeTransport(" DS1052 ", " MODEL = ZT706S , FW = 0.23.21 , DATA = WAVE ; ENV ");
    const session = await connectOpenOsc(transport);
    expect(session.identity).toEqual({ family: "openosc", model: "ZT706S", firmware: "0.23.21" });
    expect(session.capabilities.preview).toBe(true);
    await session.close();
  });

  it("serializes capture requests and handles a complete no-record reply", async () => {
    const { transport, emit } = fakeTransport();
    const session = await connectOpenOsc(transport);
    expect(session.identity).toEqual({ family: "openosc", model: "ZT703S", firmware: "0.23.20" });
    const first = session.capture("preview");
    const second = session.capture("waveform");
    await vi.waitFor(() => expect(transport.write).toHaveBeenCalledTimes(3));
    emit(encode("NAN\n"));
    expect(await first).toBeNull();
    await vi.waitFor(() => expect(transport.write).toHaveBeenCalledTimes(4));
    emit(block(ch2Record));
    expect((await second)?.item.ch2).toMatchObject({ samples: Uint8Array.of(120, 130, 140) });
    await session.close();
  });

  it("drops pending and queued queries after an incomplete block and disconnect", async () => {
    const { transport, emit, drop } = fakeTransport();
    const session = await connectOpenOsc(transport);
    const results = Promise.allSettled([session.capture("waveform"), session.capture("preview")]);
    await vi.waitFor(() => expect(transport.write).toHaveBeenCalledTimes(3));
    emit(encode("#19abc"));
    drop();
    expect((await results).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect(transport.write).toHaveBeenCalledTimes(3);
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it("drains an aborted in-flight preview and skips a cancelled restart before the queued raw capture", async () => {
    const { transport, emit } = fakeTransport();
    const session = await connectOpenOsc(transport);
    const active = new AbortController();
    const restarted = new AbortController();
    const first = session.capture("preview", active.signal);
    await vi.waitFor(() => expect(transport.write).toHaveBeenCalledTimes(3));
    active.abort();
    const second = session.capture("preview", restarted.signal);
    restarted.abort();
    const raw = session.capture("waveform");
    const cancelled = Promise.allSettled([first, second]);
    const response = block(preview);
    emit(response.slice(0, -1));
    expect(transport.write).toHaveBeenCalledTimes(3);
    emit(response.slice(-1));
    expect((await cancelled).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    await vi.waitFor(() => expect(transport.write).toHaveBeenCalledTimes(4));
    expect(transport.write).toHaveBeenLastCalledWith(encode("WAV:FRAM?\n"));
    emit(block(ch2Record));
    expect((await raw)?.item.ch2).toMatchObject({ samples: Uint8Array.of(120, 130, 140) });
    await session.close();
  });

  it("instructs the user to switch profiles when the instrument is in DMM mode", async () => {
    const { transport } = fakeTransport("XDM1041");
    await expect(connectOpenOsc(transport)).rejects.toThrow(/switch the instrument to Scope/i);
    expect(transport.close).toHaveBeenCalledOnce();
  });
});
