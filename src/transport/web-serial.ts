/**
 * Web Serial transport implementing ByteTransport for CH340 oscilloscopes.
 *
 * Works with standard OS VCP serial drivers (WCH CH341SER on Windows with
 * "Disable ModemHandShake" enabled, built-in/VCP drivers on macOS and Linux).
 *
 * Key properties:
 *  - Opens with a 64 KiB read buffer (`bufferSize: 65536`) to absorb 1.5–2 Mbps
 *    bursts during 60k FPGA captures and 430 KB persistent flash backups.
 *  - Immediately clears DTR/RTS via `setSignals()` on open (best-effort;
 *    ignored if the OS driver suppresses modem handshake signals).
 *  - Skips port close/reopen when `setBaud()` targets the already-active rate,
 *    and cleanly serializes close/reopen + reader restart on rate changes.
 */

import { calcCh340Divisor, type Ch340Divisor } from "./ch340-math.ts";
import type { ByteTransport } from "./ch340.ts";
import type { ByteStreamTransport } from "./byte-transport.ts";

export interface SerialPortFilter {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface SerialPortRequestOptions {
  filters?: SerialPortFilter[];
}

export interface SerialOptions {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: "none" | "even" | "odd";
  bufferSize?: number;
  flowControl?: "none" | "hardware";
}

export interface SerialOutputSignals {
  dataTerminalReady?: boolean;
  requestToSend?: boolean;
  break?: boolean;
}

export interface SerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface SerialPortLike {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  getInfo(): SerialPortInfo;
  open(options: SerialOptions): Promise<void>;
  setSignals?(signals?: SerialOutputSignals): Promise<void>;
  close(): Promise<void>;
  addEventListener?(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener?(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface NavigatorSerialLike {
  getPorts(): Promise<SerialPortLike[]>;
  requestPort(options?: SerialPortRequestOptions): Promise<SerialPortLike>;
  addEventListener?(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener?(type: string, listener: EventListenerOrEventListenerObject): void;
}

export const CH340_SERIAL_FILTERS: SerialPortFilter[] = [
  { usbVendorId: 0x1a86, usbProductId: 0x7523 },
  { usbVendorId: 0x1a86, usbProductId: 0x7522 },
  { usbVendorId: 0x1a86, usbProductId: 0x5523 },
  { usbVendorId: 0x1a86 },
];

export const DEFAULT_SERIAL_BUFFER_SIZE = 65536;

export interface WebSerialConnectOptions {
  initialBaud?: number;
  sendModemOff?: boolean;
  bufferSize?: number;
  onError?: (err: Error) => void;
}

function getNavigatorSerial(): NavigatorSerialLike | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { serial?: NavigatorSerialLike };
  return nav.serial ?? null;
}

export function isWebSerialSupported(): boolean {
  const serial = getNavigatorSerial();
  return serial !== null && typeof serial.requestPort === "function";
}

function formatSerialPortLabel(info: SerialPortInfo): string {
  if (info.usbVendorId !== undefined && info.usbProductId !== undefined) {
    const vid = info.usbVendorId.toString(16).padStart(4, "0");
    const pid = info.usbProductId.toString(16).padStart(4, "0");
    const known =
      info.usbVendorId === 0x1a86 &&
      (info.usbProductId === 0x7523 ||
        info.usbProductId === 0x7522 ||
        info.usbProductId === 0x5523)
        ? " (CH340 Serial)"
        : " (Serial)";
    return `${vid}:${pid}${known}`;
  }
  return "Serial Port";
}

async function openPortOnce(
  port: SerialPortLike,
  baudRate: number,
  bufferSize: number,
  sendModemOff: boolean,
): Promise<void> {
  await port.open({
    baudRate,
    dataBits: 8,
    stopBits: 1,
    parity: "none",
    flowControl: "none",
    bufferSize,
  });
  if (sendModemOff && port.setSignals) {
    await port
      .setSignals({
        dataTerminalReady: false,
        requestToSend: false,
      })
      .catch(() => undefined);
  }
}

export class WebSerialTransport implements ByteTransport {
  readonly transportKind = "webserial" as const;

  private port: SerialPortLike | null;
  private currentBaud: number;
  private readonly label: string;
  private readonly bufferSize: number;
  private readonly sendModemOff: boolean;
  private readonly onError?: (err: Error) => void;

  private connected = true;
  private stopReader = false;
  private reconfiguring = false;
  private activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private readLoopPromise: Promise<void> | null = null;
  private opChain: Promise<void> = Promise.resolve();

  private readonly dataListeners = new Set<(chunk: Uint8Array) => void>();
  private readonly disconnectListeners = new Set<(reason?: string) => void>();
  private readonly portDisconnectHandler: () => void;

  private constructor(
    port: SerialPortLike,
    initialBaud: number,
    bufferSize: number,
    sendModemOff: boolean,
    onError?: (err: Error) => void,
    private readonly closeOnReadEnd = false,
  ) {
    this.port = port;
    this.currentBaud = initialBaud;
    this.bufferSize = bufferSize;
    this.sendModemOff = sendModemOff;
    this.label = formatSerialPortLabel(port.getInfo());
    this.onError = onError;

    this.portDisconnectHandler = () => {
      if (this.port && !this.reconfiguring) {
        void this.handleDisconnect("Serial port physically disconnected");
      }
    };
    port.addEventListener?.("disconnect", this.portDisconnectHandler);

    this.startReadLoop();
  }

  static async requestPort(filters: boolean | SerialPortFilter[] = true): Promise<SerialPortLike> {
    const serial = getNavigatorSerial();
    if (!serial) {
      throw new Error("Web Serial is not available in this browser (use desktop Chrome or Edge).");
    }
    return serial.requestPort(
      filters === false ? {} : { filters: filters === true ? CH340_SERIAL_FILTERS : filters },
    );
  }

  static async getKnownPorts(): Promise<SerialPortLike[]> {
    const serial = getNavigatorSerial();
    if (!serial) return [];
    return serial.getPorts();
  }

  static async openCdc(
    port: SerialPortLike,
    options: { onError?: (err: Error) => void; onWarning?: (message: string) => void } = {},
  ): Promise<ByteStreamTransport> {
    // The CDC line rate is a host setting. OpenOSC sends data at native USB speed.
    const baudRate = 115200;
    await openPortOnce(port, baudRate, DEFAULT_SERIAL_BUFFER_SIZE, false);
    try {
      await port.setSignals?.({ dataTerminalReady: true, requestToSend: false });
    } catch (error) {
      options.onWarning?.(`Could not set CDC modem signals: ${error instanceof Error ? error.message : String(error)}`);
    }
    return new WebSerialTransport(port, baudRate, DEFAULT_SERIAL_BUFFER_SIZE, false, options.onError, true);
  }

  static async open(
    port: SerialPortLike,
    options: WebSerialConnectOptions = {},
  ): Promise<{ transport: WebSerialTransport; divisor: Ch340Divisor }> {
    const initialBaud = options.initialBaud ?? 115200;
    const sendModemOff = options.sendModemOff ?? true;
    const bufferSize = options.bufferSize ?? DEFAULT_SERIAL_BUFFER_SIZE;

    await openPortOnce(port, initialBaud, bufferSize, sendModemOff);
    const divisor = calcCh340Divisor(initialBaud);
    const transport = new WebSerialTransport(
      port,
      initialBaud,
      bufferSize,
      sendModemOff,
      options.onError,
    );
    return { transport, divisor };
  }

  get baudRate(): number {
    return this.currentBaud;
  }

  get deviceLabel(): string {
    return this.label;
  }

  get chipVersion(): string {
    return "VCP";
  }

  get isConnected(): boolean {
    return this.connected && this.port !== null;
  }

  onData(listener: (chunk: Uint8Array) => void): () => void {
    this.dataListeners.add(listener);
    return () => {
      this.dataListeners.delete(listener);
    };
  }

  onDisconnect(listener: (reason?: string) => void): () => void {
    this.disconnectListeners.add(listener);
    return () => {
      this.disconnectListeners.delete(listener);
    };
  }

  private enqueueOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opChain.then(fn, fn);
    this.opChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async write(bytes: Uint8Array): Promise<void> {
    return this.enqueueOp(async () => {
      const port = this.port;
      if (!port || !this.connected || !port.writable) {
        throw new Error("Serial port is not connected");
      }
      const writer = port.writable.getWriter();
      try {
        await writer.write(new Uint8Array(bytes));
      } finally {
        writer.releaseLock();
      }
    });
  }

  async setBaud(baudRate: number): Promise<Ch340Divisor> {
    return this.enqueueOp(async () => {
      const port = this.port;
      if (!port || !this.connected) {
        throw new Error("Serial port is not connected");
      }
      const divisor = calcCh340Divisor(baudRate);
      if (baudRate === this.currentBaud) {
        return divisor;
      }

      this.reconfiguring = true;
      try {
        await this.stopReadLoop();
        await port.close();
        await openPortOnce(port, baudRate, this.bufferSize, this.sendModemOff);
        this.currentBaud = baudRate;
        this.reconfiguring = false;
        this.startReadLoop();
        return divisor;
      } catch (err) {
        this.reconfiguring = false;
        void this.handleDisconnect(
          `Serial reopen at ${baudRate} baud failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        throw err;
      }
    });
  }

  async setModemLines(dtr: boolean, rts: boolean): Promise<void> {
    return this.enqueueOp(async () => {
      const port = this.port;
      if (!port || !this.connected) {
        throw new Error("Serial port is not connected");
      }
      if (!port.setSignals) return;
      await port.setSignals({
        dataTerminalReady: dtr,
        requestToSend: rts,
      });
    });
  }

  async close(): Promise<void> {
    await this.handleDisconnect();
  }

  private async stopReadLoop(): Promise<void> {
    this.stopReader = true;
    const reader = this.activeReader;
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors during shutdown/reconfigure
      }
    }
    if (this.readLoopPromise) {
      try {
        await this.readLoopPromise;
      } catch {
        // Ignore cancelled read promises
      }
      this.readLoopPromise = null;
    }
  }

  private async handleDisconnect(reason?: string): Promise<void> {
    const port = this.port;
    if (!port && !this.connected) return;

    this.connected = false;
    this.reconfiguring = false;
    this.port = null;

    port?.removeEventListener?.("disconnect", this.portDisconnectHandler);

    await this.stopReadLoop();

    if (port) {
      try {
        await port.close();
      } catch {
        // Ignore close errors during disconnect
      }
    }

    for (const listener of this.disconnectListeners) {
      listener(reason);
    }
  }

  private startReadLoop(): void {
    this.stopReader = false;

    this.readLoopPromise = (async () => {
      while (!this.stopReader) {
        const port = this.port;
        if (!port || !port.readable) break;

        let reader: ReadableStreamDefaultReader<Uint8Array>;
        try {
          reader = port.readable.getReader();
        } catch {
          break;
        }
        this.activeReader = reader;

        try {
          while (!this.stopReader) {
            const { value, done } = await reader.read();
            if (this.stopReader) break;
            if (done && this.closeOnReadEnd) return;
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            for (const listener of this.dataListeners) {
              listener(value);
            }
          }
        } catch (err) {
          if (this.stopReader || this.reconfiguring) {
            break;
          }
          const error = err instanceof Error ? err : new Error(String(err));
          const isFatalDisconnect =
            error.name === "NetworkError" ||
            /device has been lost|disconnected|closed/i.test(error.message);
          this.onError?.(error);
          if (isFatalDisconnect || this.closeOnReadEnd) {
            queueMicrotask(() => {
              void this.handleDisconnect("Serial port disconnected");
            });
            break;
          }
          // Non-fatal framing/parity/overrun errors recreate port.readable in Web Serial;
          // release lock in finally and retry acquiring the stream if still connected.
        } finally {
          if (this.activeReader === reader) {
            this.activeReader = null;
          }
          try {
            reader.releaseLock();
          } catch {
            // Ignore release errors
          }
        }
      }
    })().finally(() => {
      if (this.closeOnReadEnd && this.connected && !this.stopReader) {
        queueMicrotask(() => { void this.handleDisconnect("Serial input stream ended"); });
      }
    });
  }
}
