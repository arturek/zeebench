import { makeId, type CaptureItem, type WaveformChannel } from "../model/capture.ts";
import type { ByteStreamTransport } from "./byte-transport.ts";
import type { DeviceFamily } from "./platform.ts";
import type { ScopeCaptureResult, ScopeSession } from "./scope-session.ts";
import type { SerialPortInfo } from "./web-serial.ts";

export const OPENOSC_USB_FILTER = { usbVendorId: 0x0483, usbProductId: 0x572a };
const MAX_POINTS = 524288;
const MAX_BLOCK = 2 * 2 * MAX_POINTS + 1536;
const decoder = new TextDecoder();
const encoder = new TextEncoder();

export function serialDeviceFamily(info: SerialPortInfo, preference: DeviceFamily): ScopeSession["identity"]["family"] | null {
  const cdc = info.usbVendorId === OPENOSC_USB_FILTER.usbVendorId &&
    info.usbProductId === OPENOSC_USB_FILTER.usbProductId;
  const ch340 = info.usbVendorId === 0x1a86;
  if (preference === "openosc") {
    const missingIds = !info.usbProductId &&
      (!info.usbVendorId || info.usbVendorId === OPENOSC_USB_FILTER.usbVendorId);
    return cdc || missingIds ? "openosc" : null;
  }
  if (preference === "auto" && cdc) return "openosc";
  return ch340 || (preference === "zeeweii" && !info.usbVendorId) ? "zeeweii" : null;
}

/** One SCPI response, including the line ending outside a definite-length binary block. */
export class ScpiReplyReader {
  private readonly header: number[] = [];
  private block: Uint8Array | null = null;
  private received = 0;
  private receivedTerminatorCr = false;
  private complete = false;

  constructor(private readonly expectsBinary: boolean) {}

  push(chunk: Uint8Array): string | Uint8Array | undefined {
    for (let i = 0; i < chunk.length;) {
      if (this.complete) throw new Error("Unexpected bytes after the SCPI response");
      if (this.block) {
        const n = Math.min(chunk.length - i, this.block.length - this.received);
        this.block.set(chunk.subarray(i, i + n), this.received);
        i += n;
        this.received += n;
        if (i === chunk.length) return;
        if (!this.receivedTerminatorCr && chunk[i] === 13) {
          this.receivedTerminatorCr = true;
          i++;
          if (i === chunk.length) return;
        }
        if (chunk[i++] !== 10 || i !== chunk.length) throw new Error("Invalid SCPI block terminator");
        this.complete = true;
        return this.block;
      }

      const byte = chunk[i++]!;
      this.header.push(byte);
      if (this.expectsBinary && this.header[0] === 35) {
        if (this.header.length === 1) continue;
        const digits = this.header[1]! - 48;
        if (digits < 1 || digits > 9) throw new Error("Invalid SCPI block header");
        if (this.header.length > 2 && (byte < 48 || byte > 57)) throw new Error("Invalid SCPI block length");
        if (this.header.length === digits + 2) {
          const length = Number(String.fromCharCode(...this.header.slice(2)));
          if (length > MAX_BLOCK) throw new Error("SCPI block exceeds the supported size");
          this.block = new Uint8Array(length);
        }
      } else {
        if (this.header.length > 4096) throw new Error("SCPI line exceeds the supported size");
        if (byte === 10) {
          if (i !== chunk.length) throw new Error("Unexpected bytes after the SCPI line");
          this.complete = true;
          return decoder.decode(Uint8Array.from(this.header)).trim();
        }
      }
    }
  }
}

export function parseOpenOscWaveform(payload: Uint8Array, model: string, preview: boolean, firmware?: string): CaptureItem {
  let offset = 0;
  const line = () => {
    const end = payload.indexOf(10, offset);
    if (end < 0 || end - offset > 512) throw new Error("Invalid OpenOSC waveform header");
    const fields = decoder.decode(payload.subarray(offset, end)).split(",");
    offset = end + 1;
    return fields;
  };
  const header = line();
  const count = Number(header[1]);
  if (header.length !== 2 || !/^\d+$/.test(header[0]!) || (count !== 1 && count !== 2)) {
    throw new Error("OpenOSC record has no calibrated channels or an invalid header");
  }
  const channels = new Map<number, { points: number; stepS: number; startS: number; voltsPerCode: number; zeroCode: number }>();
  for (let i = 0; i < count; i++) {
    const [label, ...fields] = line();
    const channel = label === "CHAN1" ? 1 : label === "CHAN2" ? 2 : 0;
    const [format, type, points, , stepS, origin, reference, voltsPerCode, yOrigin, yReference] = fields.map(Number) as number[];
    if (!channel || channels.has(channel) || fields.length !== 10 ||
        fields.some((field) => !field.trim() || !Number.isFinite(Number(field))) ||
        format !== 0 || type !== Number(preview) || !Number.isInteger(points) ||
        points! > MAX_POINTS || stepS! <= 0 || voltsPerCode! <= 0) {
      throw new Error("Invalid OpenOSC waveform preamble");
    }
    if (points! < 2) throw new Error("OpenOSC waveforms require at least two points");
    channels.set(channel, {
      points: points!, stepS: stepS!, startS: origin! - reference! * stepS!,
      voltsPerCode: voltsPerCode!, zeroCode: yOrigin! + yReference!,
    });
  }
  const timing = (channels.get(1) ?? channels.get(2))!;
  if (!Number.isFinite(timing.startS) || !Number.isFinite(timing.stepS * timing.points) ||
      !Number.isFinite(1 / timing.stepS) ||
      [...channels.values()].some((ch) => ch.points !== timing.points || ch.stepS !== timing.stepS ||
        ch.startS !== timing.startS || !Number.isFinite(ch.zeroCode * ch.voltsPerCode) ||
        !Number.isFinite((255 - ch.zeroCode) * ch.voltsPerCode)) ||
      payload.length - offset !== count * timing.points * (preview ? 2 : 1)) {
    throw new Error("OpenOSC waveform payload does not match its preambles");
  }

  const decoded = new Map<number, WaveformChannel>();
  for (const [channel, { points, voltsPerCode, zeroCode }] of channels) {
    const calibration = { voltsPerCode, zeroCode };
    if (preview) {
      const min = new Uint8Array(points);
      const max = new Uint8Array(points);
      for (let i = 0; i < points; i++) {
        min[i] = payload[offset++]!;
        max[i] = payload[offset++]!;
        if (min[i]! > max[i]!) throw new Error("Invalid OpenOSC envelope bounds");
      }
      decoded.set(channel, { kind: "envelope", min, max, calibration });
    } else {
      decoded.set(channel, { kind: "raw", samples: payload.slice(offset, offset + points), calibration });
      offset += points;
    }
  }
  return {
    id: makeId(),
    kind: preview ? "live-envelope" : "fpga-dump",
    title: `${model} ${preview ? "live preview" : "capture"}`,
    createdAt: new Date().toISOString(),
    deviceModel: model,
    deviceFirmware: firmware,
    timing: { startS: timing.startS, stepS: timing.stepS },
    rawBytes: new Uint8Array(),
    ch1: decoded.get(1) ?? null,
    ch2: decoded.get(2) ?? null,
    visibleRange: null,
    scopeState: null,
    lcd: null,
  };
}

class ScpiConnection {
  private chain = Promise.resolve();
  private closed = false;
  private pending: { receive: (bytes: Uint8Array) => void; fail: (error: Error) => void } | null = null;
  private readonly unsubscribeData: () => void;
  private readonly unsubscribeDisconnect: () => void;

  constructor(private readonly transport: ByteStreamTransport) {
    this.unsubscribeData = transport.onData((bytes) => this.pending?.receive(bytes));
    this.unsubscribeDisconnect = transport.onDisconnect((reason) => {
      void this.close(new Error(reason ?? "OpenOSC disconnected"));
    });
  }

  query(command: string, binary = false, timeoutMs = 3000, signal?: AbortSignal): Promise<Uint8Array | string> {
    const next = this.chain.then(() => {
      signal?.throwIfAborted();
      if (this.closed || !this.transport.isConnected) throw new Error("OpenOSC is disconnected");
      return new Promise<Uint8Array | string>((resolve, reject) => {
        const reader = new ScpiReplyReader(binary);
        const fail = (error: Error) => {
          clearTimeout(timer);
          this.pending = null;
          reject(error);
        };
        const timer = setTimeout(() => {
          void this.close(new Error(`OpenOSC timed out waiting for ${command}`));
        }, timeoutMs);
        this.pending = {
          fail,
          receive: (bytes) => {
            try {
              const reply = reader.push(bytes);
              if (reply === undefined) return;
              clearTimeout(timer);
              this.pending = null;
              resolve(reply);
            } catch (error) {
              void this.close(error instanceof Error ? error : new Error(String(error)));
            }
          },
        };
        void this.transport.write(encoder.encode(command + "\n")).catch((error: unknown) => {
          void this.close(error instanceof Error ? error : new Error(String(error)));
        });
      });
    });
    this.chain = next.then(() => undefined, () => undefined);
    return next;
  }

  async close(error = new Error("OpenOSC session closed")): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.pending?.fail(error);
    this.unsubscribeData();
    this.unsubscribeDisconnect();
    await this.transport.close();
  }
}

export async function connectOpenOsc(transport: ByteStreamTransport): Promise<ScopeSession> {
  const scpi = new ScpiConnection(transport);
  try {
    const reply = await scpi.query("*IDN?");
    const [manufacturer, profile, , firmware] = String(reply).split(",").map((field) => field.trim());
    if (manufacturer !== "OpenOSC" || !firmware || (profile !== "DS1052" && profile !== "XDM1041")) {
      throw new Error("The selected port did not identify itself as OpenOSC");
    }
    const info = new Map(String(await scpi.query("SYST:CAP?")).split(",").map((field) => {
      const [key, value] = field.split("=", 2);
      return [key?.trim(), value?.trim()];
    }));
    if (profile === "XDM1041") throw new Error("OpenOSC is in multimeter mode. Switch the instrument to Scope and reconnect.");
    const model = info.get("MODEL");
    const data = (info.get("DATA") ?? "").split(";").map((kind) => kind.trim());
    if ((model !== "ZT703S" && model !== "ZT706S") || !data.includes("WAVE")) {
      throw new Error("This OpenOSC model or firmware does not advertise supported waveform capture");
    }
    const capture = async (kind: "waveform" | "preview", signal?: AbortSignal): Promise<ScopeCaptureResult | null> => {
      const preview = kind === "preview";
      const command = !preview ? "WAV:FRAM?" : data.includes("VIEW") ? "WAV:VIEW? 320" : "WAV:ENV? 320";
      if (preview && !data.includes("VIEW") && !data.includes("ENV")) throw new Error("Live preview is unavailable");
      // Firmware can wait up to 251 seconds for a fresh acquisition.
      const started = performance.now();
      // An aborted queued read never writes. A dispatched read drains its reply
      // before releasing the SCPI connection for the next command.
      const result = await scpi.query(command, true, 265_000, signal);
      signal?.throwIfAborted();
      if (result === "" || result === "NAN") return null;
      if (typeof result === "string") throw new Error(`OpenOSC waveform query returned ${result}`);
      return {
        item: parseOpenOscWaveform(result, model, preview, info.get("FW") ?? firmware),
        elapsedMs: performance.now() - started,
      };
    };
    return {
      identity: { family: "openosc", model, firmware: info.get("FW") ?? firmware },
      capabilities: { waveform: true, preview: data.includes("VIEW") || data.includes("ENV") },
      capture,
      close: () => scpi.close(),
    };
  } catch (error) {
    await scpi.close();
    throw error;
  }
}
