import { describe, expect, it } from "vitest";
import {
  DSO_APP_HEADER_ADDR,
  FLS_HEADER_LEN,
  FLS_MAGIC,
  FLS_TYPE_APP,
  validateFlsFirmware,
} from "../parsers/fls.ts";
import { crc16Xmodem, jamCrc32 } from "../protocol/crc.ts";
import { calcCh340Divisor, type Ch340Divisor } from "./ch340-math.ts";
import type { ByteTransport } from "./ch340.ts";
import {
  W806_ISP_BAUD_CMDS,
  W806_ISP_REBOOT_CMD,
  XMODEM_ACK,
  XMODEM_BLOCK_SIZE,
  XMODEM_EOT,
  XMODEM_ESC,
  XMODEM_NAK,
  XMODEM_STX,
  XMODEM_SYNC_CHAR,
  buildXmodem1kPacket,
  flashW806AppImage,
} from "./w806-flasher.ts";

function makeValidAppFls(bodyLen: number): Uint8Array {
  const body = new Uint8Array(bodyLen);
  for (let i = 0; i < bodyLen; i++) body[i] = i & 0xff;
  const out = new Uint8Array(FLS_HEADER_LEN + bodyLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, FLS_MAGIC, true);
  dv.setUint16(4, FLS_TYPE_APP, true);
  dv.setUint32(8, DSO_APP_HEADER_ADDR + 0x400, true);
  dv.setUint32(12, bodyLen, true);
  dv.setUint32(16, DSO_APP_HEADER_ADDR, true);
  dv.setUint32(24, jamCrc32(body), true);
  dv.setUint32(60, jamCrc32(out.subarray(0, 0x3c)), true);
  out.set(body, FLS_HEADER_LEN);
  return out;
}

class MockBootloaderTransport implements ByteTransport {
  baudRate = 115200;
  readonly deviceLabel = "mock-w806";
  readonly chipVersion = "35 00";
  isConnected = true;

  private readonly dataListeners = new Set<(chunk: Uint8Array) => void>();
  private readonly disconnectListeners = new Set<(reason?: string) => void>();

  receivedBlocks: Uint8Array[] = [];
  rebooted = false;
  nakFirstBlockOnce = true;
  private switchedTo1M = false;

  async write(bytes: Uint8Array): Promise<void> {
    if (bytes.length === 1 && bytes[0] === XMODEM_ESC) {
      queueMicrotask(() =>
        this.emitRx(new Uint8Array([XMODEM_SYNC_CHAR, XMODEM_SYNC_CHAR, XMODEM_SYNC_CHAR])),
      );
      return;
    }

    const cmd1M = W806_ISP_BAUD_CMDS[1000000];
    if (cmd1M && bytes.length === cmd1M.length && bytes.every((b, i) => b === cmd1M[i])) {
      this.switchedTo1M = true;
      return;
    }

    if (bytes.length === 3 + XMODEM_BLOCK_SIZE + 2 && bytes[0] === XMODEM_STX) {
      const payload = bytes.subarray(3, 3 + XMODEM_BLOCK_SIZE);
      const wantCrc = ((bytes[3 + XMODEM_BLOCK_SIZE] ?? 0) << 8) | (bytes[4 + XMODEM_BLOCK_SIZE] ?? 0);
      expect(crc16Xmodem(payload)).toBe(wantCrc);

      if (this.nakFirstBlockOnce) {
        this.nakFirstBlockOnce = false;
        queueMicrotask(() => this.emitRx(new Uint8Array([XMODEM_NAK])));
        return;
      }
      this.receivedBlocks.push(payload.slice());
      queueMicrotask(() => this.emitRx(new Uint8Array([XMODEM_ACK])));
      return;
    }

    if (bytes.length === 1 && bytes[0] === XMODEM_EOT) {
      queueMicrotask(() => this.emitRx(new Uint8Array([XMODEM_ACK])));
      return;
    }

    if (
      bytes.length === W806_ISP_REBOOT_CMD.length &&
      bytes.every((b, i) => b === W806_ISP_REBOOT_CMD[i])
    ) {
      this.rebooted = true;
    }
  }

  async setBaud(baudRate: number): Promise<Ch340Divisor> {
    const d = calcCh340Divisor(baudRate);
    this.baudRate = baudRate;
    if (baudRate === 1000000 && this.switchedTo1M) {
      setTimeout(() => this.emitRx(new Uint8Array([XMODEM_SYNC_CHAR, XMODEM_SYNC_CHAR])), 10);
    }
    return d;
  }

  async setModemLines(_dtr: boolean, _rts: boolean): Promise<void> {
    // no-op
  }

  emitRx(bytes: Uint8Array): void {
    for (const l of this.dataListeners) l(bytes);
  }

  onData(listener: (chunk: Uint8Array) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  onDisconnect(listener: (reason?: string) => void): () => void {
    this.disconnectListeners.add(listener);
    return () => this.disconnectListeners.delete(listener);
  }

  async close(): Promise<void> {
    this.isConnected = false;
  }
}

describe("Experimental W806 XMODEM-1K flasher", () => {
  it("packs valid XMODEM-1K packets with 0x1A padding and big-endian CRC-16", () => {
    const pkt = buildXmodem1kPacket(1, new Uint8Array([0xaa, 0xbb]));
    expect(pkt.length).toBe(1029);
    expect(pkt[0]).toBe(XMODEM_STX);
    expect(pkt[1]).toBe(1);
    expect(pkt[2]).toBe(254);
    expect(pkt[3]).toBe(0xaa);
    expect(pkt[4]).toBe(0xbb);
    expect(pkt[5]).toBe(0x1a);
    const crc = crc16Xmodem(pkt.subarray(3, 1027));
    expect(pkt[1027]).toBe((crc >> 8) & 0xff);
    expect(pkt[1028]).toBe(crc & 0xff);
  });

  it("refuses to flash an unsafe/invalid report", async () => {
    const transport = new MockBootloaderTransport();
    const badReport = await validateFlsFirmware(new Uint8Array(64), "bad.fls");
    await expect(flashW806AppImage(transport, badReport)).rejects.toThrow(/Refusing to flash/i);
  });

  it("syncs, switches to 1M baud, retries NAK block, transfers app stream, and reboots", async () => {
    const fls = makeValidAppFls(2100); // 64 + 2100 = 2164 B => 3 XMODEM-1K blocks
    const report = await validateFlsFirmware(fls, "app.fls");
    expect(report.safeToFlash).toBe(true);

    const transport = new MockBootloaderTransport();
    const res = await flashW806AppImage(transport, report, {
      targetBaud: 1000000,
      syncTimeoutMs: 2000,
      blockTimeoutMs: 1000,
    });

    expect(res.blocksSent).toBe(3);
    expect(res.baud).toBe(1000000);
    expect(transport.receivedBlocks.length).toBe(3);
    expect(transport.rebooted).toBe(true);
  });
});
