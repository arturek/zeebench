import { describe, expect, it, vi } from "vitest";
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
  XMODEM_CAN,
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
  blockAttempts = 0;
  cancelRequests: Uint8Array[] = [];
  rebooted = false;
  eotAttempts = 0;
  eotResponse: (attempt: number) => number | Uint8Array | undefined = () => XMODEM_ACK;
  blockResponse: (reply: Uint8Array) => Uint8Array | undefined = (reply) => reply;
  duplicateBlockAck = false;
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
      this.blockAttempts++;
      const payload = bytes.subarray(3, 3 + XMODEM_BLOCK_SIZE);
      const wantCrc = ((bytes[3 + XMODEM_BLOCK_SIZE] ?? 0) << 8) | (bytes[4 + XMODEM_BLOCK_SIZE] ?? 0);
      expect(crc16Xmodem(payload)).toBe(wantCrc);

      let reply = Uint8Array.of(XMODEM_ACK);
      if (this.nakFirstBlockOnce) {
        this.nakFirstBlockOnce = false;
        reply = Uint8Array.of(XMODEM_NAK);
      } else {
        this.receivedBlocks.push(payload.slice());
        if (this.duplicateBlockAck) reply = Uint8Array.of(XMODEM_ACK, XMODEM_ACK);
      }
      const response = this.blockResponse(reply);
      if (response !== undefined) queueMicrotask(() => this.emitRx(response));
      return;
    }

    if (bytes.length === 1 && bytes[0] === XMODEM_EOT) {
      const response = this.eotResponse(++this.eotAttempts);
      if (response !== undefined) {
        queueMicrotask(() => this.emitRx(typeof response === "number" ? Uint8Array.of(response) : response));
      }
      return;
    }

    if (bytes[0] === XMODEM_CAN) {
      this.cancelRequests.push(bytes.slice());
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
    expect(transport.eotAttempts).toBe(1);
  });

  it("retries EOT after a NAK and reboots only after the final ACK", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    transport.eotResponse = (attempt) => attempt === 1 ? XMODEM_NAK : XMODEM_ACK;
    await expect(flashW806AppImage(transport, report, { targetBaud: 115200 })).resolves.toMatchObject({ blocksSent: 1 });
    expect(transport.eotAttempts).toBe(2);
    expect(transport.rebooted).toBe(true);
  });

  it.each([["ACK", XMODEM_ACK], ["NAK", XMODEM_NAK]] as const)(
    "stops on CAN queued with the final block's %s",
    async (_, response) => {
      const report = await validateFlsFirmware(makeValidAppFls(32));
      const transport = new MockBootloaderTransport();
      transport.blockResponse = () => Uint8Array.of(response, XMODEM_CAN, XMODEM_CAN);
      await expect(flashW806AppImage(transport, report, { targetBaud: 115200 }))
        .rejects.toThrow(/bootloader cancelled/i);
      expect(transport.blockAttempts).toBe(1);
      expect(transport.eotAttempts).toBe(0);
      expect(transport.rebooted).toBe(false);
      expect(transport.cancelRequests).toEqual([]);
    },
  );

  it.each([["ACK", XMODEM_ACK], ["NAK", XMODEM_NAK]] as const)(
    "stops on CAN queued with EOT's %s",
    async (_, response) => {
      const report = await validateFlsFirmware(makeValidAppFls(32));
      const transport = new MockBootloaderTransport();
      transport.eotResponse = (attempt) => attempt === 1
        ? Uint8Array.of(response, XMODEM_CAN, XMODEM_CAN)
        : XMODEM_ACK;
      await expect(flashW806AppImage(transport, report, { targetBaud: 115200 }))
        .rejects.toThrow(/bootloader cancelled/i);
      expect(transport.eotAttempts).toBe(1);
      expect(transport.rebooted).toBe(false);
    },
  );

  it("stops when EOT ACK and CAN arrive in separate receive callbacks", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    transport.eotResponse = () => {
      setTimeout(() => {
        transport.emitRx(Uint8Array.of(XMODEM_ACK));
        queueMicrotask(() => transport.emitRx(Uint8Array.of(XMODEM_CAN, XMODEM_CAN)));
      }, 0);
      return undefined;
    };
    await expect(flashW806AppImage(transport, report, { targetBaud: 115200 }))
      .rejects.toThrow(/bootloader cancelled/i);
    expect(transport.eotAttempts).toBe(1);
    expect(transport.rebooted).toBe(false);
  });

  it.each([
    ["CAN", XMODEM_CAN, 1, /bootloader cancelled/i],
    ["persistent NAK", XMODEM_NAK, 3, /bootloader rejected/i],
    ["timeout", undefined, 3, /timed out/i],
  ] as const)("fails after %s at EOT without reporting completion or rebooting", async (_, response, attempts, error) => {
    const transport = new MockBootloaderTransport();
    transport.eotResponse = () => response;
    transport.duplicateBlockAck = true;
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const phases: string[] = [];
    await expect(flashW806AppImage(transport, report, {
      targetBaud: 115200,
      blockTimeoutMs: 25,
      onProgress: ({ phase }) => phases.push(phase),
    })).rejects.toThrow(error);
    expect(transport.receivedBlocks).toHaveLength(1);
    expect(transport.eotAttempts).toBe(attempts);
    expect(transport.rebooted).toBe(false);
    expect(phases).toContain("finalizing");
    expect(phases).not.toContain("done");
    expect(phases).not.toContain("rebooting");
  });

  it("honors cancellation during EOT even if an ACK is buffered", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    const abort = new AbortController();
    transport.eotResponse = () => {
      queueMicrotask(() => abort.abort());
      return XMODEM_ACK;
    };
    await expect(flashW806AppImage(transport, report, { targetBaud: 115200, signal: abort.signal }))
      .rejects.toThrow("Flash cancelled by user");
    expect(transport.eotAttempts).toBe(1);
    expect(transport.rebooted).toBe(false);
    expect(transport.cancelRequests).toEqual([Uint8Array.of(XMODEM_CAN, XMODEM_CAN)]);
  });

  it("does not touch the hardware when the signal is already aborted", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    const setBaud = vi.spyOn(transport, "setBaud");
    const setModemLines = vi.spyOn(transport, "setModemLines");
    const write = vi.spyOn(transport, "write");
    const abort = new AbortController();
    abort.abort();
    await expect(flashW806AppImage(transport, report, { autoResetPulse: true, signal: abort.signal }))
      .rejects.toThrow("Flash cancelled by user");
    expect(setBaud).not.toHaveBeenCalled();
    expect(setModemLines).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("restores inactive modem lines without a reset pulse when cancelled during the initial baud switch", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    const abort = new AbortController();
    vi.spyOn(transport, "setBaud").mockImplementation(async (baud) => {
      queueMicrotask(() => abort.abort());
      return calcCh340Divisor(baud);
    });
    const setModemLines = vi.spyOn(transport, "setModemLines");
    const write = vi.spyOn(transport, "write");
    await expect(flashW806AppImage(transport, report, { autoResetPulse: true, signal: abort.signal }))
      .rejects.toThrow("Flash cancelled by user");
    expect(setModemLines.mock.calls).toEqual([[false, false]]);
    expect(write).not.toHaveBeenCalled();
  });

  it("deasserts modem lines when cancelled while waiting between the reset pulse writes", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    const abort = new AbortController();
    const setModemLines = vi.spyOn(transport, "setModemLines").mockImplementation(async (_, rts) => {
      if (rts) setTimeout(() => abort.abort(), 0);
    });
    await expect(flashW806AppImage(transport, report, { autoResetPulse: true, signal: abort.signal }))
      .rejects.toThrow("Flash cancelled by user");
    expect(setModemLines.mock.calls).toEqual([[false, true], [false, false]]);
    expect(transport.cancelRequests).toEqual([]);
    expect(transport.blockAttempts).toBe(0);
  });

  it("sends one XMODEM cancellation when aborted while waiting for a data ACK", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    const abort = new AbortController();
    transport.blockResponse = () => {
      setTimeout(() => abort.abort(), 0);
      return undefined;
    };
    await expect(flashW806AppImage(transport, report, { targetBaud: 115200, signal: abort.signal }))
      .rejects.toThrow("Flash cancelled by user");
    expect(transport.cancelRequests).toEqual([Uint8Array.of(XMODEM_CAN, XMODEM_CAN)]);
    expect(transport.blockAttempts).toBe(1);
    expect(transport.eotAttempts).toBe(0);
    expect(transport.rebooted).toBe(false);
  });

  it("sends one XMODEM cancellation instead of retrying a NAK after user abort", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    const abort = new AbortController();
    await expect(flashW806AppImage(transport, report, {
      targetBaud: 115200,
      signal: abort.signal,
      onLog: (message) => {
        if (message.includes("NAK")) abort.abort();
      },
    })).rejects.toThrow("Flash cancelled by user");
    expect(transport.cancelRequests).toEqual([Uint8Array.of(XMODEM_CAN, XMODEM_CAN)]);
    expect(transport.blockAttempts).toBe(1);
    expect(transport.eotAttempts).toBe(0);
    expect(transport.rebooted).toBe(false);
  });

  it("honors a user abort just before requesting the reboot", async () => {
    const report = await validateFlsFirmware(makeValidAppFls(32));
    const transport = new MockBootloaderTransport();
    const abort = new AbortController();
    await expect(flashW806AppImage(transport, report, {
      targetBaud: 115200,
      signal: abort.signal,
      onProgress: ({ phase }) => {
        if (phase === "rebooting") abort.abort();
      },
    })).rejects.toThrow("Flash cancelled by user");
    expect(transport.eotAttempts).toBe(1);
    expect(transport.rebooted).toBe(false);
    expect(transport.cancelRequests).toEqual([]);
  });
});
