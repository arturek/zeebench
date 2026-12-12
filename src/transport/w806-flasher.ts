/**
 * EXPERIMENTAL WinnerMicro W806 ISP + XMODEM-1K WebUSB flasher.
 *
 * Clean-room TypeScript implementation based on the public WinnerMicro W806
 * ROM bootloader ISP protocol and standard XMODEM-1K (as also implemented in
 * MIT-licensed wm-tools/flasher).
 *
 * Safety properties:
 *  - Refuses to start unless `report.safeToFlash === true` and `report.appRecord`
 *    passes all JAMCRC-32 and 0x08010000..0x08096000 span checks.
 *  - Only transmits the validated app record stream (never secboot, never full erase).
 *  - Supports cancellation via AbortSignal and always restores CH340 DTR/RTS inactive.
 */

import type { FlsValidationReport } from "../parsers/fls.ts";
import { crc16Xmodem } from "../protocol/crc.ts";
import type { ByteTransport } from "./ch340.ts";

export const XMODEM_STX = 0x02;
export const XMODEM_EOT = 0x04;
export const XMODEM_ACK = 0x06;
export const XMODEM_NAK = 0x15;
export const XMODEM_CAN = 0x18;
export const XMODEM_ESC = 0x1b;
export const XMODEM_PAD = 0x1a;
export const XMODEM_SYNC_CHAR = 0x43; // 'C'
export const XMODEM_BLOCK_SIZE = 1024;

export const W806_ISP_BOOT_BAUD = 115200;
const MAX_EOT_ATTEMPTS = 3;
const USER_CANCELLED = "Flash cancelled by user";

/** WinnerMicro W806 ROM ISP baud-switch command frames (13 bytes each). */
export const W806_ISP_BAUD_CMDS: Readonly<Record<number, Uint8Array>> = {
  2000000: new Uint8Array([0x21, 0x0a, 0x00, 0xef, 0x2a, 0x31, 0x00, 0x00, 0x00, 0x80, 0x84, 0x1e, 0x00]),
  1000000: new Uint8Array([0x21, 0x0a, 0x00, 0x5e, 0x3d, 0x31, 0x00, 0x00, 0x00, 0x40, 0x42, 0x0f, 0x00]),
  921600: new Uint8Array([0x21, 0x0a, 0x00, 0x5d, 0x50, 0x31, 0x00, 0x00, 0x00, 0x00, 0x10, 0x0e, 0x00]),
  460800: new Uint8Array([0x21, 0x0a, 0x00, 0x07, 0x00, 0x31, 0x00, 0x00, 0x00, 0x00, 0x08, 0x07, 0x00]),
  115200: new Uint8Array([0x21, 0x0a, 0x00, 0x97, 0x4b, 0x31, 0x00, 0x00, 0x00, 0x00, 0xc2, 0x01, 0x00]),
};

export const W806_ISP_REBOOT_CMD = new Uint8Array([
  0x21, 0x06, 0x00, 0xc7, 0x7c, 0x3f, 0x00, 0x00, 0x00,
]);

export const W806_FLASH_BAUD_OPTIONS = [2000000, 1000000, 921600, 460800, 115200] as const;

export type FlashPhase =
  | "syncing"
  | "switching-baud"
  | "transferring"
  | "finalizing"
  | "rebooting"
  | "done";

export interface FlashProgress {
  phase: FlashPhase;
  message: string;
  blocksSent: number;
  totalBlocks: number;
  bytesSent: number;
  totalBytes: number;
  baud: number;
}

export interface FlashOptions {
  targetBaud?: number;
  autoResetPulse?: boolean;
  syncTimeoutMs?: number;
  blockTimeoutMs?: number;
  maxBlockRetries?: number;
  rebootAfter?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: FlashProgress) => void;
  onLog?: (msg: string, level: "info" | "ok" | "warn" | "err") => void;
}

function checkUserCancellation(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error(USER_CANCELLED);
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  checkUserCancellation(signal);
  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error(USER_CANCELLED));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Build a single 1029-byte XMODEM-1K packet (STX + seq + ~seq + 1024 B data + BE CRC-16).
 */
export function buildXmodem1kPacket(blockNum: number, data1024: Uint8Array): Uint8Array {
  const seq = blockNum & 0xff;
  const pkt = new Uint8Array(3 + XMODEM_BLOCK_SIZE + 2);
  pkt[0] = XMODEM_STX;
  pkt[1] = seq;
  pkt[2] = (255 - seq) & 0xff;
  pkt.set(data1024.subarray(0, XMODEM_BLOCK_SIZE), 3);
  if (data1024.length < XMODEM_BLOCK_SIZE) {
    pkt.fill(XMODEM_PAD, 3 + data1024.length, 3 + XMODEM_BLOCK_SIZE);
  }
  const crc = crc16Xmodem(pkt.subarray(3, 3 + XMODEM_BLOCK_SIZE));
  pkt[3 + XMODEM_BLOCK_SIZE] = (crc >> 8) & 0xff;
  pkt[4 + XMODEM_BLOCK_SIZE] = crc & 0xff;
  return pkt;
}

class ByteQueue {
  private readonly bytes: number[] = [];
  private waiter: (() => void) | null = null;
  private receivedCan = false;

  push(chunk: Uint8Array): void {
    this.receivedCan ||= chunk.includes(XMODEM_CAN);
    for (let i = 0; i < chunk.length; i++) {
      this.bytes.push(chunk[i] ?? 0);
    }
    if (this.waiter) {
      const wake = this.waiter;
      this.waiter = null;
      wake();
    }
  }

  clear(): void {
    this.bytes.length = 0;
  }

  beginTransfer(): void {
    // Discard the sync preamble. Subsequent CAN bytes are terminal and
    // survive clearing stale replies between packets or EOT attempts.
    this.clear();
    this.receivedCan = false;
  }

  checkTransferCancellation(signal?: AbortSignal): void {
    checkUserCancellation(signal);
    if (this.receivedCan) throw new Error("Bootloader cancelled XMODEM transfer.");
  }

  async readByte(timeoutMs: number, signal?: AbortSignal): Promise<number | null> {
    checkUserCancellation(signal);
    if (this.bytes.length > 0) {
      return this.bytes.shift() ?? null;
    }
    return new Promise<number | null>((resolve, reject) => {
      let done = false;
      const cleanup = (): void => {
        if (timer !== null) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (this.waiter === onData) this.waiter = null;
      };
      const onData = (): void => {
        if (done) return;
        done = true;
        cleanup();
        resolve(this.bytes.shift() ?? null);
      };
      const onAbort = (): void => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error(USER_CANCELLED));
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        resolve(null);
      }, timeoutMs);

      this.waiter = onData;
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

async function confirmEndOfTransfer(
  rx: ByteQueue,
  transport: ByteTransport,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  let response: number | null = null;
  for (let attempt = 0; attempt < MAX_EOT_ATTEMPTS; attempt++) {
    rx.checkTransferCancellation(signal);
    // Discard any queued responses from the previous data block or EOT.
    rx.clear();
    await transport.write(Uint8Array.of(XMODEM_EOT));
    const deadline = performance.now() + timeoutMs;
    response = null;
    while (performance.now() < deadline) {
      response = await rx.readByte(deadline - performance.now(), signal);
      rx.checkTransferCancellation(signal);
      if (response === XMODEM_ACK) return;
      if (response === XMODEM_NAK || response === null) break;
    }
  }
  if (response === XMODEM_NAK) throw new Error("Bootloader rejected XMODEM finalization (NAK).");
  throw new Error("Timed out waiting for the bootloader to acknowledge XMODEM finalization.");
}

async function waitForSyncChars(
  rx: ByteQueue,
  transport: ByteTransport,
  needed: number,
  timeoutMs: number,
  sendEsc: boolean,
  signal?: AbortSignal,
): Promise<boolean> {
  let streak = 0;
  const deadline = performance.now() + timeoutMs;

  while (performance.now() < deadline) {
    const b = await rx.readByte(30, signal);
    checkUserCancellation(signal);
    if (b === null) {
      if (sendEsc) {
        await transport.write(new Uint8Array([XMODEM_ESC]));
      }
      continue;
    }
    if (b === XMODEM_SYNC_CHAR) {
      streak++;
      if (streak >= needed) return true;
    } else {
      streak = 0;
    }
  }
  return false;
}

/**
 * Flash a validated DSO3D12 `.fls` application image over WebUSB CH340.
 */
export async function flashW806AppImage(
  transport: ByteTransport,
  report: FlsValidationReport,
  options: FlashOptions = {},
): Promise<{ blocksSent: number; elapsedMs: number; baud: number }> {
  if (!report.safeToFlash || !report.appRecord) {
    throw new Error(
      `Refusing to flash unvalidated firmware: ${report.errors.join("; ") || "no valid app record"}`,
    );
  }

  const stream = report.appRecord.stream;
  const totalBytes = stream.length;
  const totalBlocks = Math.ceil(totalBytes / XMODEM_BLOCK_SIZE);
  const targetBaud = options.targetBaud ?? 1000000;
  const syncTimeoutMs = options.syncTimeoutMs ?? 30_000;
  const blockTimeoutMs = options.blockTimeoutMs ?? 3000;
  const maxRetries = options.maxBlockRetries ?? 10;
  const rebootAfter = options.rebootAfter ?? true;
  const signal = options.signal;
  checkUserCancellation(signal);

  const rx = new ByteQueue();
  const unsub = transport.onData((chunk) => rx.push(chunk));
  const t0 = performance.now();
  let transferActive = false;

  const emit = (phase: FlashPhase, message: string, blocksSent: number, baud: number): void => {
    options.onProgress?.({
      phase,
      message,
      blocksSent,
      totalBlocks,
      bytesSent: Math.min(totalBytes, blocksSent * XMODEM_BLOCK_SIZE),
      totalBytes,
      baud,
    });
  };

  try {
    // 1. Switch host to W806 ROM bootloader default baud (115200)
    await transport.setBaud(W806_ISP_BOOT_BAUD);
    checkUserCancellation(signal);
    rx.clear();

    // Optional DTR/RTS hardware reset pulse (always restores lines inactive afterward)
    if (options.autoResetPulse && transport.setModemLines) {
      options.onLog?.("Pulsing CH340 RTS/DTR to enter W806 ROM bootloader...", "info");
      checkUserCancellation(signal);
      await transport.setModemLines(false, true);
      await sleep(15, signal);
      checkUserCancellation(signal);
      await transport.setModemLines(true, false);
      await sleep(15, signal);
      await transport.setModemLines(false, false);
    }

    checkUserCancellation(signal);
    emit(
      "syncing",
      "Waiting for W806 bootloader sync ('C') at 115200 — press and keep holding the scope power button until flashing completes...",
      0,
      W806_ISP_BOOT_BAUD,
    );
    options.onLog?.("Sending ESC (0x1B) and waiting for bootloader 'C' sync...", "info");

    const synced = await waitForSyncChars(rx, transport, 3, syncTimeoutMs, true, signal);
    if (!synced) {
      throw new Error(
        "Timed out waiting for W806 ROM bootloader ('C'). Ensure scope is reset/powered on while syncing.",
      );
    }
    options.onLog?.("Bootloader synced at 115200 baud.", "ok");

    // 2. Negotiate higher ISP download baud rate if requested
    let activeBaud = W806_ISP_BOOT_BAUD;
    if (targetBaud !== W806_ISP_BOOT_BAUD) {
      const cmd = W806_ISP_BAUD_CMDS[targetBaud];
      if (!cmd) {
        throw new Error(`Unsupported W806 ISP baud rate: ${targetBaud}`);
      }
      emit("switching-baud", `Switching bootloader to ${targetBaud} baud...`, 0, activeBaud);
      checkUserCancellation(signal);
      await transport.write(cmd);
      await sleep(25, signal);
      checkUserCancellation(signal);
      rx.clear();
      await transport.setBaud(targetBaud);
      await sleep(80, signal);
      const resynced = await waitForSyncChars(rx, transport, 2, 2000, false, signal);
      if (resynced) {
        activeBaud = targetBaud;
        options.onLog?.(`Bootloader switched to ${activeBaud} baud.`, "ok");
      } else {
        options.onLog?.(
          `No 'C' sync at ${targetBaud} baud; falling back to 115200 baud.`,
          "warn",
        );
        checkUserCancellation(signal);
        await transport.setBaud(W806_ISP_BOOT_BAUD);
        rx.clear();
        const recovered = await waitForSyncChars(rx, transport, 2, 3000, true, signal);
        if (!recovered) {
          throw new Error("Lost bootloader sync after baud switch attempt.");
        }
      }
    }

    // 3. XMODEM-1K transfer of validated App image
    rx.beginTransfer();
    let blockNum = 1;
    let blocksSent = 0;
    for (let offset = 0; offset < totalBytes; offset += XMODEM_BLOCK_SIZE) {
      const slice = stream.subarray(offset, Math.min(totalBytes, offset + XMODEM_BLOCK_SIZE));
      const pkt = buildXmodem1kPacket(blockNum, slice);

      let acked = false;
      for (let attempt = 0; attempt < maxRetries; attempt++) {
        rx.checkTransferCancellation(signal);
        rx.clear();
        transferActive = true;
        await transport.write(pkt);
        const deadline = performance.now() + blockTimeoutMs;
        while (performance.now() < deadline) {
          const resp = await rx.readByte(Math.max(10, deadline - performance.now()), signal);
          rx.checkTransferCancellation(signal);
          if (resp === null) break;
          if (resp === XMODEM_ACK) {
            acked = true;
            break;
          }
          if (resp === XMODEM_NAK) {
            options.onLog?.(`Block ${blocksSent + 1} NAK — retrying...`, "warn");
            break;
          }
        }
        if (acked) break;
      }

      if (!acked) {
        throw new Error(`Failed to transmit XMODEM-1K block ${blocksSent + 1}/${totalBlocks}`);
      }

      blocksSent++;
      blockNum = (blockNum + 1) & 0xff;
      emit(
        "transferring",
        `Flashing block ${blocksSent}/${totalBlocks} at ${activeBaud} baud...`,
        blocksSent,
        activeBaud,
      );
    }

    // 4. The bootloader must ACK EOT before the transfer can complete.
    rx.checkTransferCancellation(signal);
    emit("finalizing", "Waiting for the bootloader to confirm the transfer…", blocksSent, activeBaud);
    await confirmEndOfTransfer(rx, transport, blockTimeoutMs, signal);
    rx.checkTransferCancellation(signal);
    transferActive = false;

    // 5. Reboot device
    if (rebootAfter) {
      emit("rebooting", "Sending W806 reboot command...", blocksSent, activeBaud);
      rx.checkTransferCancellation(signal);
      await transport.write(W806_ISP_REBOOT_CMD);
      await sleep(100);
    }

    const elapsedMs = performance.now() - t0;
    emit(
      "done",
      `Bootloader confirmed transfer of ${blocksSent} blocks (${totalBytes.toLocaleString()} B). Firmware startup is unverified.`,
      blocksSent,
      activeBaud,
    );
    options.onLog?.(
      `Transfer confirmed: ${totalBytes.toLocaleString()} B in ${(elapsedMs / 1000).toFixed(1)} s at ${activeBaud} baud.`,
      "ok",
    );
    return { blocksSent, elapsedMs, baud: activeBaud };
  } catch (error) {
    if (signal?.aborted) {
      if (transferActive) {
        await transport.write(Uint8Array.of(XMODEM_CAN, XMODEM_CAN)).catch(() => undefined);
      }
      throw new Error(USER_CANCELLED);
    }
    throw error;
  } finally {
    unsub();
    if (transport.setModemLines) {
      await transport.setModemLines(false, false).catch(() => undefined);
    }
  }
}
