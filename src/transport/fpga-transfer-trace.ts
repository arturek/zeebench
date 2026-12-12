import { bytesEqual } from "../protocol/bytes.ts";
import {
  FRAME_ABORTED,
  FRAME_BUSY,
  FRAME_ERROR,
  FRAME_FPGA_CAPTURE,
  FRAME_OK,
  FRAME_SYNC_0,
  FRAME_SYNC_1,
  FRAME_VERSION,
  FrameParser,
  statusName,
  type ParsedFrame,
} from "../protocol/frame.ts";
import type { ByteTransport, UsbWriteResult } from "./ch340.ts";

const LATE_RX_MS = 4000;
const MAX_RX_COMPLETIONS = 12;
const MAX_INSPECTED_BYTES = 4096;
const ERROR_FRAME_BYTES = 14;

export interface FpgaTransferCompletion {
  startedAt: number;
  xid: number;
  total: number;
  windowSize: number;
  finalData: Uint8Array;
  finalSeq: number;
  ackStartedAt: number;
  ackFinishedAt: number;
  ackBytes: number;
  usbResult?: UsbWriteResult;
}

export class FpgaTransferTrace {
  private readonly completionLine: string;
  private readonly rx: string[] = [];
  private rxCount = 0;
  private loggedDuplicate = false;
  private loggedError = false;
  private loggedBaudProbe = false;
  private stopObserve?: () => void;
  private expiry?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly completion: FpgaTransferCompletion,
    transport: ByteTransport,
    private readonly log: (message: string, level: "info" | "warn", fpgaTransferAnomaly?: true) => void,
    isPassive: () => boolean,
    logCompletion: boolean,
    writeFailure: "cancelled" | "rejected" | undefined,
    onExpire: () => void,
  ) {
    const { xid, total, windowSize, finalData, finalSeq, ackStartedAt, ackFinishedAt, ackBytes, usbResult } = completion;
    const crc = new DataView(finalData.buffer, finalData.byteOffset).getUint16(finalData.length - 2, true);
    const write = usbResult ? `USB ${usbResult.status} ${usbResult.bytesWritten}/${ackBytes} B` : `requested ${ackBytes} B`;
    const short = usbResult?.status === "ok" && usbResult.bytesWritten < ackBytes;
    this.completionLine = `FPGA 0x11 xid 0x${xid.toString(16).padStart(4, "0")} · ${total} B, window ${windowSize} · ` +
      `final DATA seq ${finalSeq}, ${finalData.length - 10} B, CRC 0x${crc.toString(16).padStart(4, "0")} · ` +
      `ACK next ${finalSeq + 1} status=OK at ${this.at(ackStartedAt)} ` +
      `(${(ackFinishedAt - ackStartedAt).toFixed(1)} ms, ${write}${short ? ", short write" : ""}${writeFailure ? ", write rejected" : ""})`;
    if (short || writeFailure) {
      this.logWarning(this.completionLine, Boolean(short) || writeFailure === "rejected");
    } else if (logCompletion) {
      log(this.completionLine, "info");
    }
    this.stopObserve = transport.onUsbReadResult?.((status, bytes) => {
      if (isPassive()) this.recordRx(`USB ${status}`, bytes);
    });
    this.expiry = setTimeout(() => {
      this.dispose();
      onExpire();
    }, LATE_RX_MS);
  }

  dispose(): void {
    this.stopObserve?.();
    this.stopObserve = undefined;
    if (this.expiry !== undefined) clearTimeout(this.expiry);
    this.expiry = undefined;
    this.rx.length = 0;
  }

  recordRx(status: string, bytes: number): void {
    if (this.expiry === undefined) return;
    this.rxCount++;
    if (this.rx.length < MAX_RX_COMPLETIONS) this.rx.push(`${this.at(performance.now())} ${status} ${bytes} B`);
  }

  observeFrame(frame: ParsedFrame): void {
    if (this.expiry === undefined || this.loggedError || !this.matchesError(frame)) return;
    this.loggedError = true;
    this.logWarning(
      `${this.completionLine} · framed ${statusName(frame.payload[0]!)} at ${this.at(performance.now())}`,
      this.isAnomalousError(frame),
    );
  }

  observeDmmBaudProbe(previousBaud: number, probeBaud: number): void {
    if (this.expiry === undefined || this.loggedBaudProbe) return;
    this.loggedBaudProbe = true;
    this.logWarning(
      `${this.completionLine} · DMM baud probe ${previousBaud} → ${probeBaud} at ${this.at(performance.now())}`,
    );
  }

  inspectPendingPassive(chunks: readonly Uint8Array[], totalBytes: number): void {
    if (this.expiry === undefined || totalBytes === 0) return;
    const prefix = new Uint8Array(Math.min(totalBytes, MAX_INSPECTED_BYTES));
    let offset = 0;
    for (const chunk of chunks) {
      const part = chunk.subarray(0, prefix.length - offset);
      prefix.set(part, offset);
      offset += part.length;
      if (offset === prefix.length) break;
    }
    this.inspectPassive(prefix, " before buffer clear");
  }

  inspectPassive(payload: Uint8Array, context = ""): void {
    if (this.expiry === undefined) return;
    const { finalData } = this.completion;
    const bytes = payload.subarray(0, MAX_INSPECTED_BYTES);
    let duplicate = false;
    let tailBytes = 0;
    let error: ParsedFrame | undefined;
    for (let offset = 0; offset < bytes.length; offset++) {
      if (bytes[offset] !== FRAME_SYNC_0 || bytes[offset + 1] !== FRAME_SYNC_1) continue;
      if (bytes[offset + 3] === finalData[3] && bytesEqual(bytes.subarray(offset, offset + finalData.length), finalData)) {
        duplicate = true;
        offset += finalData.length - 1;
      } else if (bytes[offset + 3] === FRAME_ERROR && offset + ERROR_FRAME_BYTES <= bytes.length) {
        const parser = new FrameParser();
        parser.feed(bytes.subarray(offset, offset + ERROR_FRAME_BYTES));
        const frame = parser.pop();
        if (!frame || !this.matchesError(frame)) continue;
        error = frame;
        for (let length = Math.min(offset, finalData.length - 1); length >= 8; length--) {
          if (bytesEqual(bytes.subarray(offset - length, offset), finalData.subarray(-length))) {
            tailBytes = length;
            break;
          }
        }
      }
    }
    const events: string[] = [];
    const newDuplicate = duplicate && !this.loggedDuplicate;
    const newError = error && !this.loggedError ? error : undefined;
    if (newDuplicate) {
      this.loggedDuplicate = true;
      events.push("complete duplicate final DATA");
    }
    if (newError) {
      this.loggedError = true;
      if (tailBytes > 0 && !duplicate) events.push(`matching partial final DATA tail (${tailBytes}/${finalData.length} B)`);
      events.push(`matching ${statusName(newError.payload[0]!)}`);
    }
    if (events.length > 0) {
      const omitted = this.rxCount > this.rx.length ? `, +${this.rxCount - this.rx.length} more` : "";
      this.logWarning(
        `${this.completionLine} · passive ${events.join(", ")}${context} · RX [${this.rx.join(", ")}${omitted}]`,
        newDuplicate || (newError !== undefined && this.isAnomalousError(newError)),
      );
    }
    this.rx.length = 0;
    this.rxCount = 0;
  }

  private at(time: number): string {
    return `+${(time - this.completion.startedAt).toFixed(1)} ms`;
  }

  private logWarning(message: string, anomalous = true): void {
    if (anomalous) this.log(message, "warn", true);
    else this.log(message, "warn");
  }

  private isAnomalousError(frame: ParsedFrame): boolean {
    const status = frame.payload[0];
    return status !== FRAME_OK && status !== FRAME_BUSY && status !== FRAME_ABORTED;
  }

  private matchesError(frame: ParsedFrame): boolean {
    return frame.crcOk && frame.version === FRAME_VERSION && frame.type === FRAME_ERROR &&
      frame.seq === this.completion.xid && frame.payload.length === 4 && frame.payload[1] === FRAME_FPGA_CAPTURE;
  }
}
