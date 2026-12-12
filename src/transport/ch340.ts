/**
 * Direct WebUSB CH340 serial transport.
 *
 * Key hardware-verified properties on Zeeweii DSO3D12 (Windows WinUSB):
 *  - Sets modem control 0xA4 = 0x00FF (active-low DTR/RTS inactive) so opening
 *    never trips the scope's power/reset circuit.
 *  - Switches baud rate in-place via register 0x1312 with no close/reopen.
 *  - Pipelines 128 concurrent 32-byte (epIn.packetSize) Bulk IN URBs in strict
 *    FIFO order to avoid both 1-2 Mbps FIFO overruns and WinUSB missing-ZLP stalls.
 */

import { toHex } from "../protocol/bytes.ts";
import { calcCh340Divisor, type Ch340Divisor } from "./ch340-math.ts";
import type { ByteStreamTransport } from "./byte-transport.ts";

export const CH340_REQ_READ_VERSION = 0x5f;
export const CH340_REQ_WRITE_REG = 0x9a;
export const CH340_REQ_SERIAL_INIT = 0xa1;
export const CH340_REQ_MODEM_CTRL = 0xa4;
export const CH340_REG_DIVISOR_PRESCALER = 0x1312;
export const CH340_REG_LCR = 0x2518;
export const CH340_REG_FLOW_CTRL = 0x2727;
export const CH340_LCR_8N1 = 0x00c3; // ENABLE_RX (0x80) | ENABLE_TX (0x40) | CS8 (0x03)
export const CH340_MODEM_DTR_RTS_OFF = 0x00ff;

export const CH340_USB_FILTERS: USBDeviceFilter[] = [
  { vendorId: 0x1a86, productId: 0x7523 },
  { vendorId: 0x1a86, productId: 0x7522 },
  { vendorId: 0x1a86, productId: 0x5523 },
  { vendorId: 0x1a86 },
];

export interface ByteTransport extends ByteStreamTransport {
  readonly baudRate: number;
  readonly chipVersion: string;
  setBaud(baudRate: number): Promise<Ch340Divisor>;
  setModemLines?(dtr: boolean, rts: boolean): Promise<void>;
  write(bytes: Uint8Array, onUsbResult?: (result: UsbWriteResult) => void): Promise<void>;
  onUsbReadResult?(listener: (status: USBTransferStatus | "rejected", bytes: number) => void): () => void;
}

export interface UsbWriteResult {
  status: USBTransferStatus;
  bytesWritten: number;
}

export interface Ch340ConnectOptions {
  initialBaud?: number;
  sendModemOff?: boolean;
  pipelineDepth?: number;
  onError?: (err: Error) => void;
}

export function isWebUsbSupported(): boolean {
  return typeof navigator !== "undefined" && "usb" in navigator && navigator.usb !== undefined;
}

async function controlOut(
  dev: USBDevice,
  request: number,
  value: number,
  index: number,
): Promise<void> {
  const res = await dev.controlTransferOut({
    requestType: "vendor",
    recipient: "device",
    request,
    value,
    index,
  });
  if (res.status !== "ok") {
    throw new Error(`CH340 controlTransferOut(0x${request.toString(16)}) failed: ${res.status}`);
  }
}

async function controlIn(
  dev: USBDevice,
  request: number,
  value: number,
  index: number,
  length: number,
): Promise<Uint8Array> {
  const res = await dev.controlTransferIn(
    {
      requestType: "vendor",
      recipient: "device",
      request,
      value,
      index,
    },
    length,
  );
  if (res.status !== "ok" || !res.data) {
    throw new Error(`CH340 controlTransferIn(0x${request.toString(16)}) failed: ${res.status}`);
  }
  return new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength);
}

export class Ch340WebUsbTransport implements ByteTransport {
  readonly transportKind = "webusb" as const;
  private dev: USBDevice | null;
  private readonly ifaceNum: number;
  private readonly epIn: USBEndpoint;
  private readonly epOut: USBEndpoint;
  private currentBaud: number;
  private readonly chipVer: string;
  private readonly label: string;
  private stopReader = false;
  private readLoopPromise: Promise<void> | null = null;
  private readonly dataListeners = new Set<(chunk: Uint8Array) => void>();
  private readonly usbReadListeners = new Set<(status: USBTransferStatus | "rejected", bytes: number) => void>();
  private readonly disconnectListeners = new Set<(reason?: string) => void>();
  private readonly onError?: (err: Error) => void;
  private readonly usbDisconnectHandler: (ev: USBConnectionEvent) => void;

  private constructor(
    dev: USBDevice,
    ifaceNum: number,
    epIn: USBEndpoint,
    epOut: USBEndpoint,
    initialBaud: number,
    chipVer: string,
    pipelineDepth: number,
    onError?: (err: Error) => void,
  ) {
    this.dev = dev;
    this.ifaceNum = ifaceNum;
    this.epIn = epIn;
    this.epOut = epOut;
    this.currentBaud = initialBaud;
    this.chipVer = chipVer;
    const vid = dev.vendorId.toString(16).padStart(4, "0");
    const pid = dev.productId.toString(16).padStart(4, "0");
    this.label = `${vid}:${pid}${dev.productName ? ` (${dev.productName})` : ""}`;
    this.onError = onError;

    this.usbDisconnectHandler = (ev: USBConnectionEvent) => {
      if (this.dev && ev.device === this.dev) {
        void this.handleDisconnect("USB device physically disconnected");
      }
    };
    if (isWebUsbSupported()) {
      navigator.usb.addEventListener("disconnect", this.usbDisconnectHandler);
    }

    this.startReadLoop(pipelineDepth);
  }

  static async requestDevice(filterCh340 = true): Promise<USBDevice> {
    if (!isWebUsbSupported()) {
      throw new Error("WebUSB is not available in this browser (use Chrome or Edge).");
    }
    return navigator.usb.requestDevice({
      filters: filterCh340 ? CH340_USB_FILTERS : [],
    });
  }

  static async getKnownDevices(): Promise<USBDevice[]> {
    if (!isWebUsbSupported()) {
      return [];
    }
    return navigator.usb.getDevices();
  }

  static async open(
    dev: USBDevice,
    options: Ch340ConnectOptions = {},
  ): Promise<{ transport: Ch340WebUsbTransport; divisor: Ch340Divisor }> {
    const initialBaud = options.initialBaud ?? 115200;
    const sendModemOff = options.sendModemOff ?? true;
    const pipelineDepth = options.pipelineDepth ?? 128;

    await dev.open();
    if (dev.configuration === null) {
      await dev.selectConfiguration(1);
    }

    let foundIface: USBInterface | null = null;
    let foundIn: USBEndpoint | null = null;
    let foundOut: USBEndpoint | null = null;

    for (const iface of dev.configuration?.interfaces ?? []) {
      for (const alt of iface.alternates) {
        const bin = alt.endpoints.find((e) => e.type === "bulk" && e.direction === "in");
        const bout = alt.endpoints.find((e) => e.type === "bulk" && e.direction === "out");
        if (bin && bout) {
          foundIface = iface;
          foundIn = bin;
          foundOut = bout;
          break;
        }
      }
      if (foundIface) break;
    }

    if (!foundIface || !foundIn || !foundOut) {
      await dev.close().catch(() => undefined);
      throw new Error("No bulk IN/OUT endpoints found on this USB device.");
    }

    await dev.claimInterface(foundIface.interfaceNumber);

    try {
      const ver = await controlIn(dev, CH340_REQ_READ_VERSION, 0, 0, 2);
      await controlOut(dev, CH340_REQ_SERIAL_INIT, 0, 0);
      const divisor = calcCh340Divisor(initialBaud);
      await controlOut(dev, CH340_REQ_WRITE_REG, CH340_REG_DIVISOR_PRESCALER, divisor.val);
      await controlOut(dev, CH340_REQ_WRITE_REG, CH340_REG_LCR, CH340_LCR_8N1);
      await controlOut(dev, CH340_REQ_WRITE_REG, CH340_REG_FLOW_CTRL, 0x0000);
      if (sendModemOff) {
        await controlOut(dev, CH340_REQ_MODEM_CTRL, CH340_MODEM_DTR_RTS_OFF, 0x0000);
      }

      const transport = new Ch340WebUsbTransport(
        dev,
        foundIface.interfaceNumber,
        foundIn,
        foundOut,
        initialBaud,
        toHex(ver),
        pipelineDepth,
        options.onError,
      );
      return { transport, divisor };
    } catch (err) {
      await dev.releaseInterface(foundIface.interfaceNumber).catch(() => undefined);
      await dev.close().catch(() => undefined);
      throw err;
    }
  }

  get baudRate(): number {
    return this.currentBaud;
  }

  get deviceLabel(): string {
    return this.label;
  }

  get chipVersion(): string {
    return this.chipVer;
  }

  get isConnected(): boolean {
    return this.dev !== null && this.dev.opened;
  }

  get epInPacketSize(): number {
    return this.epIn.packetSize || 32;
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

  onUsbReadResult(listener: (status: USBTransferStatus | "rejected", bytes: number) => void): () => void {
    this.usbReadListeners.add(listener);
    return () => this.usbReadListeners.delete(listener);
  }

  async write(bytes: Uint8Array, onUsbResult?: (result: UsbWriteResult) => void): Promise<void> {
    const dev = this.dev;
    if (!dev || !dev.opened) {
      throw new Error("USB device is not connected");
    }
    const copy = new Uint8Array(bytes);
    const res = await dev.transferOut(this.epOut.endpointNumber, copy);
    onUsbResult?.(res);
    if (res.status !== "ok") {
      throw new Error(`USB transferOut failed: ${res.status}`);
    }
  }

  async setBaud(baudRate: number): Promise<Ch340Divisor> {
    const dev = this.dev;
    if (!dev || !dev.opened) {
      throw new Error("USB device is not connected");
    }
    const divisor = calcCh340Divisor(baudRate);
    await controlOut(dev, CH340_REQ_WRITE_REG, CH340_REG_DIVISOR_PRESCALER, divisor.val);
    await controlOut(dev, CH340_REQ_WRITE_REG, CH340_REG_LCR, CH340_LCR_8N1);
    this.currentBaud = baudRate;
    return divisor;
  }

  /**
   * Set CH340 DTR/RTS modem control lines (active-low on wire: bit 5 = DTR, bit 6 = RTS).
   * Passing (false, false) writes 0x00FF (both lines inactive).
   */
  async setModemLines(dtr: boolean, rts: boolean): Promise<void> {
    const dev = this.dev;
    if (!dev || !dev.opened) {
      throw new Error("USB device is not connected");
    }
    let val = 0x00ff;
    if (dtr) val &= ~0x20;
    if (rts) val &= ~0x40;
    await controlOut(dev, CH340_REQ_MODEM_CTRL, val, 0x0000);
  }

  async close(): Promise<void> {
    await this.handleDisconnect();
  }

  private async handleDisconnect(reason?: string): Promise<void> {
    const dev = this.dev;
    if (!dev && this.stopReader) return;

    this.stopReader = true;
    this.dev = null;

    if (isWebUsbSupported()) {
      navigator.usb.removeEventListener("disconnect", this.usbDisconnectHandler);
    }

    if (dev) {
      try {
        await dev.releaseInterface(this.ifaceNum);
      } catch {
        // Ignore release errors during disconnect
      }
      try {
        await dev.close();
      } catch {
        // Ignore close errors during disconnect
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

    for (const listener of this.disconnectListeners) {
      listener(reason);
    }
  }

  private startReadLoop(pipelineDepth: number): void {
    this.stopReader = false;
    const readLen = this.epIn.packetSize || 32;
    const queue: Promise<USBInTransferResult>[] = [];

    const enqueue = (): void => {
      const dev = this.dev;
      if (this.stopReader || !dev || !dev.opened) return;
      queue.push(dev.transferIn(this.epIn.endpointNumber, readLen));
    };

    for (let i = 0; i < pipelineDepth; i++) {
      enqueue();
    }

    this.readLoopPromise = (async () => {
      while (!this.stopReader && queue.length > 0) {
        const next = queue.shift();
        if (!next) break;
        let res: USBInTransferResult;
        try {
          res = await next;
        } catch (err) {
          if (!this.stopReader) {
            for (const listener of this.usbReadListeners) listener("rejected", 0);
            const error = err instanceof Error ? err : new Error(String(err));
            this.onError?.(error);
          }
          break;
        }
        if (this.stopReader) break;
        enqueue();
        for (const listener of this.usbReadListeners) listener(res.status, res.data?.byteLength ?? 0);
        if (res.status === "stall") {
          const dev = this.dev;
          if (dev && dev.opened) {
            await dev.clearHalt("in", this.epIn.endpointNumber).catch(() => undefined);
          }
          continue;
        }
        if (res.status !== "ok" || !res.data || res.data.byteLength === 0) {
          continue;
        }
        const chunk = new Uint8Array(
          res.data.buffer,
          res.data.byteOffset,
          res.data.byteLength,
        );
        for (const listener of this.dataListeners) {
          listener(chunk);
        }
      }
      await Promise.allSettled(queue);
    })();
  }
}
