import { describe, expect, it, vi } from "vitest";
import {
  detectHostPlatform,
  getDefaultTransportMode,
  normalizeDeviceFamily,
  normalizeTransportMode,
  resolveEffectiveTransportMode,
} from "./platform.ts";
import {
  DEFAULT_SERIAL_BUFFER_SIZE,
  WebSerialTransport,
  type SerialOptions,
  type SerialOutputSignals,
  type SerialPortLike,
} from "./web-serial.ts";

class MockSerialPort implements SerialPortLike {
  readonly openCalls: SerialOptions[] = [];
  readonly signalCalls: SerialOutputSignals[] = [];
  readonly writtenChunks: Uint8Array[] = [];
  closeCalls = 0;
  failSetSignals = false;
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;

  private rxController: ReadableStreamDefaultController<Uint8Array> | null = null;
  private readonly disconnectHandlers = new Set<EventListenerOrEventListenerObject>();

  constructor(private readonly info = { usbVendorId: 0x1a86, usbProductId: 0x7523 }) {}

  getInfo() {
    return this.info;
  }

  async open(options: SerialOptions): Promise<void> {
    this.openCalls.push({ ...options });
    this.readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.rxController = controller;
      },
      cancel: () => {
        this.rxController = null;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        this.writtenChunks.push(new Uint8Array(chunk));
      },
    });
  }

  async setSignals(signals: SerialOutputSignals = {}): Promise<void> {
    this.signalCalls.push({ ...signals });
    if (this.failSetSignals) {
      throw new Error("Modem handshake disabled by driver");
    }
  }

  async close(): Promise<void> {
    this.closeCalls++;
    this.readable = null;
    this.writable = null;
    this.rxController = null;
  }

  pushRx(bytes: Uint8Array): void {
    this.rxController?.enqueue(bytes);
  }

  emitDisconnect(): void {
    const ev = new Event("disconnect");
    for (const h of this.disconnectHandlers) {
      if (typeof h === "function") h(ev);
      else h.handleEvent(ev);
    }
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === "disconnect") this.disconnectHandlers.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === "disconnect") this.disconnectHandlers.delete(listener);
  }
}

describe("detectHostPlatform", () => {
  it("detects Windows, macOS, Linux, ChromeOS, and Android accurately", () => {
    expect(
      detectHostPlatform(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/135.0",
        "Win32",
      ),
    ).toBe("windows");

    expect(
      detectHostPlatform(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/135.0",
        "MacIntel",
      ),
    ).toBe("macos");

    expect(
      detectHostPlatform(
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/135.0",
        "Linux x86_64",
      ),
    ).toBe("linux");

    expect(
      detectHostPlatform(
        "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/135.0",
        "Linux x86_64",
      ),
    ).toBe("linux");

    // Android UA includes "Linux; Android", must classify as android not linux
    expect(
      detectHostPlatform(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/135.0 Mobile",
        "Linux armv81",
      ),
    ).toBe("android");

    expect(detectHostPlatform("CustomAgent/1.0", "")).toBe("unknown");
  });
});

describe("getDefaultTransportMode", () => {
  it("defaults to WebUSB on Android and Web Serial on desktop when both APIs exist", () => {
    expect(
      getDefaultTransportMode({
        platform: "android",
        webUsbAvailable: true,
        webSerialAvailable: false,
      }),
    ).toBe("webusb");

    expect(
      getDefaultTransportMode({
        platform: "android",
        webUsbAvailable: true,
        webSerialAvailable: true,
      }),
    ).toBe("webusb");

    expect(
      getDefaultTransportMode({
        platform: "windows",
        webUsbAvailable: true,
        webSerialAvailable: true,
      }),
    ).toBe("webserial");

    expect(
      getDefaultTransportMode({
        platform: "macos",
        webUsbAvailable: true,
        webSerialAvailable: true,
      }),
    ).toBe("webserial");

    expect(
      getDefaultTransportMode({
        platform: "linux",
        webUsbAvailable: true,
        webSerialAvailable: true,
      }),
    ).toBe("webserial");
  });

  it("falls back to whichever browser API is available", () => {
    expect(
      getDefaultTransportMode({
        platform: "windows",
        webUsbAvailable: true,
        webSerialAvailable: false,
      }),
    ).toBe("webusb");

    expect(
      getDefaultTransportMode({
        platform: "android",
        webUsbAvailable: false,
        webSerialAvailable: true,
      }),
    ).toBe("webserial");
  });

  it("normalizes persisted transport modes safely", () => {
    expect(normalizeTransportMode("webusb")).toBe("webusb");
    expect(normalizeTransportMode("webserial")).toBe("webserial");
    expect(normalizeTransportMode("invalid")).toBeNull();
    expect(normalizeTransportMode(undefined)).toBeNull();
  });

  it("normalizes persisted device families safely", () => {
    expect(normalizeDeviceFamily("auto")).toBe("auto");
    expect(normalizeDeviceFamily("zeeweii")).toBe("zeeweii");
    expect(normalizeDeviceFamily("openosc")).toBe("openosc");
    expect(normalizeDeviceFamily("invalid")).toBe("auto");
    expect(normalizeDeviceFamily(undefined)).toBe("auto");
  });

  it("resolves effective transport mode per device family", () => {
    expect(
      resolveEffectiveTransportMode({
        family: "openosc",
        preferredTransport: "webusb",
        defaultTransport: "webusb",
        webSerialAvailable: false,
        webUsbAvailable: true,
      }),
    ).toBe("webserial");

    expect(
      resolveEffectiveTransportMode({
        family: "auto",
        preferredTransport: "webusb",
        defaultTransport: "webserial",
        webSerialAvailable: true,
        webUsbAvailable: true,
      }),
    ).toBe("webusb");

    expect(
      resolveEffectiveTransportMode({
        family: "zeeweii",
        preferredTransport: "webserial",
        defaultTransport: "webusb",
        webSerialAvailable: false,
        webUsbAvailable: true,
      }),
    ).toBe("webusb");

    expect(
      resolveEffectiveTransportMode({
        family: "auto",
        preferredTransport: null,
        defaultTransport: "webserial",
        webSerialAvailable: true,
        webUsbAvailable: true,
      }),
    ).toBe("webserial");
  });
});

describe("WebSerialTransport", () => {
  it("asserts CDC DTR once and streams bytes through the common transport", async () => {
    const port = new MockSerialPort();
    port.getInfo = () => ({ usbVendorId: 0x0483, usbProductId: 0x572a });
    const transport = await WebSerialTransport.openCdc(port);
    expect(port.signalCalls).toEqual([{ dataTerminalReady: true, requestToSend: false }]);
    const listener = vi.fn();
    transport.onData(listener);
    port.pushRx(Uint8Array.of(10, 0, 255));
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(Uint8Array.of(10, 0, 255)));
    await transport.close();
    expect(port.closeCalls).toBe(1);
  });

  it("logs a CDC signal failure and leaves the serial port usable", async () => {
    const port = new MockSerialPort();
    port.failSetSignals = true;
    const onWarning = vi.fn();
    const onError = vi.fn();
    const transport = await WebSerialTransport.openCdc(port, { onWarning, onError });
    expect(onWarning).toHaveBeenCalledWith(expect.stringContaining("Could not set CDC modem signals"));
    expect(onError).not.toHaveBeenCalled();
    await transport.write(Uint8Array.of(42));
    expect(port.writtenChunks).toEqual([Uint8Array.of(42)]);
    expect(port.closeCalls).toBe(0);
    await transport.close();
  });

  it("opens with 64 KiB buffer, clears DTR/RTS best-effort, and streams RX/TX", async () => {
    const port = new MockSerialPort();
    port.failSetSignals = true; // Should not fail open when driver rejects setSignals

    const { transport } = await WebSerialTransport.open(port, {
      initialBaud: 115200,
    });

    expect(transport.transportKind).toBe("webserial");
    expect(transport.baudRate).toBe(115200);
    expect(transport.deviceLabel).toBe("1a86:7523 (CH340 Serial)");
    expect(transport.isConnected).toBe(true);
    expect(port.openCalls).toEqual([
      {
        baudRate: 115200,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "none",
        bufferSize: DEFAULT_SERIAL_BUFFER_SIZE,
      },
    ]);
    expect(port.signalCalls).toEqual([
      { dataTerminalReady: false, requestToSend: false },
    ]);

    const received: number[] = [];
    transport.onData((chunk) => received.push(...chunk));

    port.pushRx(new Uint8Array([0xa5, 0x5a, 0x01]));
    await new Promise((r) => setTimeout(r, 10));
    expect(received).toEqual([0xa5, 0x5a, 0x01]);

    await transport.write(new Uint8Array([0x10, 0x20]));
    expect(port.writtenChunks).toEqual([new Uint8Array([0x10, 0x20])]);

    await transport.close();
    expect(transport.isConnected).toBe(false);
    expect(port.closeCalls).toBe(1);
  });

  it("skips reopen when setBaud matches current rate and reopens cleanly on baud change", async () => {
    const port = new MockSerialPort();
    const { transport } = await WebSerialTransport.open(port, { initialBaud: 115200 });

    const received: number[] = [];
    transport.onData((chunk) => received.push(...chunk));

    // Same baud: no close/reopen
    await transport.setBaud(115200);
    expect(port.openCalls).toHaveLength(1);
    expect(port.closeCalls).toBe(0);

    // Different baud: cancel reader, close, reopen, clear DTR/RTS, resume RX
    const divisor = await transport.setBaud(1500000);
    expect(divisor.val).toBe(0xfc83);
    expect(transport.baudRate).toBe(1500000);
    expect(port.closeCalls).toBe(1);
    expect(port.openCalls).toHaveLength(2);
    expect(port.openCalls[1]?.baudRate).toBe(1500000);
    expect(port.signalCalls).toHaveLength(2);

    port.pushRx(new Uint8Array([0xde, 0xad]));
    await new Promise((r) => setTimeout(r, 10));
    expect(received).toEqual([0xde, 0xad]);

    await transport.close();
  });

  it("notifies disconnect listeners on physical disconnect event", async () => {
    const port = new MockSerialPort();
    const { transport } = await WebSerialTransport.open(port);
    const onDisc = vi.fn();
    transport.onDisconnect(onDisc);

    port.emitDisconnect();
    await new Promise((r) => setTimeout(r, 10));

    expect(onDisc).toHaveBeenCalledTimes(1);
    expect(transport.isConnected).toBe(false);
  });
});
