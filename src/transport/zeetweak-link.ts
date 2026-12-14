/**
 * High-level ZeeTweak 5.x framed protocol session + passive push stream detector.
 *
 * Works over any ByteTransport (Ch340WebUsbTransport on real hardware, or a
 * deterministic mock in Vitest unit tests).
 */

import {
  FS9922_BAUD_RATE,
  Fs9922StreamParser,
  looksLikeLowBaudDmmBurst,
  parseFs9922Packet,
  type DmmReading,
} from "../parsers/fs9922.ts";
import { ZWDUMP_HEADER_LEN, expectedZwDumpLength } from "../parsers/zwdump.ts";
import { concatBytes } from "../protocol/bytes.ts";
import {
  AUTO_BAUD_PROBE_ORDER,
  CAP_CONTROL,
  CAP_DMM,
  CAP_ENVELOPE,
  CAP_FLASH,
  CAP_GEN_WAVE,
  CAP_WINDOW,
  DATA_ACK_WINDOW_DEFAULT,
  DMM_FLAG_ENABLED,
  DMM_FLAG_FULLSCREEN,
  DMM_FLAG_VALID,
  FRAME_ABORT,
  FRAME_BAD_RATE,
  FRAME_BAUD_STATUS,
  FRAME_BUSY,
  FRAME_CONTAINER_ENVELOPE,
  FRAME_CONTAINER_FLASH,
  FRAME_CONTAINER_FPGA_CAPTURE,
  FRAME_CONTAINER_LCD_SCREENSHOT,
  FRAME_CRC_ERROR,
  FRAME_DATA,
  FRAME_DATA_ACK,
  FRAME_DMM_DATA,
  FRAME_DMM_READ,
  FRAME_ENVELOPE,
  FRAME_ENVELOPE_BEGIN,
  FRAME_ERROR,
  FRAME_FPGA_CAPTURE,
  FRAME_FPGA_CAPTURE_BEGIN,
  FRAME_GEN_WAVE_STATUS,
  FRAME_HELLO,
  FRAME_INFO,
  FRAME_LCD_SCREENSHOT,
  FRAME_LCD_SHOT_BEGIN,
  FRAME_MAX_DATA,
  FRAME_OK,
  FRAME_OUT_OF_ORDER,
  FRAME_PERSIST,
  FRAME_PERSIST_BEGIN,
  FRAME_SCOPE_CTRL,
  FRAME_SCOPE_STATE,
  FRAME_SET_BAUD,
  FRAME_SET_GEN_WAVE,
  FRAME_VERSION,
  GEN_STATUS_CUSTOM,
  GEN_STATUS_ENABLED,
  GEN_WAVE_CHUNK_LEN,
  GEN_WAVE_FLAG_COMMIT,
  GEN_WAVE_FLAG_DISABLE,
  GEN_WAVE_FLAG_ENABLE,
  GEN_WAVE_FLAG_RAW,
  GEN_WAVE_FLAG_RESTORE,
  GEN_WAVE_STATUS_LEN,
  GEN_WAVE_TABLE_LEN,
  SCOPE_CH_MASK_BW20M,
  SCOPE_CH_MASK_COUPLING,
  SCOPE_CH_MASK_ENABLE,
  SCOPE_CH_MASK_PROBE,
  SCOPE_OP_ACTION,
  SCOPE_OP_QUERY,
  SCOPE_OP_SET_CHANNEL,
  SCOPE_OP_SET_RUN_STATE,
  SCOPE_OP_SET_SIGGEN,
  SCOPE_OP_SET_TIMEBASE,
  SCOPE_OP_SET_TRIGGER,
  SCOPE_OP_SET_TRIG_LEVEL,
  SCOPE_OP_SET_VDIV,
  SCOPE_OP_SET_VERT_OFFSET,
  SCOPE_SG_MASK_DUTY,
  SCOPE_SG_MASK_ENABLE,
  SCOPE_SG_MASK_FREQ,
  SCOPE_SG_MASK_PATTERN,
  SCOPE_STATE_LEN,
  SCOPE_ST_FLAG_CH1_BW20M,
  SCOPE_ST_FLAG_CH2,
  SCOPE_ST_FLAG_CH2_BW20M,
  SCOPE_ST_FLAG_MENU_OPEN,
  SCOPE_ST_FLAG_ROLL,
  SCOPE_ST_FLAG_SIGGEN_EN,
  SCOPE_ST_FLAG_TRIG_MANUAL,
  SCOPE_ST_FLAG_ZOOM,
  SCOPE_ST_SIGGEN_CUSTOM,
  SCOPE_ST_TRIG_EDGE_FALL,
  SCOPE_ST_TRIG_MODE_NORM,
  SCOPE_ST_TRIG_SRC_CH2,
  SCOPE_TRIG_LVL_PIXELS,
  SCOPE_TRIG_LVL_UV,
  SCOPE_TRIG_MASK_EDGE,
  SCOPE_TRIG_MASK_LEVELMODE,
  SCOPE_TRIG_MASK_MODE,
  SCOPE_TRIG_MASK_SOURCE,
  FrameParser,
  packFrame,
  statusName,
  type ParsedFrame,
} from "../protocol/frame.ts";
import type { ByteTransport, UsbWriteResult } from "./ch340.ts";
import { FpgaTransferTrace } from "./fpga-transfer-trace.ts";

export const FPGA_SLOT0_BASE = 0x08087000;
export const FPGA_SLOT0_LIMIT = 0x08096000;
export const PERSIST_BASE = 0x08096000;
export const PERSIST_LIMIT = 0x080ff000;
export const PUSH_IDLE_MS = 500;

export interface ScopeInfo {
  version: number;
  maxControl: number;
  maxData: number;
  caps: number;
  supportsEnvelope: boolean;
  supportsDmm: boolean;
  supportsGenWave: boolean;
  supportsFlashBackup: boolean;
  supportsControl: boolean;
  supportsWindow: boolean;
}

export interface ScopeControlState {
  systemState: number;
  runState: 0 | 1 | 2;
  ch2Enabled: boolean;
  trigManual: boolean;
  rollActive: boolean;
  zoomActive: boolean;
  menuOpen: boolean;
  timebaseIndex: number;
  ch1: {
    vdivIndex: number;
    coupling: 0 | 1;
    probeMode: 0 | 1 | 2;
    bw20M: boolean;
    vertOffsetPx: number;
  };
  ch2: {
    vdivIndex: number;
    coupling: 0 | 1;
    probeMode: 0 | 1 | 2;
    bw20M: boolean;
    vertOffsetPx: number;
  };
  trigger: {
    source: 0 | 1;
    mode: 0 | 1;
    edge: 0 | 1;
    levelAdc: number;
    levelPx: number;
    offsetUv: number;
  };
  siggen: {
    enabled: boolean;
    customActive: boolean;
    pattern: number;
    dutyPermille: number;
    freqHz: number;
  };
  elapsedMs: number;
}

export interface SetChannelOptions {
  enable?: boolean;
  coupling?: 0 | 1;
  probeMode?: 0 | 1 | 2;
  bw20M?: boolean;
}

export interface SetTriggerOptions {
  source?: 0 | 1;
  mode?: 0 | 1;
  edge?: 0 | 1;
  levelManual?: boolean;
}

export interface SetSiggenOptions {
  enable?: boolean;
  pattern?: number;
  dutyPermille?: number;
  freqHz?: number;
}

export interface GenWaveStatus {
  status: number;
  flags: number;
  enabled: boolean;
  customActive: boolean;
  waveformIndex: number;
  freqHz: number;
  elapsedMs: number;
}

export interface UploadGenWaveOptions {
  enable?: boolean;
  disable?: boolean;
  raw?: boolean;
  timeoutMs?: number;
  onProgress?: (sent: number, total: number) => void;
}

export interface FramedDmmResult {
  flags: number;
  valid: boolean;
  enabled: boolean;
  fullscreen: boolean;
  modeIndex: number;
  packet: Uint8Array;
  reading: DmmReading | null;
  elapsedMs: number;
}

export interface TransferResult {
  data: Uint8Array;
  frames: number;
  crcRetries: number;
  duplicates: number;
  outOfOrder: number;
  elapsedMs: number;
}

export interface FetchOptions {
  reqTimeoutMs?: number;
  reqPayload?: Uint8Array;
  onProgress?: (received: number, total: number) => void;
  logFpgaCompletion?: boolean;
}

export interface LinkOptions {
  pushIdleMs?: number;
  onPassiveData?: (payload: Uint8Array) => void;
  onDmmReading?: (reading: DmmReading) => void;
  onSuspectedDmmStream?: () => void;
  onRxBytes?: (deltaBytes: number) => void;
  onLog?: (message: string, level: "info" | "ok" | "warn" | "err", fpgaTransferAnomaly?: true) => void;
  /** Override tab visibility check (defaults to `document.visibilityState === "hidden"`). */
  isPageHidden?: () => boolean;
}

export class ScopeProtocolError extends Error {
  readonly code: number;
  readonly reqType: number;

  constructor(code: number, reqType: number, message?: string) {
    super(message ?? `Scope error ${statusName(code)} (type 0x${reqType.toString(16)})`);
    this.name = "ScopeProtocolError";
    this.code = code;
    this.reqType = reqType;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const MAX_STALL_RETRIES = 4;

function defaultIsPageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export function wireTimeoutMs(baud: number, nbytes = 40): number {
  return Math.max(500, (nbytes * 10000) / Math.max(baud, 1) + 100);
}

/**
 * Compute per-frame DATA receive timeout.
 *
 * In foreground tabs, starts with a fast baud-scaled timeout (~200 ms at 1-2 Mbps)
 * and backs off exponentially up to the conservative ceiling (>= 1000 ms) on
 * consecutive retries so real MCU/USB hiccups still get >3 s total grace time.
 * In hidden/background tabs, uses the conservative ceiling directly so browser
 * timer throttling never causes premature NAKs or aborts.
 */
export function ackTimeoutMs(
  baud: number,
  frameSize = FRAME_MAX_DATA,
  attempt = 0,
  hidden = false,
): number {
  const wireMs = ((frameSize + 12) * 10000) / Math.max(baud, 1);
  const conservative = Math.max(1000, Math.ceil(2 * wireMs + 250));
  if (hidden) {
    return conservative;
  }
  const base = Math.max(200, Math.ceil(2 * wireMs + 160));
  const scaled = base * Math.pow(2, Math.max(0, attempt));
  return Math.min(conservative, scaled);
}

/**
 * Compute mid-frame truncation idle timeout once a synced frame header has
 * started arriving (`parser.bufferedBytes >= 2`). Returns `null` in hidden tabs
 * or on retry attempts so background throttling or pauses never cause false NAKs.
 */
export function midFrameIdleTimeoutMs(
  baud: number,
  attempt = 0,
  hidden = false,
): number | null {
  if (hidden || attempt > 0) {
    return null;
  }
  const chunkWireMs = (32 * 10000) / Math.max(baud, 1);
  return Math.max(80, Math.ceil(chunkWireMs * 10 + 60));
}

export class ZeeTweakLink {
  private readonly transport: ByteTransport;
  private readonly parser: FrameParser;
  private readonly dmmParser = new Fs9922StreamParser();
  private readonly pushIdleMs: number;
  private readonly onPassiveData?: (payload: Uint8Array) => void;
  private readonly onDmmReading?: (reading: DmmReading) => void;
  private readonly onSuspectedDmmStream?: () => void;
  private readonly onRxBytes?: (deltaBytes: number) => void;
  private readonly onLog?: LinkOptions["onLog"];
  private readonly isPageHidden: () => boolean;
  private readonly unsubData: () => void;

  private activeMode: "passive" | "framed" | "dmm" | "restoring-baud" = "passive";
  private failedDmmBaudRestore: { baud: number; error: Error } | null = null;
  private frameWaiter: (() => void) | null = null;
  private chunkActivityListener: (() => void) | null = null;
  private dmmProbeWaiter: ((reading: DmmReading) => void) | null = null;
  private pushChunks: Uint8Array[] = [];
  private pushBytes = 0;
  private pushStartMs = 0;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private seqCounter = 0;
  private lastCaps = 0;
  private ackWindow = DATA_ACK_WINDOW_DEFAULT;
  private framedQueue: Promise<void> = Promise.resolve();
  private framedRequests = 0;
  private fpgaTransferTrace?: FpgaTransferTrace;
  private disposed = false;

  constructor(transport: ByteTransport, options: LinkOptions = {}) {
    this.transport = transport;
    this.pushIdleMs = options.pushIdleMs ?? PUSH_IDLE_MS;
    this.onPassiveData = options.onPassiveData;
    this.onDmmReading = options.onDmmReading;
    this.onSuspectedDmmStream = options.onSuspectedDmmStream;
    this.onRxBytes = options.onRxBytes;
    this.onLog = options.onLog;
    this.isPageHidden = options.isPageHidden ?? defaultIsPageHidden;
    this.parser = new FrameParser({
      staleTimeoutMs: () => (this.isPageHidden() ? 1000 : 150),
    });

    this.unsubData = this.transport.onData((chunk) => this.handleRxChunk(chunk));
  }

  get baudRate(): number {
    return this.transport.baudRate;
  }

  get isDmmMode(): boolean {
    return this.activeMode === "dmm";
  }

  get hasPendingPassiveData(): boolean {
    return this.pushBytes > 0;
  }

  get isIdle(): boolean {
    return this.activeMode === "passive" && !this.failedDmmBaudRestore &&
      this.framedRequests === 0 && !this.hasPendingPassiveData;
  }

  get dmmBaudRestoreError(): string | undefined {
    return this.failedDmmBaudRestore?.error.message;
  }

  async retryDmmBaudRestore(): Promise<void> {
    const failed = this.failedDmmBaudRestore;
    if (failed && this.activeMode !== "restoring-baud") {
      await this.restoreDmmBaud(failed.baud, "passive");
    }
  }

  getAckWindow(): number {
    return this.ackWindow;
  }

  setAckWindow(window: number): void {
    const clamped = Math.max(
      1,
      Math.min(DATA_ACK_WINDOW_DEFAULT, Math.round(Number.isFinite(window) ? window : DATA_ACK_WINDOW_DEFAULT)),
    );
    this.ackWindow = clamped;
  }

  dispose(): void {
    this.disposed = true;
    this.fpgaTransferTrace?.dispose();
    this.fpgaTransferTrace = undefined;
    this.unsubData();
    this.clearPushBuffer();
    this.frameWaiter = null;
    this.chunkActivityListener = null;
    this.dmmProbeWaiter = null;
    this.parser.reset();
    this.dmmParser.reset();
  }

  /**
   * Enter live 2400-baud FS9922 multimeter streaming mode in-place.
   */
  async enterDmmMode(): Promise<void> {
    this.clearPushBuffer();
    this.parser.reset();
    this.dmmParser.reset();
    if (this.transport.baudRate !== FS9922_BAUD_RATE) {
      await this.transport.setBaud(FS9922_BAUD_RATE);
    }
    this.activeMode = "dmm";
  }

  /**
   * Leave DMM streaming mode and return to passive oscilloscope listening.
   */
  exitDmmMode(): void {
    this.dmmProbeWaiter = null;
    this.dmmParser.reset();
    this.clearPushBuffer();
    if (this.activeMode === "dmm") {
      this.activeMode = "passive";
    }
  }

  /**
   * Temporarily switch CH340 in-place to 2400 baud and listen for a valid
   * 14-byte FS9922 multimeter packet. If detected, stays in DMM mode at 2400
   * baud and returns the first reading; otherwise restores the previous baud.
   */
  async probeDmmStream(
    timeoutMs = 950,
  ): Promise<{ detected: boolean; firstReading?: DmmReading }> {
    if (this.failedDmmBaudRestore) throw this.failedDmmBaudRestore.error;
    const prevBaud = this.transport.baudRate;
    const needsBaudSwitch = prevBaud !== FS9922_BAUD_RATE;
    const prevMode = this.activeMode;
    this.clearPushBuffer();
    this.parser.reset();
    this.dmmParser.reset();
    this.activeMode = "dmm";

    try {
      if (needsBaudSwitch) {
        this.fpgaTransferTrace?.observeDmmBaudProbe(prevBaud, FS9922_BAUD_RATE);
        await this.transport.setBaud(FS9922_BAUD_RATE);
      }

      const firstReading = await new Promise<DmmReading | null>((resolve) => {
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          this.dmmProbeWaiter = null;
          resolve(null);
        }, timeoutMs);

        this.dmmProbeWaiter = (reading) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          this.dmmProbeWaiter = null;
          resolve(reading);
        };
      });

      if (firstReading) {
        return { detected: true, firstReading };
      }
    } catch {
      // Restore the previous baud even if the probe's switch failed.
    }

    this.dmmProbeWaiter = null;
    this.dmmParser.reset();
    this.clearPushBuffer();
    this.parser.reset();
    const returnMode = prevMode === "framed" ? "framed" : "passive";
    if (needsBaudSwitch) {
      // A failed line control write can leave the hardware divisor changed
      // without updating the transport's cached baud rate.
      await this.restoreDmmBaud(prevBaud, returnMode);
    } else {
      this.activeMode = returnMode;
    }
    return { detected: false };
  }

  private async restoreDmmBaud(baud: number, returnMode: "framed" | "passive"): Promise<void> {
    this.activeMode = "restoring-baud";
    try {
      try {
        await this.transport.setBaud(baud);
      } catch {
        await this.transport.setBaud(baud);
      }
      this.failedDmmBaudRestore = null;
    } catch (cause) {
      const error = new Error(`Could not restore the scope connection to ${baud.toLocaleString()} baud. Retry baud restoration or reconnect the scope.`, { cause });
      this.failedDmmBaudRestore = { baud, error };
      throw error;
    } finally {
      this.activeMode = returnMode;
    }
  }

  private nextSeq(): number {
    this.seqCounter = (this.seqCounter % 0xffff) + 1;
    return this.seqCounter;
  }

  private clearPushBuffer(): void {
    if (this.pushTimer !== null) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    this.fpgaTransferTrace?.inspectPendingPassive(this.pushChunks, this.pushBytes);
    this.pushChunks = [];
    this.pushBytes = 0;
    this.pushStartMs = 0;
  }

  private peekPushBytes(maxBytes: number): Uint8Array {
    const out = new Uint8Array(Math.min(maxBytes, this.pushBytes));
    let offset = 0;
    for (const chunk of this.pushChunks) {
      if (offset >= out.length) break;
      const take = Math.min(chunk.length, out.length - offset);
      out.set(chunk.subarray(0, take), offset);
      offset += take;
    }
    return out;
  }

  private handleRxChunk(chunk: Uint8Array): void {
    this.onRxBytes?.(chunk.length);
    if (this.activeMode === "restoring-baud" || this.failedDmmBaudRestore) return;
    if (this.activeMode === "framed") {
      this.parser.feed(chunk);
      if (this.frameWaiter && this.parser.pendingCount > 0) {
        const wake = this.frameWaiter;
        this.frameWaiter = null;
        wake();
      } else if (this.chunkActivityListener) {
        this.chunkActivityListener();
      }
    } else if (this.activeMode === "dmm") {
      const readings = this.dmmParser.feed(chunk, Date.now());
      for (const reading of readings) {
        if (this.dmmProbeWaiter) {
          const waiter = this.dmmProbeWaiter;
          this.dmmProbeWaiter = null;
          waiter(reading);
        } else {
          this.onDmmReading?.(reading);
        }
      }
    } else {
      if (!this.transport.onUsbReadResult) this.fpgaTransferTrace?.recordRx("stream", chunk.length);
      if (this.pushChunks.length === 0) {
        this.pushStartMs = performance.now();
      }
      this.pushChunks.push(chunk.slice());
      this.pushBytes += chunk.length;
      if (this.pushTimer !== null) {
        clearTimeout(this.pushTimer);
      }
      let isZwDumpPush = false;
      if (this.pushBytes >= 8) {
        const head8 = this.peekPushBytes(8);
        isZwDumpPush =
          head8[0] === 0x5a &&
          head8[1] === 0x57 &&
          head8[2] === 0x44 &&
          head8[3] === 0x55 &&
          head8[4] === 0x4d &&
          head8[5] === 0x50 &&
          head8[6] === 0 &&
          head8[7] === 0;
      }
      if (isZwDumpPush) {
        if (this.pushBytes >= ZWDUMP_HEADER_LEN) {
          const expectedLen = expectedZwDumpLength(this.peekPushBytes(ZWDUMP_HEADER_LEN));
          if (expectedLen !== null && this.pushBytes >= expectedLen) {
            this.flushPushBuffer();
            return;
          }
        }
      } else {
        // If a continuous low-baud 2400 bps DMM stream arrives at high baud,
        // chunks arrive faster than pushIdleMs (500 ms), so check periodically
        // after >= 700 ms (or > 2200 B, past the 2048 B Gallery packet size).
        const elapsed = performance.now() - this.pushStartMs;
        if (
          this.onSuspectedDmmStream &&
          (elapsed >= 700 || this.pushBytes > 2200)
        ) {
          const snapshot = concatBytes(this.pushChunks);
          if (looksLikeLowBaudDmmBurst(snapshot)) {
            this.clearPushBuffer();
            this.onSuspectedDmmStream();
            return;
          }
        }
      }
      this.pushTimer = setTimeout(() => this.flushPushBuffer(), this.pushIdleMs);
    }
  }

  private flushPushBuffer(): void {
    this.pushTimer = null;
    if (this.pushChunks.length === 0) return;
    const payload = concatBytes(this.pushChunks);
    this.pushChunks = [];
    this.pushBytes = 0;
    this.pushStartMs = 0;
    this.fpgaTransferTrace?.inspectPassive(payload);
    this.onPassiveData?.(payload);
  }

  private async sendFrame(
    type: number,
    seq: number,
    payload: Uint8Array = new Uint8Array(0),
  ): Promise<void> {
    await this.transport.write(packFrame(type, seq, payload));
  }

  private waitFrame(
    timeoutMs: number,
    allowCorrupt = false,
    midFrameIdleMs: number | null = null,
  ): Promise<ParsedFrame> {
    return new Promise<ParsedFrame>((resolve, reject) => {
      let settled = false;
      let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
      let idleTimer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = (): void => {
        if (deadlineTimer !== null) {
          clearTimeout(deadlineTimer);
          deadlineTimer = null;
        }
        if (idleTimer !== null) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        this.frameWaiter = null;
        this.chunkActivityListener = null;
      };

      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const armIdleTimer = (): void => {
        if (settled) return;
        if (idleTimer !== null) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        // FrameParser only retains >= 2 bytes when synced on [0xA5, 0x5A] mid-frame.
        if (midFrameIdleMs !== null && this.parser.bufferedBytes >= 2) {
          idleTimer = setTimeout(() => {
            fail(
              new Error(
                `Mid-frame stall (${Math.round(midFrameIdleMs)} ms idle, ${this.parser.bufferedBytes} B buffered)`,
              ),
            );
          }, midFrameIdleMs);
        }
      };

      const tryPop = (): boolean => {
        while (this.parser.pendingCount > 0) {
          const frame = this.parser.pop();
          if (!frame) break;
          this.fpgaTransferTrace?.observeFrame(frame);
          if (!frame.crcOk) {
            if (allowCorrupt) {
              settled = true;
              cleanup();
              resolve(frame);
              return true;
            }
            continue;
          }
          if (frame.version !== FRAME_VERSION) continue;
          settled = true;
          cleanup();
          resolve(frame);
          return true;
        }
        return false;
      };

      if (tryPop()) {
        return;
      }

      if (timeoutMs <= 0) {
        fail(new Error(`Timeout waiting for frame (${Math.round(timeoutMs)} ms)`));
        return;
      }

      const onFrameWake = (): void => {
        if (settled) return;
        if (tryPop()) return;
        this.frameWaiter = onFrameWake;
        armIdleTimer();
      };

      this.frameWaiter = onFrameWake;
      this.chunkActivityListener = armIdleTimer;
      armIdleTimer();
      deadlineTimer = setTimeout(() => {
        fail(new Error(`Timeout waiting for frame (${Math.round(timeoutMs)} ms)`));
      }, timeoutMs);
    });
  }

  private async waitReply(seq: number, timeoutMs: number): Promise<ParsedFrame> {
    const end = performance.now() + timeoutMs;
    while (true) {
      const rem = end - performance.now();
      if (rem <= 0) {
        throw new Error(`No reply within ${Math.round(timeoutMs)} ms`);
      }
      const frame = await this.waitFrame(rem, false);
      if (frame.type === FRAME_DATA) {
        await this.sendFrame(FRAME_ABORT, this.nextSeq(), new Uint8Array(2));
        continue;
      }
      if (frame.type === FRAME_ERROR) {
        if (frame.seq !== seq) continue;
        const code = frame.payload.length >= 1 ? (frame.payload[0] ?? 10) : 10;
        const reqType = frame.payload.length >= 2 ? (frame.payload[1] ?? 0) : 0;
        throw new ScopeProtocolError(code, reqType);
      }
      if (frame.seq === seq) {
        return frame;
      }
    }
  }

  private runFramed<T>(fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      if (this.failedDmmBaudRestore) throw this.failedDmmBaudRestore.error;
      if (this.activeMode === "restoring-baud") throw new Error("Scope baud restoration is in progress.");
      this.clearPushBuffer();
      this.parser.reset();
      this.activeMode = "framed";
      try {
        return await fn();
      } finally {
        this.frameWaiter = null;
        this.chunkActivityListener = null;
        this.parser.reset();
        this.activeMode = "passive";
      }
    };
    this.framedRequests++;
    const next = this.framedQueue.then(run, run).finally(() => { this.framedRequests--; });
    this.framedQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async sendHelloInFramed(attempts = 3, timeoutMs?: number): Promise<ScopeInfo> {
    const tmo = timeoutMs ?? wireTimeoutMs(this.transport.baudRate);
    const seq = this.nextSeq();
    for (let i = 0; i < attempts; i++) {
      await this.sendFrame(FRAME_HELLO, seq);
      try {
        const frame = await this.waitReply(seq, tmo);
        if (frame.type !== FRAME_INFO || frame.payload.length < 9) {
          throw new Error(`Unexpected reply 0x${frame.type.toString(16)} to HELLO`);
        }
        const dv = new DataView(
          frame.payload.buffer,
          frame.payload.byteOffset,
          frame.payload.byteLength,
        );
        const caps = dv.getUint32(5, true);
        this.lastCaps = caps;
        return {
          version: dv.getUint8(0),
          maxControl: dv.getUint16(1, true),
          maxData: dv.getUint16(3, true),
          caps,
          supportsEnvelope: (caps & CAP_ENVELOPE) !== 0,
          supportsDmm: (caps & CAP_DMM) !== 0,
          supportsGenWave: (caps & CAP_GEN_WAVE) !== 0,
          supportsFlashBackup: (caps & CAP_FLASH) !== 0,
          supportsControl: (caps & CAP_CONTROL) !== 0,
          supportsWindow: (caps & CAP_WINDOW) !== 0,
        };
      } catch (err) {
        if (i === attempts - 1) throw err;
      }
    }
    throw new Error("HELLO failed");
  }

  async hello(attempts = 3, timeoutMs?: number): Promise<ScopeInfo> {
    return this.runFramed(() => this.sendHelloInFramed(attempts, timeoutMs));
  }

  /**
   * Perform an in-place ZeeTweak 5.x baud switch (SET_BAUD -> local CH340 switch
   * -> HELLO confirmation within 1.0 s window, with automatic fallback).
   */
  async negotiateBaud(
    targetBaud: number,
  ): Promise<{ baud: number; switched: boolean; info?: ScopeInfo }> {
    const oldBaud = this.transport.baudRate;
    if (targetBaud === oldBaud) {
      return { baud: oldBaud, switched: false };
    }

    this.onLog?.(`In-place baud switch: ${oldBaud} -> ${targetBaud}...`, "info");

    const status = await this.runFramed(async () => {
      const seq = this.nextSeq();
      const payload = new Uint8Array(4);
      new DataView(payload.buffer).setUint32(0, targetBaud, true);
      await this.sendFrame(FRAME_SET_BAUD, seq, payload);
      const reply = await this.waitReply(seq, wireTimeoutMs(oldBaud));
      if (reply.type !== FRAME_BAUD_STATUS || reply.payload.length < 1) {
        throw new Error(`Unexpected reply 0x${reply.type.toString(16)} to SET_BAUD`);
      }
      return reply.payload[0] ?? 10;
    });

    if (status === FRAME_BAD_RATE) {
      this.onLog?.(`Scope refused ${targetBaud} baud (BAD_RATE).`, "warn");
      return { baud: oldBaud, switched: false };
    }
    if (status !== FRAME_OK) {
      throw new ScopeProtocolError(status, FRAME_SET_BAUD);
    }

    const divisor = await this.transport.setBaud(targetBaud);
    this.onLog?.(
      this.transport.transportKind === "webserial"
        ? `Web Serial reopened at ${targetBaud} baud. Probing HELLO...`
        : `CH340 switched in-place to ${targetBaud} (0x${divisor.val.toString(16).padStart(4, "0")}). Probing HELLO...`,
      "info",
    );

    let confirmed: ScopeInfo | null = null;
    for (const delayMs of [80, 200, 250]) {
      await sleep(delayMs);
      try {
        confirmed = await this.hello(1, 250);
        break;
      } catch {
        // Retry inside the 1.0s confirmation window
      }
    }

    if (confirmed) {
      this.onLog?.(
        `Confirmed HELLO at ${targetBaud} baud (proto v${confirmed.version}).`,
        "ok",
      );
      return { baud: targetBaud, switched: true, info: confirmed };
    }

    this.onLog?.(`No HELLO at ${targetBaud}; reverting CH340 to ${oldBaud}...`, "warn");
    await sleep(800);
    await this.transport.setBaud(oldBaud);
    const recovered = await this.hello(2, 400);
    this.onLog?.(`Recovered link at ${oldBaud} baud.`, "ok");
    return { baud: oldBaud, switched: false, info: recovered };
  }

  /**
   * Probe candidate baud rates in-place to find an already-configured scope.
   */
  async autoDetectBaud(
    rates: readonly number[] = AUTO_BAUD_PROBE_ORDER,
    onProbe?: (rate: number) => void,
    probeTimeoutMs = 220,
  ): Promise<{ baud: number; info: ScopeInfo }> {
    for (const rate of rates) {
      onProbe?.(rate);
      await this.transport.setBaud(rate);
      await sleep(25);
      try {
        const info = await this.hello(1, probeTimeoutMs);
        return { baud: rate, info };
      } catch {
        // Try next rate
      }
    }
    throw new Error("No HELLO reply at any tested baud rate (is the scope on ZeeTweak 5.x?)");
  }

  /**
   * Auto-detect the scope's current baud rate on connect and upgrade in-place
   * to `preferredBaud` if ZeeTweak 5.x is detected. Falls back cleanly to
   * 115200 baud for stock firmware (passive capture mode).
   */
  async syncAndUpgradeBaud(
    preferredBaud: number,
    onProbe?: (rate: number) => void,
    probeTimeoutMs = 200,
  ): Promise<{ detected: boolean; baud: number; info: ScopeInfo | null }> {
    // Check boot default (115200) and preferred baud first for fastest connect
    const probeOrder: number[] = [];
    for (const r of [115200, preferredBaud, ...AUTO_BAUD_PROBE_ORDER]) {
      if (!probeOrder.includes(r)) probeOrder.push(r);
    }

    let found: { baud: number; info: ScopeInfo } | null = null;
    try {
      found = await this.autoDetectBaud(probeOrder, onProbe, probeTimeoutMs);
    } catch {
      // Stock firmware or disconnected protocol: restore 115200 for passive capture
      await this.transport.setBaud(115200);
      return { detected: false, baud: 115200, info: null };
    }

    if (found.baud === preferredBaud) {
      return { detected: true, baud: found.baud, info: found.info };
    }

    try {
      const res = await this.negotiateBaud(preferredBaud);
      return {
        detected: true,
        baud: res.baud,
        info: res.info ?? found.info,
      };
    } catch {
      return { detected: true, baud: this.transport.baudRate, info: found.info };
    }
  }

  async fetchContainer(
    reqType: number,
    beginType: number,
    expectedKind: number,
    options: FetchOptions = {},
  ): Promise<TransferResult> {
    const reqTimeoutMs = options.reqTimeoutMs ?? 3000;
    const reqPayload = options.reqPayload ?? new Uint8Array(0);

    return this.runFramed(async () => {
      const t0 = performance.now();
      let begin: ParsedFrame | null = null;
      let reqSeq = 0;

      for (let busyTry = 0; busyTry < 3; busyTry++) {
        reqSeq = this.nextSeq();
        let lastErr: Error | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          await this.sendFrame(reqType, reqSeq, reqPayload);
          try {
            begin = await this.waitReply(reqSeq, reqTimeoutMs);
            lastErr = null;
            break;
          } catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            lastErr = error;
            if (error instanceof ScopeProtocolError && error.code === FRAME_BUSY) {
              break;
            }
          }
        }
        if (!lastErr) break;
        if (
          lastErr instanceof ScopeProtocolError &&
          lastErr.code === FRAME_BUSY &&
          busyTry < 2
        ) {
          await this.sendFrame(FRAME_ABORT, this.nextSeq(), new Uint8Array(2));
          await sleep(100);
          continue;
        }
        throw lastErr;
      }

      if (!begin || begin.type !== beginType || begin.payload.length < 10) {
        throw new Error(
          `Unexpected BEGIN type 0x${begin ? begin.type.toString(16) : "none"}`,
        );
      }

      const dv = new DataView(
        begin.payload.buffer,
        begin.payload.byteOffset,
        begin.payload.byteLength,
      );
      const status = dv.getUint8(0);
      const xid = dv.getUint16(1, true);
      const kind = dv.getUint8(3);
      const frameSize = dv.getUint16(4, true);
      const total = dv.getUint32(6, true);

      if (status !== FRAME_OK) {
        throw new ScopeProtocolError(status, reqType, `BEGIN status ${statusName(status)}`);
      }
      if (xid !== reqSeq) {
        throw new Error(`BEGIN xid ${xid} != seq ${reqSeq}`);
      }
      if (kind !== expectedKind) {
        throw new Error(`BEGIN kind ${kind} != ${expectedKind}`);
      }
      if (frameSize <= 0 || frameSize > FRAME_MAX_DATA) {
        throw new Error(`Invalid BEGIN frame size ${frameSize}`);
      }

      const windowSize =
        (this.lastCaps & CAP_WINDOW) !== 0 ? this.ackWindow : 1;

      const ackPayload = (
        nextExpected: number,
        code: number,
        includeWindow = false,
      ): Uint8Array => {
        const useWindow = includeWindow && windowSize > 1;
        const buf = new Uint8Array(useWindow ? 6 : 5);
        const view = new DataView(buf.buffer);
        view.setUint16(0, xid, true);
        view.setUint16(2, nextExpected & 0xffff, true);
        view.setUint8(4, code & 0xff);
        if (useWindow) {
          view.setUint8(5, windowSize & 0xff);
        }
        return buf;
      };

      await this.sendFrame(FRAME_DATA_ACK, xid, ackPayload(0, FRAME_OK, true));

      const chunks: Uint8Array[] = [];
      let received = 0;
      let expected = 0;
      let crcRetries = 0;
      let duplicates = 0;
      let outOfOrder = 0;
      let stallRetries = 0;
      let nakSentForSeq = -1;

      while (received < total) {
        const hidden = this.isPageHidden();
        const tAck = ackTimeoutMs(this.transport.baudRate, frameSize, stallRetries, hidden);
        const tMidIdle = midFrameIdleTimeoutMs(this.transport.baudRate, stallRetries, hidden);
        let frame: ParsedFrame;
        try {
          frame = await this.waitFrame(tAck, true, tMidIdle);
        } catch (err) {
          if (stallRetries < MAX_STALL_RETRIES) {
            stallRetries++;
            crcRetries++;
            this.parser.reset();
            nakSentForSeq = expected;
            await this.sendFrame(
              FRAME_DATA_ACK,
              expected,
              ackPayload(expected, FRAME_CRC_ERROR),
            );
            continue;
          }
          const abortBuf = new Uint8Array(2);
          new DataView(abortBuf.buffer).setUint16(0, xid, true);
          await this.sendFrame(FRAME_ABORT, this.nextSeq(), abortBuf).catch(() => undefined);
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(
            `${msg} (after ${received}/${total} B, expected seq ${expected}, buffered ${this.parser.bufferedBytes} B)`,
          );
        }

        if (frame.type === FRAME_ERROR) {
          const code = frame.payload.length >= 1 ? (frame.payload[0] ?? 10) : 10;
          throw new ScopeProtocolError(
            code,
            reqType,
            `Scope aborted transfer: ${statusName(code)}`,
          );
        }

        if (!frame.crcOk) {
          crcRetries++;
          if (windowSize === 1 || nakSentForSeq !== expected) {
            nakSentForSeq = expected;
            await this.sendFrame(
              FRAME_DATA_ACK,
              expected,
              ackPayload(expected, FRAME_CRC_ERROR),
            );
          }
          continue;
        }

        if (
          (frame.type === beginType ||
            frame.type === FRAME_LCD_SHOT_BEGIN ||
            frame.type === FRAME_FPGA_CAPTURE_BEGIN ||
            frame.type === FRAME_ENVELOPE_BEGIN ||
            frame.type === FRAME_PERSIST_BEGIN) &&
          frame.seq === xid
        ) {
          await this.sendFrame(FRAME_DATA_ACK, xid, ackPayload(0, FRAME_OK, true));
          continue;
        }

        if (frame.type !== FRAME_DATA) continue;

        if (frame.seq === expected) {
          if (
            frame.payload.length === 0 ||
            frame.payload.length > frameSize ||
            received + frame.payload.length > total
          ) {
            throw new Error(
              `Invalid DATA frame ${expected} length ${frame.payload.length} (${received}/${total} B)`,
            );
          }
          chunks.push(frame.payload);
          received += frame.payload.length;
          expected++;
          stallRetries = 0;
          nakSentForSeq = -1;
          options.onProgress?.(received, total);
          const ack = ackPayload(expected, FRAME_OK);
          if (received === total && reqType === FRAME_FPGA_CAPTURE && this.onLog) {
            const write = packFrame(FRAME_DATA_ACK, frame.seq, ack);
            const ackStartedAt = performance.now();
            let usbResult: UsbWriteResult | undefined;
            let writeFailure: "cancelled" | "rejected" | undefined;
            try {
              await this.transport.write(write, (result) => { usbResult = result; });
            } catch (error) {
              writeFailure = error instanceof Error && error.name === "AbortError" ? "cancelled" : "rejected";
              throw error;
            } finally {
              if (!this.disposed) {
                this.fpgaTransferTrace?.dispose();
                this.fpgaTransferTrace = new FpgaTransferTrace({
                  startedAt: t0, xid, total, windowSize,
                  finalData: packFrame(FRAME_DATA, frame.seq, frame.payload),
                  finalSeq: frame.seq, ackStartedAt, ackFinishedAt: performance.now(), ackBytes: write.length, usbResult,
                }, this.transport, this.onLog, () => this.activeMode === "passive",
                options.logFpgaCompletion ?? false, writeFailure, () => { this.fpgaTransferTrace = undefined; });
              }
            }
          } else {
            await this.sendFrame(FRAME_DATA_ACK, frame.seq, ack);
          }
        } else if (frame.seq < expected) {
          duplicates++;
          await this.sendFrame(FRAME_DATA_ACK, frame.seq, ackPayload(expected, FRAME_OK));
        } else {
          outOfOrder++;
          if (windowSize === 1 || nakSentForSeq !== expected) {
            nakSentForSeq = expected;
            await this.sendFrame(
              FRAME_DATA_ACK,
              expected,
              ackPayload(expected, FRAME_OUT_OF_ORDER),
            );
          }
        }
      }

      return {
        data: concatBytes(chunks),
        frames: expected,
        crcRetries,
        duplicates,
        outOfOrder,
        elapsedMs: performance.now() - t0,
      };
    });
  }

  captureLcdScreenshot(onProgress?: (received: number, total: number) => void): Promise<TransferResult> {
    return this.fetchContainer(
      FRAME_LCD_SCREENSHOT,
      FRAME_LCD_SHOT_BEGIN,
      FRAME_CONTAINER_LCD_SCREENSHOT,
      { reqTimeoutMs: 2500, onProgress },
    );
  }

  captureFpgaWaveform(
    options: Pick<FetchOptions, "onProgress" | "logFpgaCompletion"> | FetchOptions["onProgress"] = {},
  ): Promise<TransferResult> {
    const fetchOptions = typeof options === "function" ? { onProgress: options } : options;
    return this.fetchContainer(
      FRAME_FPGA_CAPTURE,
      FRAME_FPGA_CAPTURE_BEGIN,
      FRAME_CONTAINER_FPGA_CAPTURE,
      { reqTimeoutMs: 5000, ...fetchOptions },
    );
  }

  captureEnvelope(onProgress?: (received: number, total: number) => void): Promise<TransferResult> {
    return this.fetchContainer(
      FRAME_ENVELOPE,
      FRAME_ENVELOPE_BEGIN,
      FRAME_CONTAINER_ENVELOPE,
      { reqTimeoutMs: 1500, onProgress },
    );
  }

  readDmm(timeoutMs?: number): Promise<FramedDmmResult> {
    return this.runFramed(async () => {
      const t0 = performance.now();
      const tmo = timeoutMs ?? wireTimeoutMs(this.transport.baudRate);
      const seq = this.nextSeq();
      await this.sendFrame(FRAME_DMM_READ, seq);
      const reply = await this.waitReply(seq, tmo);
      if (reply.type !== FRAME_DMM_DATA || reply.payload.length < 16) {
        throw new Error(
          `Unexpected reply 0x${reply.type.toString(16)} (${reply.payload.length} B) to DMM_READ`,
        );
      }
      const flags = reply.payload[0] ?? 0;
      const modeIndex = reply.payload[1] ?? 0;
      const packet = reply.payload.slice(2, 16);
      const valid = (flags & DMM_FLAG_VALID) !== 0;
      const enabled = (flags & DMM_FLAG_ENABLED) !== 0;
      const fullscreen = (flags & DMM_FLAG_FULLSCREEN) !== 0;
      const reading = valid ? parseFs9922Packet(packet, Date.now(), 0) : null;
      return {
        flags,
        valid,
        enabled,
        fullscreen,
        modeIndex,
        packet,
        reading,
        elapsedMs: performance.now() - t0,
      };
    });
  }

  private async sendGenWaveCmdInFramed(
    offset: number,
    flags: number,
    samples: Uint8Array,
    timeoutMs?: number,
  ): Promise<Omit<GenWaveStatus, "elapsedMs">> {
    const tmo = timeoutMs ?? wireTimeoutMs(this.transport.baudRate);
    const payload = new Uint8Array(2 + samples.length);
    payload[0] = offset & 0xff;
    payload[1] = flags & 0xff;
    if (samples.length > 0) {
      payload.set(samples, 2);
    }

    const seq = this.nextSeq();
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.sendFrame(FRAME_SET_GEN_WAVE, seq, payload);
      try {
        const reply = await this.waitReply(seq, tmo);
        if (reply.type !== FRAME_GEN_WAVE_STATUS || reply.payload.length < GEN_WAVE_STATUS_LEN) {
          throw new Error(
            `Unexpected reply 0x${reply.type.toString(16)} (${reply.payload.length} B) to SET_GEN_WAVE`,
          );
        }
        const dv = new DataView(
          reply.payload.buffer,
          reply.payload.byteOffset,
          reply.payload.byteLength,
        );
        const status = dv.getUint8(0);
        if (status !== FRAME_OK) {
          throw new ScopeProtocolError(status, FRAME_SET_GEN_WAVE);
        }
        const stFlags = dv.getUint8(1);
        const waveformIndex = dv.getUint8(2);
        const freqTenthHz = dv.getUint32(4, true);
        return {
          status,
          flags: stFlags,
          enabled: (stFlags & GEN_STATUS_ENABLED) !== 0,
          customActive: (stFlags & GEN_STATUS_CUSTOM) !== 0,
          waveformIndex,
          freqHz: freqTenthHz / 10,
        };
      } catch (err) {
        if (err instanceof ScopeProtocolError || attempt === 2) {
          throw err;
        }
      }
    }
    throw new Error("SET_GEN_WAVE failed");
  }

  /**
   * Query the scope's live signal generator state via a 0-sample 0x14 frame.
   */
  queryGenWaveStatus(timeoutMs?: number): Promise<GenWaveStatus> {
    return this.runFramed(async () => {
      const t0 = performance.now();
      const res = await this.sendGenWaveCmdInFramed(0, 0, new Uint8Array(0), timeoutMs);
      return { ...res, elapsedMs: performance.now() - t0 };
    });
  }

  /**
   * Upload a 256-byte (0..255) arbitrary waveform table directly to RAM/FPGA
   * using 16-byte chunks (28 B wire frames <= 32 B W806 UART0 RX FIFO).
   */
  uploadGenWave(
    samples: Uint8Array,
    options: UploadGenWaveOptions = {},
  ): Promise<GenWaveStatus> {
    if (samples.length !== GEN_WAVE_TABLE_LEN) {
      throw new RangeError(
        `Arbitrary waveform table must be ${GEN_WAVE_TABLE_LEN} bytes, got ${samples.length}`,
      );
    }
    if (options.enable && options.disable) {
      throw new RangeError("Cannot combine enable and disable flags");
    }

    let commitFlags = GEN_WAVE_FLAG_COMMIT;
    if (options.enable) commitFlags |= GEN_WAVE_FLAG_ENABLE;
    if (options.disable) commitFlags |= GEN_WAVE_FLAG_DISABLE;
    if (options.raw) commitFlags |= GEN_WAVE_FLAG_RAW;

    return this.runFramed(async () => {
      const t0 = performance.now();
      let last: Omit<GenWaveStatus, "elapsedMs"> | null = null;
      for (let off = 0; off < GEN_WAVE_TABLE_LEN; off += GEN_WAVE_CHUNK_LEN) {
        const end = Math.min(GEN_WAVE_TABLE_LEN, off + GEN_WAVE_CHUNK_LEN);
        const chunk = samples.subarray(off, end);
        const isLast = end >= GEN_WAVE_TABLE_LEN;
        last = await this.sendGenWaveCmdInFramed(
          off,
          isLast ? commitFlags : 0,
          chunk,
          options.timeoutMs,
        );
        options.onProgress?.(end, GEN_WAVE_TABLE_LEN);
      }
      if (!last) {
        throw new Error("No chunks uploaded");
      }
      return { ...last, elapsedMs: performance.now() - t0 };
    });
  }

  /**
   * Enable or disable the scope's signal generator output without changing the table.
   */
  setGenWaveOutput(enabled: boolean, timeoutMs?: number): Promise<GenWaveStatus> {
    return this.runFramed(async () => {
      const t0 = performance.now();
      const flags = enabled ? GEN_WAVE_FLAG_ENABLE : GEN_WAVE_FLAG_DISABLE;
      const res = await this.sendGenWaveCmdInFramed(0, flags, new Uint8Array(0), timeoutMs);
      return { ...res, elapsedMs: performance.now() - t0 };
    });
  }

  /**
   * Restore the scope's currently selected built-in signal generator waveform.
   */
  restoreBuiltinGenWave(
    options: { enable?: boolean; disable?: boolean; timeoutMs?: number } = {},
  ): Promise<GenWaveStatus> {
    let flags = GEN_WAVE_FLAG_RESTORE;
    if (options.enable) flags |= GEN_WAVE_FLAG_ENABLE;
    if (options.disable) flags |= GEN_WAVE_FLAG_DISABLE;
    return this.runFramed(async () => {
      const t0 = performance.now();
      const res = await this.sendGenWaveCmdInFramed(0, flags, new Uint8Array(0), options.timeoutMs);
      return { ...res, elapsedMs: performance.now() - t0 };
    });
  }

  private async sendScopeCtrlInFramed(
    payload: Uint8Array,
    timeoutMs?: number,
  ): Promise<ScopeControlState> {
    const t0 = performance.now();
    const tmo = timeoutMs ?? wireTimeoutMs(this.transport.baudRate);
    const seq = this.nextSeq();
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.sendFrame(FRAME_SCOPE_CTRL, seq, payload);
      try {
        const reply = await this.waitReply(seq, tmo);
        if (reply.type !== FRAME_SCOPE_STATE || reply.payload.length < SCOPE_STATE_LEN) {
          throw new Error(
            `Unexpected reply 0x${reply.type.toString(16)} (${reply.payload.length} B) to SCOPE_CTRL`,
          );
        }
        const dv = new DataView(
          reply.payload.buffer,
          reply.payload.byteOffset,
          reply.payload.byteLength,
        );
        const status = dv.getUint8(0);
        if (status !== FRAME_OK) {
          throw new ScopeProtocolError(status, FRAME_SCOPE_CTRL);
        }
        const systemState = dv.getUint8(1);
        const rawRun = dv.getUint8(2);
        const runState: 0 | 1 | 2 = rawRun === 0 ? 0 : rawRun === 2 ? 2 : 1;
        const flags = dv.getUint8(3);
        const timebaseIndex = dv.getUint8(4);
        const ch1VdivIndex = dv.getUint8(5);
        const ch1Mode = dv.getUint8(6);
        const ch2VdivIndex = dv.getUint8(7);
        const ch2Mode = dv.getUint8(8);
        const trigFlags = dv.getUint8(9);
        const trigLevelAdc = dv.getUint8(10);
        const siggenPattern = dv.getUint8(11);
        const ch1VertOffsetPx = dv.getInt16(12, true);
        const ch2VertOffsetPx = dv.getInt16(14, true);
        const trigLevelPx = dv.getInt16(16, true);
        const siggenDutyPermille = dv.getUint16(18, true);
        const siggenFreqTenthHz = dv.getUint32(20, true);
        const trigOffsetUv = dv.getInt32(24, true);

        const clampProbe = (v: number): 0 | 1 | 2 => (v === 1 ? 1 : v === 2 ? 2 : 0);

        return {
          systemState,
          runState,
          ch2Enabled: (flags & SCOPE_ST_FLAG_CH2) !== 0,
          trigManual: (flags & SCOPE_ST_FLAG_TRIG_MANUAL) !== 0,
          rollActive: (flags & SCOPE_ST_FLAG_ROLL) !== 0,
          zoomActive: (flags & SCOPE_ST_FLAG_ZOOM) !== 0,
          menuOpen: (flags & SCOPE_ST_FLAG_MENU_OPEN) !== 0,
          timebaseIndex,
          ch1: {
            vdivIndex: ch1VdivIndex,
            coupling: (ch1Mode & 0x01) !== 0 ? 1 : 0,
            probeMode: clampProbe((ch1Mode >> 1) & 0x03),
            bw20M: (flags & SCOPE_ST_FLAG_CH1_BW20M) !== 0,
            vertOffsetPx: ch1VertOffsetPx,
          },
          ch2: {
            vdivIndex: ch2VdivIndex,
            coupling: (ch2Mode & 0x01) !== 0 ? 1 : 0,
            probeMode: clampProbe((ch2Mode >> 1) & 0x03),
            bw20M: (flags & SCOPE_ST_FLAG_CH2_BW20M) !== 0,
            vertOffsetPx: ch2VertOffsetPx,
          },
          trigger: {
            source: (trigFlags & SCOPE_ST_TRIG_SRC_CH2) !== 0 ? 1 : 0,
            mode: (trigFlags & SCOPE_ST_TRIG_MODE_NORM) !== 0 ? 1 : 0,
            edge: (trigFlags & SCOPE_ST_TRIG_EDGE_FALL) !== 0 ? 1 : 0,
            levelAdc: trigLevelAdc,
            levelPx: trigLevelPx,
            offsetUv: trigOffsetUv,
          },
          siggen: {
            enabled: (flags & SCOPE_ST_FLAG_SIGGEN_EN) !== 0,
            customActive: (trigFlags & SCOPE_ST_SIGGEN_CUSTOM) !== 0,
            pattern: siggenPattern,
            dutyPermille: siggenDutyPermille,
            freqHz: siggenFreqTenthHz / 10,
          },
          elapsedMs: performance.now() - t0,
        };
      } catch (err) {
        if (err instanceof ScopeProtocolError || attempt === 1) {
          throw err;
        }
      }
    }
    throw new Error("SCOPE_CTRL failed");
  }

  queryScopeState(timeoutMs?: number): Promise<ScopeControlState> {
    return this.runFramed(() =>
      this.sendScopeCtrlInFramed(new Uint8Array([SCOPE_OP_QUERY]), timeoutMs),
    );
  }

  setScopeTimebase(index: number, timeoutMs?: number): Promise<ScopeControlState> {
    return this.runFramed(() =>
      this.sendScopeCtrlInFramed(new Uint8Array([SCOPE_OP_SET_TIMEBASE, index & 0xff]), timeoutMs),
    );
  }

  setScopeVdiv(channel: 0 | 1, index: number, timeoutMs?: number): Promise<ScopeControlState> {
    return this.runFramed(() =>
      this.sendScopeCtrlInFramed(
        new Uint8Array([SCOPE_OP_SET_VDIV, channel, index & 0xff]),
        timeoutMs,
      ),
    );
  }

  setScopeChannel(
    channel: 0 | 1,
    opts: SetChannelOptions,
    timeoutMs?: number,
  ): Promise<ScopeControlState> {
    let mask = 0;
    let vals = 0;
    if (opts.enable !== undefined) {
      mask |= SCOPE_CH_MASK_ENABLE;
      if (opts.enable) vals |= 0x01;
    }
    if (opts.coupling !== undefined) {
      mask |= SCOPE_CH_MASK_COUPLING;
      if (opts.coupling === 1) vals |= 0x02;
    }
    if (opts.probeMode !== undefined) {
      mask |= SCOPE_CH_MASK_PROBE;
      vals |= (opts.probeMode & 0x03) << 2;
    }
    if (opts.bw20M !== undefined) {
      mask |= SCOPE_CH_MASK_BW20M;
      if (opts.bw20M) vals |= 0x10;
    }
    return this.runFramed(() =>
      this.sendScopeCtrlInFramed(
        new Uint8Array([SCOPE_OP_SET_CHANNEL, channel, mask, vals]),
        timeoutMs,
      ),
    );
  }

  setScopeVertOffset(
    channel: 0 | 1,
    px: number,
    timeoutMs?: number,
  ): Promise<ScopeControlState> {
    const buf = new Uint8Array(4);
    const dv = new DataView(buf.buffer);
    dv.setUint8(0, SCOPE_OP_SET_VERT_OFFSET);
    dv.setUint8(1, channel);
    dv.setInt16(2, Math.round(px), true);
    return this.runFramed(() => this.sendScopeCtrlInFramed(buf, timeoutMs));
  }

  setScopeTrigger(opts: SetTriggerOptions, timeoutMs?: number): Promise<ScopeControlState> {
    let mask = 0;
    if (opts.source !== undefined) mask |= SCOPE_TRIG_MASK_SOURCE;
    if (opts.mode !== undefined) mask |= SCOPE_TRIG_MASK_MODE;
    if (opts.edge !== undefined) mask |= SCOPE_TRIG_MASK_EDGE;
    if (opts.levelManual !== undefined) mask |= SCOPE_TRIG_MASK_LEVELMODE;
    const buf = new Uint8Array([
      SCOPE_OP_SET_TRIGGER,
      mask,
      opts.source ?? 0,
      opts.mode ?? 0,
      opts.edge ?? 0,
      opts.levelManual ? 1 : 0,
    ]);
    return this.runFramed(() => this.sendScopeCtrlInFramed(buf, timeoutMs));
  }

  setScopeTriggerLevel(
    value: number,
    unit: "pixels" | "uV" = "pixels",
    timeoutMs?: number,
  ): Promise<ScopeControlState> {
    const buf = new Uint8Array(6);
    const dv = new DataView(buf.buffer);
    dv.setUint8(0, SCOPE_OP_SET_TRIG_LEVEL);
    dv.setUint8(1, unit === "uV" ? SCOPE_TRIG_LVL_UV : SCOPE_TRIG_LVL_PIXELS);
    dv.setInt32(2, Math.round(value), true);
    return this.runFramed(() => this.sendScopeCtrlInFramed(buf, timeoutMs));
  }

  setScopeRunState(state: 0 | 1 | 2, timeoutMs?: number): Promise<ScopeControlState> {
    return this.runFramed(() =>
      this.sendScopeCtrlInFramed(new Uint8Array([SCOPE_OP_SET_RUN_STATE, state]), timeoutMs),
    );
  }

  runScopeAction(actionId: number, timeoutMs?: number): Promise<ScopeControlState> {
    return this.runFramed(() =>
      this.sendScopeCtrlInFramed(new Uint8Array([SCOPE_OP_ACTION, actionId & 0xff]), timeoutMs),
    );
  }

  setScopeSiggen(opts: SetSiggenOptions, timeoutMs?: number): Promise<ScopeControlState> {
    let mask = 0;
    if (opts.enable !== undefined) mask |= SCOPE_SG_MASK_ENABLE;
    if (opts.pattern !== undefined) mask |= SCOPE_SG_MASK_PATTERN;
    if (opts.dutyPermille !== undefined) mask |= SCOPE_SG_MASK_DUTY;
    if (opts.freqHz !== undefined) mask |= SCOPE_SG_MASK_FREQ;
    const buf = new Uint8Array(10);
    const dv = new DataView(buf.buffer);
    dv.setUint8(0, SCOPE_OP_SET_SIGGEN);
    dv.setUint8(1, mask);
    dv.setUint8(2, opts.enable ? 1 : 0);
    dv.setUint8(3, (opts.pattern ?? 0) & 0xff);
    dv.setUint16(4, Math.round(opts.dutyPermille ?? 500), true);
    dv.setUint32(6, Math.max(1, Math.round((opts.freqHz ?? 1000) * 10)) >>> 0, true);
    return this.runFramed(() => this.sendScopeCtrlInFramed(buf, timeoutMs));
  }

  readPersistFlash(
    addr = PERSIST_BASE,
    length = PERSIST_LIMIT - addr,
    onProgress?: (received: number, total: number) => void,
  ): Promise<TransferResult> {
    const inPersist = addr >= PERSIST_BASE && addr < PERSIST_LIMIT;
    const inFpga0 = addr >= FPGA_SLOT0_BASE && addr < FPGA_SLOT0_LIMIT;
    if (!inPersist && !inFpga0) {
      throw new RangeError(
        `Address 0x${addr.toString(16)} outside persistent/FPGA0 windows 0x${FPGA_SLOT0_BASE.toString(16)}-0x${(PERSIST_LIMIT - 1).toString(16)}`,
      );
    }
    const windowLimit = inFpga0 ? FPGA_SLOT0_LIMIT : PERSIST_LIMIT;
    if (length < 1 || addr + length > windowLimit) {
      throw new RangeError(
        `Length ${length} from 0x${addr.toString(16)} exceeds window limit 0x${windowLimit.toString(16)}`,
      );
    }
    const payload = new Uint8Array(8);
    const dv = new DataView(payload.buffer);
    dv.setUint32(0, addr >>> 0, true);
    dv.setUint32(4, length >>> 0, true);
    return this.fetchContainer(
      FRAME_PERSIST,
      FRAME_PERSIST_BEGIN,
      FRAME_CONTAINER_FLASH,
      { reqTimeoutMs: 5000, reqPayload: payload, onProgress },
    );
  }
}
