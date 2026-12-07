/**
 * ZeeTweak 5.x bidirectional framed protocol wire format and streaming parser.
 *
 * Wire layout:
 *   [0xA5, 0x5A] + <BBHH(version=1, type, seq, plen)> + payload[0..1024] + <H(crc16)>
 */

import { concatBytes } from "./bytes.ts";
import { crc16CcittFalse } from "./crc.ts";

export const FRAME_SYNC_0 = 0xa5;
export const FRAME_SYNC_1 = 0x5a;
export const FRAME_VERSION = 1;

// Host -> Scope request types
export const FRAME_HELLO = 0x01;
export const FRAME_SET_BAUD = 0x02;
export const FRAME_LCD_SCREENSHOT = 0x10;
export const FRAME_FPGA_CAPTURE = 0x11;
export const FRAME_ENVELOPE = 0x12;
export const FRAME_DMM_READ = 0x13;
export const FRAME_SET_GEN_WAVE = 0x14;
export const FRAME_PERSIST = 0x17;
export const FRAME_DATA_ACK = 0x40;
export const FRAME_ABORT = 0x41;

// Scope -> Host response types
export const FRAME_INFO = 0x81;
export const FRAME_BAUD_STATUS = 0x82;
export const FRAME_LCD_SHOT_BEGIN = 0x90;
export const FRAME_FPGA_CAPTURE_BEGIN = 0x91;
export const FRAME_ENVELOPE_BEGIN = 0x92;
export const FRAME_DMM_DATA = 0x93;
export const FRAME_GEN_WAVE_STATUS = 0x94;
export const FRAME_PERSIST_BEGIN = 0x97;
export const FRAME_DATA = 0xc0;
export const FRAME_ERROR = 0xff;

export const FRAME_MAX_CONTROL = 64;
export const FRAME_MAX_DATA = 1024;

export const FRAME_CONTAINER_LCD_SCREENSHOT = 1;
export const FRAME_CONTAINER_FPGA_CAPTURE = 2;
export const FRAME_CONTAINER_FLASH = 3;
export const FRAME_CONTAINER_ENVELOPE = 4;

export const CAP_ENVELOPE = 0x10;
export const CAP_DMM = 0x20;
export const CAP_GEN_WAVE = 0x40;
export const CAP_FLASH = 0x80;

// Framed DMM reading (0x93) status flags
export const DMM_FLAG_VALID = 0x01;
export const DMM_FLAG_ENABLED = 0x02;
export const DMM_FLAG_FULLSCREEN = 0x04;

// Live arbitrary waveform upload (0x14 / 0x94) constants
export const GEN_WAVE_TABLE_LEN = 256;
/** 16 sample bytes + 2 header bytes + 10 frame bytes = 28 B <= 32 B W806 UART0 RX FIFO */
export const GEN_WAVE_CHUNK_LEN = 16;
export const GEN_WAVE_STATUS_LEN = 8;
export const GEN_WAVE_FLAG_COMMIT = 0x01;
export const GEN_WAVE_FLAG_ENABLE = 0x02;
export const GEN_WAVE_FLAG_RAW = 0x04;
export const GEN_WAVE_FLAG_RESTORE = 0x08;
export const GEN_WAVE_FLAG_DISABLE = 0x10;
export const GEN_STATUS_ENABLED = 0x01;
export const GEN_STATUS_CUSTOM = 0x02;

// Status codes
export const FRAME_OK = 0;
export const FRAME_BAD_PARAM = 1;
export const FRAME_BAD_RATE = 2;
export const FRAME_BUSY = 3;
export const FRAME_UNKNOWN_TYPE = 4;
export const FRAME_BAD_LENGTH = 5;
export const FRAME_BAD_VERSION = 6;
export const FRAME_ABORTED = 7;
export const FRAME_CRC_ERROR = 8;
export const FRAME_TIMEOUT = 9;
export const FRAME_INTERNAL = 10;
export const FRAME_OUT_OF_ORDER = 11;
export const FRAME_DROPPED = 12;

export const STATUS_NAMES: Readonly<Record<number, string>> = {
  [FRAME_OK]: "OK",
  [FRAME_BAD_PARAM]: "BAD_PARAM",
  [FRAME_BAD_RATE]: "BAD_RATE",
  [FRAME_BUSY]: "BUSY",
  [FRAME_UNKNOWN_TYPE]: "UNKNOWN_TYPE",
  [FRAME_BAD_LENGTH]: "BAD_LENGTH",
  [FRAME_BAD_VERSION]: "BAD_VERSION",
  [FRAME_ABORTED]: "ABORTED",
  [FRAME_CRC_ERROR]: "CRC_ERROR",
  [FRAME_TIMEOUT]: "TIMEOUT",
  [FRAME_INTERNAL]: "INTERNAL",
  [FRAME_OUT_OF_ORDER]: "OUT_OF_ORDER",
  [FRAME_DROPPED]: "DROPPED",
};

export function statusName(code: number): string {
  return STATUS_NAMES[code] ?? `STATUS_${code}`;
}

export const SUPPORTED_BAUD_RATES = [
  115200,
  460800,
  921600,
  1000000,
  1500000,
  2000000,
] as const;

export const AUTO_BAUD_PROBE_ORDER = [
  115200,
  1500000,
  1000000,
  2000000,
  921600,
  460800,
] as const;

export interface ParsedFrame {
  version: number;
  type: number;
  seq: number;
  payload: Uint8Array;
  crcOk: boolean;
}

/**
 * Serialize a ZeeTweak 5.x wire frame.
 */
export function packFrame(
  type: number,
  seq: number,
  payload: Uint8Array = new Uint8Array(0),
): Uint8Array {
  if (payload.length > FRAME_MAX_DATA) {
    throw new RangeError(`Frame payload too large: ${payload.length} > ${FRAME_MAX_DATA}`);
  }
  const body = new Uint8Array(6 + payload.length);
  const dv = new DataView(body.buffer);
  dv.setUint8(0, FRAME_VERSION);
  dv.setUint8(1, type & 0xff);
  dv.setUint16(2, seq & 0xffff, true);
  dv.setUint16(4, payload.length, true);
  body.set(payload, 6);

  const crc = crc16CcittFalse(body);
  const frame = new Uint8Array(2 + body.length + 2);
  frame[0] = FRAME_SYNC_0;
  frame[1] = FRAME_SYNC_1;
  frame.set(body, 2);
  frame[2 + body.length] = crc & 0xff;
  frame[3 + body.length] = (crc >> 8) & 0xff;
  return frame;
}

/**
 * Streaming ZeeTweak 5.x frame decoder with sync recovery and stale-buffer flush.
 */
export class FrameParser {
  private buf: Uint8Array = new Uint8Array(0);
  private queue: ParsedFrame[] = [];
  private lastFeedAt = 0;
  private readonly nowMs: () => number;
  private readonly getStaleTimeoutMs: () => number;

  constructor(options?: { nowMs?: () => number; staleTimeoutMs?: number | (() => number) }) {
    this.nowMs = options?.nowMs ?? (() => performance.now());
    const stale = options?.staleTimeoutMs ?? 150;
    this.getStaleTimeoutMs = typeof stale === "function" ? stale : () => stale;
  }

  get bufferedBytes(): number {
    return this.buf.length;
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  reset(): void {
    this.buf = new Uint8Array(0);
    this.queue = [];
    this.lastFeedAt = 0;
  }

  feed(chunk: Uint8Array): void {
    if (chunk.length === 0) return;
    const now = this.nowMs();
    if (this.buf.length > 0 && now - this.lastFeedAt > this.getStaleTimeoutMs()) {
      this.buf = new Uint8Array(0);
    }
    this.lastFeedAt = now;
    this.buf = this.buf.length === 0 ? chunk.slice() : concatBytes([this.buf, chunk]);

    while (true) {
      let syncAt = -1;
      for (let i = 0; i < this.buf.length - 1; i++) {
        if (this.buf[i] === FRAME_SYNC_0 && this.buf[i + 1] === FRAME_SYNC_1) {
          syncAt = i;
          break;
        }
      }
      if (syncAt < 0) {
        this.buf =
          this.buf.length > 0 && this.buf[this.buf.length - 1] === FRAME_SYNC_0
            ? this.buf.slice(this.buf.length - 1)
            : new Uint8Array(0);
        break;
      }
      if (syncAt > 0) {
        this.buf = this.buf.slice(syncAt);
      }
      if (this.buf.length < 8) {
        break;
      }

      const dv = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
      const version = dv.getUint8(2);
      const type = dv.getUint8(3);
      const seq = dv.getUint16(4, true);
      const plen = dv.getUint16(6, true);
      if (plen > FRAME_MAX_DATA) {
        this.buf = this.buf.slice(1);
        continue;
      }

      const total = 8 + plen + 2;
      if (this.buf.length < total) {
        break;
      }

      const body = this.buf.subarray(2, 8 + plen);
      const payload = this.buf.slice(8, 8 + plen);
      const wantCrc = dv.getUint16(8 + plen, true);

      if (crc16CcittFalse(body) === wantCrc) {
        this.buf = this.buf.slice(total);
        this.queue.push({ version, type, seq, payload, crcOk: true });
        continue;
      }

      this.queue.push({ version, type, seq, payload, crcOk: false });
      let nextSync = -1;
      for (let i = 2; i < this.buf.length - 1; i++) {
        if (this.buf[i] === FRAME_SYNC_0 && this.buf[i + 1] === FRAME_SYNC_1) {
          nextSync = i;
          break;
        }
      }
      this.buf = this.buf.slice(nextSync < 0 ? 2 : nextSync);
    }
  }

  pop(): ParsedFrame | null {
    return this.queue.length > 0 ? (this.queue.shift() ?? null) : null;
  }
}
