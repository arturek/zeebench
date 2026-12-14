import { describe, expect, it, vi } from "vitest";
import { FS9922_BAUD_RATE, type DmmReading } from "../parsers/fs9922.ts";
import {
  ZWDUMP_ENC_RAW,
  ZWDUMP_FLAG_FULL,
  ZWDUMP_HEADER_LEN,
  ZWDUMP_MEAS_LEN,
  ZWDUMP_SETTINGS_LEN,
  ZWDUMP_STATE_LEN,
} from "../parsers/zwdump.ts";
import {
  ZWENV_COLUMNS,
  ZWENV_FLAG_CH2,
  ZWENV_HEADER_LEN,
  ZWENV_STATE_LEN,
  ZWENV_VERSION,
  parseZwEnv,
} from "../parsers/zwenv.ts";
import { crc32 } from "../protocol/crc.ts";
import {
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
  FRAME_ABORTED,
  FRAME_BAUD_STATUS,
  FRAME_BUSY,
  FRAME_CONTAINER_ENVELOPE,
  FRAME_CONTAINER_FPGA_CAPTURE,
  FRAME_CONTAINER_LCD_SCREENSHOT,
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
  FRAME_OK,
  FRAME_PERSIST,
  FRAME_PERSIST_BEGIN,
  FRAME_CONTAINER_FLASH,
  FRAME_SCOPE_CTRL,
  FRAME_SCOPE_STATE,
  FRAME_SET_BAUD,
  FRAME_SET_GEN_WAVE,
  FRAME_UNKNOWN_TYPE,
  GEN_STATUS_CUSTOM,
  GEN_STATUS_ENABLED,
  GEN_WAVE_FLAG_COMMIT,
  GEN_WAVE_FLAG_DISABLE,
  GEN_WAVE_FLAG_ENABLE,
  GEN_WAVE_FLAG_RAW,
  GEN_WAVE_FLAG_RESTORE,
  SCOPE_ACT_TRIG_50PCT,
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
  SCOPE_STATE_LEN,
  SCOPE_ST_FLAG_CH1_BW20M,
  SCOPE_ST_FLAG_CH2,
  SCOPE_ST_FLAG_SIGGEN_EN,
  SCOPE_ST_FLAG_TRIG_MANUAL,
  SCOPE_ST_SIGGEN_CUSTOM,
  SCOPE_ST_TRIG_EDGE_FALL,
  SCOPE_ST_TRIG_MODE_NORM,
  SCOPE_ST_TRIG_SRC_CH2,
  FrameParser,
  packFrame,
  type ParsedFrame,
} from "../protocol/frame.ts";
import { calcCh340Divisor, type Ch340Divisor } from "./ch340-math.ts";
import type { ByteTransport, UsbWriteResult } from "./ch340.ts";
import {
  FPGA_SLOT0_BASE,
  ScopeProtocolError,
  ZeeTweakLink,
  ackTimeoutMs,
  midFrameIdleTimeoutMs,
} from "./zeetweak-link.ts";

function buildTestZwEnv(opts: { ch2: boolean; tickMs: number }): Uint8Array {
  const waveBytes = ZWENV_COLUMNS * (opts.ch2 ? 4 : 2);
  const payload = new Uint8Array(waveBytes + ZWENV_STATE_LEN);
  payload.fill(100, 0, waveBytes);
  payload[waveBytes + 2] = opts.ch2 ? 1 : 0;
  const out = new Uint8Array(ZWENV_HEADER_LEN + payload.length);
  out.set(new TextEncoder().encode("ZWENV\0\0\0"), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, ZWENV_VERSION, true);
  dv.setUint32(12, opts.ch2 ? ZWENV_FLAG_CH2 : 0, true);
  dv.setUint32(16, ZWENV_COLUMNS, true);
  dv.setUint32(20, ZWENV_STATE_LEN, true);
  dv.setUint32(24, opts.tickMs, true);
  dv.setUint32(28, crc32(payload), true);
  out.set(payload, ZWENV_HEADER_LEN);
  return out;
}

class MockTransport implements ByteTransport {
  baudRate = 115200;
  readonly deviceLabel = "1a86:7523 (Mock)";
  readonly chipVersion = "35 00";
  isConnected = true;

  private readonly dataListeners = new Set<(chunk: Uint8Array) => void>();
  private readonly disconnectListeners = new Set<(reason?: string) => void>();
  private readonly txParser = new FrameParser();
  onHostFrame?: (frame: ParsedFrame) => void;
  usbBytesWritten?: number;

  async write(bytes: Uint8Array, onUsbResult?: (result: UsbWriteResult) => void): Promise<void> {
    if (this.usbBytesWritten !== undefined) {
      onUsbResult?.({ status: "ok", bytesWritten: this.usbBytesWritten });
    }
    this.txParser.feed(bytes);
    let f = this.txParser.pop();
    while (f) {
      this.onHostFrame?.(f);
      f = this.txParser.pop();
    }
  }

  async setBaud(baudRate: number): Promise<Ch340Divisor> {
    const d = calcCh340Divisor(baudRate);
    this.baudRate = baudRate;
    return d;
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

describe("FPGA transfer diagnostics", () => {
  const reportedPush = new Uint8Array([
    0x1e, 0x00, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x8c, 0x87,
    0xa5, 0x5a, 0x01, 0xff, 0xb2, 0x0e, 0x04, 0x00, 0x09, 0x11, 0xb2, 0x0e, 0x16, 0x1c,
  ]);
  const finalSeq = 30;
  const xid = 0x0eb2;

  function setup() {
    const transport = new MockTransport();
    transport.baudRate = 1500000;
    const log = vi.fn();
    const onPassiveData = vi.fn();
    const link = new ZeeTweakLink(transport, { pushIdleMs: 5, onLog: log, onPassiveData });
    vi.spyOn(link as unknown as { nextSeq(): number }, "nextSeq").mockReturnValue(xid);
    const acknowledgments: number[] = [];
    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_FPGA_CAPTURE) {
        const begin = new Uint8Array(10);
        const view = new DataView(begin.buffer);
        view.setUint16(1, frame.seq, true);
        view.setUint8(3, FRAME_CONTAINER_FPGA_CAPTURE);
        view.setUint16(4, 1024, true);
        view.setUint32(6, 30730, true);
        transport.emitRx(packFrame(FRAME_FPGA_CAPTURE_BEGIN, frame.seq, begin));
      } else if (frame.type === FRAME_DATA_ACK) {
        const view = new DataView(frame.payload.buffer, frame.payload.byteOffset);
        const next = view.getUint16(2, true);
        acknowledgments.push(next);
        if (next <= finalSeq) {
          transport.emitRx(packFrame(FRAME_DATA, next, new Uint8Array(next === finalSeq ? 10 : 1024)));
        }
      }
    };
    return { transport, link, log, onPassiveData, acknowledgments };
  }

  it("correlates the reported partial DATA tail and timeout without acknowledging passive bytes", async () => {
    const { link, transport, log, onPassiveData, acknowledgments } = setup();
    try {
      const capture = await link.captureFpgaWaveform({ logFpgaCompletion: true });
      expect(capture.frames).toBe(31);
      expect(capture.data).toHaveLength(30730);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("FPGA 0x11 xid 0x0eb2 · 30730 B, window 1 · final DATA seq 30, 10 B, CRC 0x878c"),
        "info",
      );
      transport.emitRx(reportedPush.subarray(0, 16));
      transport.emitRx(reportedPush.subarray(16));
      await vi.waitFor(() => expect(onPassiveData).toHaveBeenCalledWith(reportedPush));
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(/matching partial final DATA tail \(16\/20 B\), matching TIMEOUT.*stream 16 B.*stream 14 B/),
        "warn",
        true,
      );
      expect(acknowledgments).toEqual(Array.from({ length: 32 }, (_, i) => i));
    } finally {
      link.dispose();
    }
  });

  it("inspects pending passive evidence when another command clears the buffer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { link, transport, log, onPassiveData, acknowledgments } = setup();
    try {
      await link.captureFpgaWaveform();
      transport.emitRx(reportedPush.subarray(0, 20));
      transport.emitRx(reportedPush.subarray(20));
      transport.onHostFrame = (frame) => {
        expect(frame.type).toBe(FRAME_HELLO);
        const info = new Uint8Array(9);
        info[0] = 1;
        transport.emitRx(packFrame(FRAME_INFO, frame.seq, info));
      };
      expect((await link.hello(1)).version).toBe(1);
      await vi.advanceTimersByTimeAsync(10);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("matching partial final DATA tail (16/20 B), matching TIMEOUT before buffer clear"),
        "warn",
        true,
      );
      expect(onPassiveData).not.toHaveBeenCalled();
      expect(acknowledgments).toHaveLength(32);
    } finally {
      link.dispose();
      vi.useRealTimers();
    }
  });

  it("recognizes a complete duplicate and leaves unrelated pushes on the passive path", async () => {
    const { link, transport, log, onPassiveData, acknowledgments } = setup();
    try {
      await link.captureFpgaWaveform();
      expect(log).not.toHaveBeenCalled();
      const unrelated = packFrame(FRAME_ERROR, xid + 1, new Uint8Array([9, FRAME_FPGA_CAPTURE, 0, 0]));
      const wrongRequest = packFrame(FRAME_ERROR, xid, new Uint8Array([9, FRAME_ENVELOPE, 0, 0]));
      const invalidCrc = reportedPush.slice(16);
      invalidCrc[invalidCrc.length - 1] = 0;
      transport.emitRx(unrelated);
      transport.emitRx(wrongRequest);
      transport.emitRx(invalidCrc);
      await vi.waitFor(() => expect(onPassiveData).toHaveBeenCalledWith(
        new Uint8Array([...unrelated, ...wrongRequest, ...invalidCrc]),
      ));
      expect(log).not.toHaveBeenCalled();
      const duplicate = packFrame(FRAME_DATA, finalSeq, new Uint8Array(10));
      transport.emitRx(duplicate.subarray(0, 4));
      transport.emitRx(duplicate.subarray(4));
      await vi.waitFor(() => expect(onPassiveData).toHaveBeenCalledWith(duplicate));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("passive complete duplicate final DATA"), "warn", true);
      expect(acknowledgments).toHaveLength(32);
    } finally {
      link.dispose();
    }
  });

  it.each([FRAME_BUSY, FRAME_ABORTED])("logs expected FPGA status %i without flagging a diagnostic", async (code) => {
    const { link, transport, log, onPassiveData } = setup();
    try {
      await link.captureFpgaWaveform();
      const error = packFrame(FRAME_ERROR, xid, new Uint8Array([code, FRAME_FPGA_CAPTURE, 0, 0]));
      transport.emitRx(error);
      await vi.waitFor(() => expect(onPassiveData).toHaveBeenCalledWith(error));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("passive matching"), "warn");
      expect(log).toHaveBeenCalledOnce();
    } finally {
      link.dispose();
    }
  });

  it("reports a short final WebUSB ACK write without changing capture completion", async () => {
    const { link, transport, log, acknowledgments } = setup();
    transport.usbBytesWritten = 14;
    try {
      expect((await link.captureFpgaWaveform()).data).toHaveLength(30730);
      expect(log).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(/ACK next 31 status=OK.*USB ok 14\/15 B, short write/),
        "warn",
        true,
      );
      expect(acknowledgments).toHaveLength(32);
    } finally {
      link.dispose();
    }
  });

  it("reports a DMM baud switch inside the FPGA trace window and expires the trace", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { link, transport, log, onPassiveData } = setup();
    try {
      await link.captureFpgaWaveform();
      const firstProbe = link.probeDmmStream(5);
      await vi.advanceTimersByTimeAsync(5);
      expect(await firstProbe).toEqual({ detected: false });
      expect(transport.baudRate).toBe(1500000);
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(/xid 0x0eb2.*DMM baud probe 1500000 → 2400 at \+\d+\.\d ms/), "warn", true,
      );
      log.mockClear();
      await vi.advanceTimersByTimeAsync(4000);
      transport.emitRx(reportedPush);
      await vi.advanceTimersByTimeAsync(5);
      expect(onPassiveData).toHaveBeenCalledWith(reportedPush);
      const laterProbe = link.probeDmmStream(5);
      await vi.advanceTimersByTimeAsync(5);
      expect(await laterProbe).toEqual({ detected: false });
      expect(log).not.toHaveBeenCalled();
    } finally {
      link.dispose();
      vi.useRealTimers();
    }
  });
});

describe("ZeeTweakLink", () => {
  it("completes HELLO -> INFO handshake", async () => {
    const transport = new MockTransport();
    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_HELLO) {
        const p = new Uint8Array(9);
        const dv = new DataView(p.buffer);
        dv.setUint8(0, 1);
        dv.setUint16(1, 64, true);
        dv.setUint16(3, 1024, true);
        dv.setUint32(5, 0x0f | CAP_FLASH, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_INFO, frame.seq, p)));
      }
    };

    const link = new ZeeTweakLink(transport);
    const info = await link.hello(1, 300);
    expect(info.version).toBe(1);
    expect(info.maxControl).toBe(64);
    expect(info.maxData).toBe(1024);
    expect(info.supportsFlashBackup).toBe(true);
    expect(info.supportsEnvelope).toBe(false);
    expect(info.supportsDmm).toBe(false);
    link.dispose();
  });

  it("decodes CAP_ENVELOPE and CAP_DMM capability flags from HELLO INFO", async () => {
    const transport = new MockTransport();
    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_HELLO) {
        const p = new Uint8Array(9);
        const dv = new DataView(p.buffer);
        dv.setUint8(0, 1);
        dv.setUint16(1, 64, true);
        dv.setUint16(3, 1024, true);
        dv.setUint32(5, 0x8f | CAP_ENVELOPE | CAP_DMM | CAP_GEN_WAVE, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_INFO, frame.seq, p)));
      }
    };

    const link = new ZeeTweakLink(transport);
    const info = await link.hello(1, 300);
    expect(info.caps).toBe(0xff);
    expect(info.supportsEnvelope).toBe(true);
    expect(info.supportsDmm).toBe(true);
    expect(info.supportsGenWave).toBe(true);
    expect(info.supportsFlashBackup).toBe(true);
    link.dispose();
  });

  it("handles BUSY retry, corrupt DATA frame CRC retry, and duplicate ACK", async () => {
    const transport = new MockTransport();
    const payloadA = new Uint8Array([10, 20, 30, 40]);
    const payloadB = new Uint8Array([50, 60, 70]);
    let reqCount = 0;
    let sentCorruptOnce = false;
    let sentDupOnce = false;

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_LCD_SCREENSHOT) {
        reqCount++;
        if (reqCount === 1) {
          const err = new Uint8Array([FRAME_BUSY, FRAME_LCD_SCREENSHOT, 0, 0]);
          queueMicrotask(() => transport.emitRx(packFrame(FRAME_ERROR, frame.seq, err)));
          return;
        }
        const begin = new Uint8Array(10);
        const dv = new DataView(begin.buffer);
        dv.setUint8(0, FRAME_OK);
        dv.setUint16(1, frame.seq, true);
        dv.setUint8(3, FRAME_CONTAINER_LCD_SCREENSHOT);
        dv.setUint16(4, 16, true);
        dv.setUint32(6, payloadA.length + payloadB.length, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_LCD_SHOT_BEGIN, frame.seq, begin)));
      } else if (frame.type === FRAME_DATA_ACK) {
        const dv = new DataView(frame.payload.buffer, frame.payload.byteOffset);
        const nextExpected = dv.getUint16(2, true);
        if (nextExpected === 0) {
          const pkt = packFrame(FRAME_DATA, 0, payloadA);
          if (!sentCorruptOnce) {
            sentCorruptOnce = true;
            pkt[pkt.length - 1] = (pkt[pkt.length - 1] ?? 0) ^ 0xaa;
          }
          queueMicrotask(() => transport.emitRx(pkt));
        } else if (nextExpected === 1) {
          if (!sentDupOnce) {
            sentDupOnce = true;
            queueMicrotask(() => transport.emitRx(packFrame(FRAME_DATA, 0, payloadA)));
          } else {
            queueMicrotask(() => transport.emitRx(packFrame(FRAME_DATA, 1, payloadB)));
          }
        }
      }
    };

    const link = new ZeeTweakLink(transport);
    const res = await link.captureLcdScreenshot();
    expect(Array.from(res.data)).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(res.frames).toBe(2);
    expect(res.crcRetries).toBe(1);
    expect(res.duplicates).toBe(1);
    link.dispose();
  });

  it("switches baud rate in-place via SET_BAUD and confirms with HELLO", async () => {
    const transport = new MockTransport();
    let scopeBaud = 115200;

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_SET_BAUD && transport.baudRate === scopeBaud) {
        const target = new DataView(frame.payload.buffer, frame.payload.byteOffset).getUint32(
          0,
          true,
        );
        queueMicrotask(() => {
          transport.emitRx(packFrame(FRAME_BAUD_STATUS, frame.seq, new Uint8Array([FRAME_OK])));
          scopeBaud = target;
        });
      } else if (frame.type === FRAME_HELLO && transport.baudRate === scopeBaud) {
        const p = new Uint8Array(9);
        p[0] = 1;
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_INFO, frame.seq, p)));
      }
    };

    const link = new ZeeTweakLink(transport);
    const res = await link.negotiateBaud(1000000);
    expect(res.switched).toBe(true);
    expect(res.baud).toBe(1000000);
    expect(transport.baudRate).toBe(1000000);
    link.dispose();
  });

  it("buffers passive push bytes and flushes after idle timeout", async () => {
    const transport = new MockTransport();
    const received: Uint8Array[] = [];
    const link = new ZeeTweakLink(transport, {
      pushIdleMs: 25,
      onPassiveData: (buf) => received.push(buf),
    });

    transport.emitRx(new Uint8Array([1, 2, 3]));
    transport.emitRx(new Uint8Array([4, 5]));
    await new Promise((r) => setTimeout(r, 60));

    expect(received.length).toBe(1);
    expect(Array.from(received[0] ?? [])).toEqual([1, 2, 3, 4, 5]);
    link.dispose();
  });

  it("recovers quickly from a truncated DATA frame in a foreground tab via mid-frame idle NAK", async () => {
    const transport = new MockTransport();
    transport.baudRate = 2000000;
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    let droppedOnce = false;

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_LCD_SCREENSHOT) {
        const begin = new Uint8Array(10);
        const dv = new DataView(begin.buffer);
        dv.setUint8(0, FRAME_OK);
        dv.setUint16(1, frame.seq, true);
        dv.setUint8(3, FRAME_CONTAINER_LCD_SCREENSHOT);
        dv.setUint16(4, 16, true);
        dv.setUint32(6, payload.length, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_LCD_SHOT_BEGIN, frame.seq, begin)));
      } else if (frame.type === FRAME_DATA_ACK) {
        const pkt = packFrame(FRAME_DATA, 0, payload);
        if (!droppedOnce) {
          droppedOnce = true;
          // Simulate 4 lost bytes in CH340 FIFO
          queueMicrotask(() => transport.emitRx(pkt.subarray(0, pkt.length - 4)));
        } else {
          queueMicrotask(() => transport.emitRx(pkt));
        }
      }
    };

    const link = new ZeeTweakLink(transport, { isPageHidden: () => false });
    const res = await link.captureLcdScreenshot();
    expect(Array.from(res.data)).toEqual(Array.from(payload));
    expect(res.crcRetries).toBe(1);
    expect(res.elapsedMs).toBeLessThan(400);
    link.dispose();
  });

  it("uses conservative timeouts in hidden/background tabs without false mid-frame NAKs", async () => {
    const transport = new MockTransport();
    transport.baudRate = 2000000;
    const payload = new Uint8Array([11, 22, 33, 44, 55, 66, 77, 88]);

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_LCD_SCREENSHOT) {
        const begin = new Uint8Array(10);
        const dv = new DataView(begin.buffer);
        dv.setUint8(0, FRAME_OK);
        dv.setUint16(1, frame.seq, true);
        dv.setUint8(3, FRAME_CONTAINER_LCD_SCREENSHOT);
        dv.setUint16(4, 16, true);
        dv.setUint32(6, payload.length, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_LCD_SHOT_BEGIN, frame.seq, begin)));
      } else if (frame.type === FRAME_DATA_ACK) {
        const pkt = packFrame(FRAME_DATA, 0, payload);
        // Split the frame across a 160 ms background-tab pause (> 80 ms foreground idle limit)
        queueMicrotask(() => transport.emitRx(pkt.subarray(0, 6)));
        setTimeout(() => transport.emitRx(pkt.subarray(6)), 160);
      }
    };

    const link = new ZeeTweakLink(transport, { isPageHidden: () => true });
    const res = await link.captureLcdScreenshot();
    expect(Array.from(res.data)).toEqual(Array.from(payload));
    expect(res.crcRetries).toBe(0);
    link.dispose();
  });

  it("resets the mid-frame idle timer while chunks continue trickling in", async () => {
    const transport = new MockTransport();
    transport.baudRate = 2000000;
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_LCD_SCREENSHOT) {
        const begin = new Uint8Array(10);
        const dv = new DataView(begin.buffer);
        dv.setUint8(0, FRAME_OK);
        dv.setUint16(1, frame.seq, true);
        dv.setUint8(3, FRAME_CONTAINER_LCD_SCREENSHOT);
        dv.setUint16(4, 16, true);
        dv.setUint32(6, payload.length, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_LCD_SHOT_BEGIN, frame.seq, begin)));
      } else if (frame.type === FRAME_DATA_ACK) {
        const pkt = packFrame(FRAME_DATA, 0, payload);
        // Deliver 4 slices spaced 35 ms apart (105 ms total > 80 ms idle timeout)
        const parts = [
          pkt.subarray(0, 4),
          pkt.subarray(4, 8),
          pkt.subarray(8, 12),
          pkt.subarray(12),
        ];
        parts.forEach((part, idx) => {
          setTimeout(() => transport.emitRx(part), idx * 35);
        });
      }
    };

    const link = new ZeeTweakLink(transport, { isPageHidden: () => false });
    const res = await link.captureLcdScreenshot();
    expect(Array.from(res.data)).toEqual(Array.from(payload));
    expect(res.crcRetries).toBe(0);
    link.dispose();
  });

  it("scales ackTimeoutMs and midFrameIdleTimeoutMs by baud, attempt, and tab visibility", () => {
    // 2M foreground escalates: 200 -> 400 -> 800 -> 1000
    expect(ackTimeoutMs(2000000, 1024, 0, false)).toBe(200);
    expect(ackTimeoutMs(2000000, 1024, 1, false)).toBe(400);
    expect(ackTimeoutMs(2000000, 1024, 2, false)).toBe(800);
    expect(ackTimeoutMs(2000000, 1024, 3, false)).toBe(1000);

    // 115200 foreground scales above 200 ms to fit wire time (~90 ms)
    expect(ackTimeoutMs(115200, 1024, 0, false)).toBeGreaterThanOrEqual(340);
    expect(ackTimeoutMs(115200, 1024, 2, false)).toBe(1000);

    // Hidden tab always uses conservative ceiling (>= 1000 ms)
    expect(ackTimeoutMs(2000000, 1024, 0, true)).toBe(1000);
    expect(ackTimeoutMs(115200, 1024, 0, true)).toBe(1000);

    // Mid-frame idle timeout only active on foreground attempt 0
    expect(midFrameIdleTimeoutMs(2000000, 0, false)).toBe(80);
    expect(midFrameIdleTimeoutMs(115200, 0, false)).toBeGreaterThan(80);
    expect(midFrameIdleTimeoutMs(2000000, 1, false)).toBeNull();
    expect(midFrameIdleTimeoutMs(2000000, 0, true)).toBeNull();
  });

  it("syncAndUpgradeBaud detects 115200 on fresh boot and upgrades to 2M, or stays at 2M if already set", async () => {
    const transport = new MockTransport();
    let scopeBaud = 115200;

    transport.onHostFrame = (frame) => {
      if (transport.baudRate !== scopeBaud) return;
      if (frame.type === FRAME_HELLO) {
        const p = new Uint8Array(9);
        const dv = new DataView(p.buffer);
        dv.setUint8(0, 1);
        dv.setUint32(5, CAP_FLASH, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_INFO, frame.seq, p)));
      } else if (frame.type === FRAME_SET_BAUD) {
        const target = new DataView(frame.payload.buffer, frame.payload.byteOffset).getUint32(
          0,
          true,
        );
        queueMicrotask(() => {
          transport.emitRx(packFrame(FRAME_BAUD_STATUS, frame.seq, new Uint8Array([FRAME_OK])));
          scopeBaud = target;
        });
      }
    };

    const link = new ZeeTweakLink(transport);
    // Fresh boot at 115200 -> upgrades to 2M
    const first = await link.syncAndUpgradeBaud(2000000, undefined, 40);
    expect(first.detected).toBe(true);
    expect(first.baud).toBe(2000000);
    expect(first.info?.supportsFlashBackup).toBe(true);

    // Simulate page reload: host reopens at 115200 while scope is still at 2M
    transport.baudRate = 115200;
    const second = await link.syncAndUpgradeBaud(2000000, undefined, 40);
    expect(second.detected).toBe(true);
    expect(second.baud).toBe(2000000);
    link.dispose();
  });

  it("syncAndUpgradeBaud falls back to 115200 for stock firmware (no HELLO reply)", async () => {
    const transport = new MockTransport();
    const link = new ZeeTweakLink(transport);
    const res = await link.syncAndUpgradeBaud(2000000, undefined, 15);
    expect(res.detected).toBe(false);
    expect(res.baud).toBe(115200);
    expect(transport.baudRate).toBe(115200);
    link.dispose();
  });

  it("probeDmmStream detects FS9922 at 2400 baud, stays in DMM mode, and streams readings", async () => {
    const transport = new MockTransport();
    transport.baudRate = 1500000;
    const received: DmmReading[] = [];
    const link = new ZeeTweakLink(transport, {
      onDmmReading: (r) => received.push(r),
    });

    // Build two valid 14-byte FS9922 packets (+5.000 V and +5.001 V)
    const makePkt = (digits: string): Uint8Array =>
      Uint8Array.from([
        0x2b,
        digits.charCodeAt(0),
        digits.charCodeAt(1),
        digits.charCodeAt(2),
        digits.charCodeAt(3),
        0x20,
        0x31,
        0x30,
        0x00,
        0x00,
        0x80,
        0x10,
        0x0d,
        0x0a,
      ]);

    setTimeout(() => {
      if (transport.baudRate === FS9922_BAUD_RATE) {
        transport.emitRx(makePkt("5000"));
      }
    }, 20);

    const probe = await link.probeDmmStream(200);
    expect(probe.detected).toBe(true);
    expect(probe.firstReading?.displayDigits).toBe("5.000");
    expect(transport.baudRate).toBe(FS9922_BAUD_RATE);
    expect(link.isDmmMode).toBe(true);

    // Subsequent readings flow straight to onDmmReading with zero idle delay
    transport.emitRx(makePkt("5001"));
    expect(received.length).toBe(1);
    expect(received[0]?.displayDigits).toBe("5.001");

    link.exitDmmMode();
    expect(link.isDmmMode).toBe(false);
    link.dispose();
  });

  it("probeDmmStream restores previous baud when no FS9922 stream is present", async () => {
    const transport = new MockTransport();
    transport.baudRate = 1500000;
    const link = new ZeeTweakLink(transport);
    const probe = await link.probeDmmStream(40);
    expect(probe.detected).toBe(false);
    expect(transport.baudRate).toBe(1500000);
    expect(link.isDmmMode).toBe(false);
    link.dispose();
  });

  it.each(["timeout", "probe error", "partial switch", "restore error"])("keeps the link busy during DMM baud restoration after %s", async (failure) => {
    const transport = new MockTransport();
    const originalBaud = transport.baudRate;
    const setBaud = transport.setBaud.bind(transport);
    let hardwareBaud = originalBaud;
    let restored!: () => void;
    let restoreStarted!: () => void;
    const allowRestore = new Promise<void>((resolve) => { restored = resolve; });
    const restoring = new Promise<void>((resolve) => { restoreStarted = resolve; });
    let firstRestore = true;
    vi.spyOn(transport, "setBaud").mockImplementation(async (baud) => {
      if (baud === FS9922_BAUD_RATE && failure === "probe error") {
        hardwareBaud = baud;
        await setBaud(baud);
        throw new Error("Probe baud change failed after switching");
      }
      if (baud === FS9922_BAUD_RATE && failure === "partial switch") {
        hardwareBaud = baud;
        throw new Error("Line control write failed after the divisor write");
      }
      if (baud === originalBaud) {
        if (firstRestore && failure === "restore error") {
          firstRestore = false;
          throw new Error("Could not restore baud on the first attempt");
        }
        restoreStarted();
        await allowRestore;
      }
      hardwareBaud = baud;
      return setBaud(baud);
    });

    const link = new ZeeTweakLink(transport);
    const probe = link.probeDmmStream(0);
    expect(await Promise.race([restoring.then(() => "restoring"), probe.then(() => "finished")])).toBe("restoring");
    expect(hardwareBaud).toBe(FS9922_BAUD_RATE);
    expect(transport.baudRate).toBe(failure === "partial switch" ? originalBaud : FS9922_BAUD_RATE);
    expect(link.isIdle).toBe(false);
    restored();
    await expect(probe).resolves.toEqual({ detected: false });
    expect(hardwareBaud).toBe(originalBaud);
    expect(transport.baudRate).toBe(originalBaud);
    expect(link.isIdle).toBe(true);
    link.dispose();
  });

  it.each(["timeout", "partial switch"])("blocks an unrestored DMM link after %s until retry or reconnect", async (failure) => {
    const transport = new MockTransport();
    const originalBaud = 1000000;
    transport.baudRate = originalBaud;
    let hardwareBaud = originalBaud;
    const setBaud = transport.setBaud.bind(transport);
    let restored = false;
    const switchBaud = vi.spyOn(transport, "setBaud").mockImplementation(async (baud) => {
      if (baud === originalBaud && !restored) throw new Error("USB control transfer failed");
      hardwareBaud = baud;
      if (baud === FS9922_BAUD_RATE && failure === "partial switch") {
        throw new Error("Line control write failed after the divisor write");
      }
      return setBaud(baud);
    });
    const link = new ZeeTweakLink(transport);
    await expect(link.probeDmmStream(0)).rejects.toThrow(
      `Could not restore the scope connection to ${originalBaud.toLocaleString()} baud`,
    );
    expect(switchBaud.mock.calls).toEqual([[FS9922_BAUD_RATE], [originalBaud], [originalBaud]]);
    expect(hardwareBaud).toBe(FS9922_BAUD_RATE);
    expect(transport.baudRate).toBe(failure === "partial switch" ? originalBaud : FS9922_BAUD_RATE);
    expect(link.isIdle).toBe(false);
    await expect(link.hello()).rejects.toThrow(link.dmmBaudRestoreError!);
    const reconnected = new ZeeTweakLink(new MockTransport());
    expect(reconnected.isIdle).toBe(true);
    expect(reconnected.dmmBaudRestoreError).toBeUndefined();
    reconnected.dispose();

    await expect(link.retryDmmBaudRestore()).rejects.toThrow(/could not restore/i);
    expect(link.isIdle).toBe(false);
    restored = true;
    await link.retryDmmBaudRestore();
    expect(hardwareBaud).toBe(originalBaud);
    expect(transport.baudRate).toBe(originalBaud);
    expect(link.dmmBaudRestoreError).toBeUndefined();
    expect(link.isIdle).toBe(true);
    link.dispose();
  });

  it("fires onSuspectedDmmStream on sustained zero-heavy low-baud bursts at high baud", () => {
    const transport = new MockTransport();
    transport.baudRate = 1500000;
    let suspected = 0;
    const link = new ZeeTweakLink(transport, {
      onSuspectedDmmStream: () => {
        suspected++;
      },
    });

    // Simulate > 2200 B of framing-error 0x00 bytes from 2400-baud traffic at 1.5M
    const burst = new Uint8Array(2400);
    burst[100] = 0x80;
    burst[500] = 0xf8;
    transport.emitRx(burst);
    expect(suspected).toBe(1);
    link.dispose();
  });

  it("captureEnvelope (0x12) transfers 1-CH (1,172 B) and 2-CH (1,772 B) ZWENV containers in 2 DATA frames", async () => {
    const transport = new MockTransport();
    transport.baudRate = 1500000;
    const env1 = buildTestZwEnv({ ch2: false, tickMs: 1001 });
    const env2 = buildTestZwEnv({ ch2: true, tickMs: 2002 });
    let activeBlob = env1;
    let seenReqSeq = 0;

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_ENVELOPE) {
        expect(frame.seq).toBeGreaterThan(0);
        expect(frame.payload.length).toBe(0);
        seenReqSeq = frame.seq;
        const begin = new Uint8Array(10);
        const dv = new DataView(begin.buffer);
        dv.setUint8(0, FRAME_OK);
        dv.setUint16(1, frame.seq, true);
        dv.setUint8(3, FRAME_CONTAINER_ENVELOPE);
        dv.setUint16(4, 1024, true);
        dv.setUint32(6, activeBlob.length, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_ENVELOPE_BEGIN, frame.seq, begin)));
      } else if (frame.type === FRAME_DATA_ACK) {
        const dv = new DataView(frame.payload.buffer, frame.payload.byteOffset);
        const nextExpected = dv.getUint16(2, true);
        const offset = nextExpected * 1024;
        if (offset < activeBlob.length) {
          const slice = activeBlob.subarray(offset, Math.min(activeBlob.length, offset + 1024));
          queueMicrotask(() => transport.emitRx(packFrame(FRAME_DATA, nextExpected, slice)));
        }
      }
    };

    const link = new ZeeTweakLink(transport);
    const res1 = await link.captureEnvelope();
    expect(seenReqSeq).toBeGreaterThan(0);
    expect(res1.frames).toBe(2);
    expect(res1.data.length).toBe(1172);
    const parsed1 = parseZwEnv(res1.data);
    expect(parsed1.ch2Enabled).toBe(false);
    expect(parsed1.tickMs).toBe(1001);

    activeBlob = env2;
    const res2 = await link.captureEnvelope();
    expect(res2.frames).toBe(2);
    expect(res2.data.length).toBe(1772);
    const parsed2 = parseZwEnv(res2.data);
    expect(parsed2.ch2Enabled).toBe(true);
    expect(parsed2.tickMs).toBe(2002);
    link.dispose();
  });

  it("readDmm (0x13) parses valid, disabled/invalid, and fullscreen 0x93 responses", async () => {
    const transport = new MockTransport();
    transport.baudRate = 1500000;
    const fsPkt = Uint8Array.from([
      0x2b, 0x33, 0x33, 0x30, 0x35, 0x20, 0x31, 0x30, 0x00, 0x00, 0x80, 0x21, 0x0d, 0x0a,
    ]); // +3.305 V DC AUTO

    let nextResp: { flags: number; modeIndex: number; pkt: Uint8Array } | "unknown" = {
      flags: DMM_FLAG_VALID | DMM_FLAG_ENABLED,
      modeIndex: 1,
      pkt: fsPkt,
    };

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_DMM_READ) {
        expect(frame.payload.length).toBe(0);
        if (nextResp === "unknown") {
          const err = new Uint8Array([FRAME_UNKNOWN_TYPE, FRAME_DMM_READ, 0, 0]);
          queueMicrotask(() => transport.emitRx(packFrame(FRAME_ERROR, frame.seq, err)));
          return;
        }
        const payload = new Uint8Array(16);
        payload[0] = nextResp.flags;
        payload[1] = nextResp.modeIndex;
        payload.set(nextResp.pkt, 2);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_DMM_DATA, frame.seq, payload)));
      }
    };

    const link = new ZeeTweakLink(transport);

    // 1. Valid mini-DMM reading
    const r1 = await link.readDmm(300);
    expect(r1.valid).toBe(true);
    expect(r1.enabled).toBe(true);
    expect(r1.fullscreen).toBe(false);
    expect(r1.modeIndex).toBe(1);
    expect(r1.reading?.displayDigits).toBe("3.305");
    expect(r1.reading?.unitLabel).toBe("V");
    expect(r1.reading?.value).toBeCloseTo(3.305);

    // 2. Disabled / zeroed packet (VALID == 0)
    nextResp = { flags: 0, modeIndex: 0, pkt: new Uint8Array(14) };
    const r2 = await link.readDmm(300);
    expect(r2.valid).toBe(false);
    expect(r2.enabled).toBe(false);
    expect(r2.fullscreen).toBe(false);
    expect(r2.reading).toBeNull();

    // 3. Fullscreen flag
    nextResp = {
      flags: DMM_FLAG_VALID | DMM_FLAG_ENABLED | DMM_FLAG_FULLSCREEN,
      modeIndex: 4,
      pkt: fsPkt,
    };
    const r3 = await link.readDmm(300);
    expect(r3.valid).toBe(true);
    expect(r3.enabled).toBe(true);
    expect(r3.fullscreen).toBe(true);
    expect(r3.modeIndex).toBe(4);
    expect(r3.reading?.displayDigits).toBe("3.305");

    // 4. Older firmware without 0x13 returns UNKNOWN_TYPE error
    nextResp = "unknown";
    await expect(link.readDmm(300)).rejects.toBeInstanceOf(ScopeProtocolError);
    link.dispose();
  });

  it("serializes concurrent framed commands (captureEnvelope + readDmm) cleanly", async () => {
    const transport = new MockTransport();
    transport.baudRate = 1500000;
    const env = buildTestZwEnv({ ch2: false, tickMs: 7777 });
    const fsPkt = Uint8Array.from([
      0x2b, 0x35, 0x30, 0x30, 0x30, 0x20, 0x31, 0x30, 0x00, 0x00, 0x80, 0x10, 0x0d, 0x0a,
    ]);
    const order: number[] = [];

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_ENVELOPE) {
        order.push(FRAME_ENVELOPE);
        const begin = new Uint8Array(10);
        const dv = new DataView(begin.buffer);
        dv.setUint8(0, FRAME_OK);
        dv.setUint16(1, frame.seq, true);
        dv.setUint8(3, FRAME_CONTAINER_ENVELOPE);
        dv.setUint16(4, 1024, true);
        dv.setUint32(6, env.length, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_ENVELOPE_BEGIN, frame.seq, begin)));
      } else if (frame.type === FRAME_DATA_ACK) {
        const dv = new DataView(frame.payload.buffer, frame.payload.byteOffset);
        const nextExpected = dv.getUint16(2, true);
        const offset = nextExpected * 1024;
        if (offset < env.length) {
          const slice = env.subarray(offset, Math.min(env.length, offset + 1024));
          queueMicrotask(() => transport.emitRx(packFrame(FRAME_DATA, nextExpected, slice)));
        }
      } else if (frame.type === FRAME_DMM_READ) {
        order.push(FRAME_DMM_READ);
        const payload = new Uint8Array(16);
        payload[0] = DMM_FLAG_VALID | DMM_FLAG_ENABLED;
        payload[1] = 0;
        payload.set(fsPkt, 2);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_DMM_DATA, frame.seq, payload)));
      }
    };

    const link = new ZeeTweakLink(transport);
    const [envRes, dmmRes] = await Promise.all([link.captureEnvelope(), link.readDmm(300)]);
    expect(order).toEqual([FRAME_ENVELOPE, FRAME_DMM_READ]);
    expect(parseZwEnv(envRes.data).tickMs).toBe(7777);
    expect(dmmRes.reading?.displayDigits).toBe("5.000");
    link.dispose();
  });

  it("uploads a 256-byte arbitrary waveform in FIFO-safe 16-byte chunks and handles output/restore", async () => {
    const transport = new MockTransport();
    transport.baudRate = 1500000;
    const staged = new Uint8Array(256);
    let enabled = false;
    let custom = false;
    const seenPayloads: number[] = [];
    const seenFlags: number[] = [];

    const replyStatus = (seq: number) => {
      const p = new Uint8Array(8);
      const dv = new DataView(p.buffer);
      dv.setUint8(0, FRAME_OK);
      dv.setUint8(1, (enabled ? GEN_STATUS_ENABLED : 0) | (custom ? GEN_STATUS_CUSTOM : 0));
      dv.setUint8(2, 6); // Sinc slot
      dv.setUint8(3, 0);
      dv.setUint32(4, 12345, true); // 1234.5 Hz
      queueMicrotask(() => transport.emitRx(packFrame(FRAME_GEN_WAVE_STATUS, seq, p)));
    };

    transport.onHostFrame = (frame) => {
      if (frame.type !== FRAME_SET_GEN_WAVE) return;
      seenPayloads.push(frame.payload.length);
      const off = frame.payload[0]!;
      const flags = frame.payload[1]!;
      seenFlags.push(flags);
      const samples = frame.payload.subarray(2);
      if (samples.length > 0) {
        staged.set(samples, off);
      }
      if (flags & GEN_WAVE_FLAG_RESTORE) {
        custom = false;
        if (flags & GEN_WAVE_FLAG_ENABLE) enabled = true;
        if (flags & GEN_WAVE_FLAG_DISABLE) enabled = false;
      } else {
        if (flags & GEN_WAVE_FLAG_COMMIT) custom = true;
        if (flags & GEN_WAVE_FLAG_ENABLE) enabled = true;
        if (flags & GEN_WAVE_FLAG_DISABLE) enabled = false;
      }
      replyStatus(frame.seq);
    };

    const link = new ZeeTweakLink(transport);
    const q0 = await link.queryGenWaveStatus(300);
    expect(q0.enabled).toBe(false);
    expect(q0.customActive).toBe(false);
    expect(q0.waveformIndex).toBe(6);
    expect(q0.freqHz).toBeCloseTo(1234.5, 4);

    const wave = new Uint8Array(256);
    for (let i = 0; i < 256; i++) wave[i] = (i * 3) & 0xff;
    const progress: number[] = [];
    const stUp = await link.uploadGenWave(wave, {
      enable: true,
      raw: true,
      timeoutMs: 300,
      onProgress: (sent) => progress.push(sent),
    });

    expect(stUp.enabled).toBe(true);
    expect(stUp.customActive).toBe(true);
    expect(staged).toEqual(wave);
    expect(progress).toHaveLength(16);
    expect(progress[progress.length - 1]).toBe(256);
    // Every chunk payload is 2 + 16 = 18 B -> 28 B on wire <= 32 B hardware FIFO
    const uploadPayloads = seenPayloads.slice(1);
    expect(uploadPayloads).toHaveLength(16);
    expect(uploadPayloads.every((len) => len === 18)).toBe(true);
    const uploadFlags = seenFlags.slice(1);
    expect(uploadFlags.slice(0, 15).every((fl) => fl === 0)).toBe(true);
    expect(uploadFlags[15]).toBe(GEN_WAVE_FLAG_COMMIT | GEN_WAVE_FLAG_ENABLE | GEN_WAVE_FLAG_RAW);

    const stOff = await link.setGenWaveOutput(false, 300);
    expect(stOff.enabled).toBe(false);
    expect(stOff.customActive).toBe(true);

    const stRestore = await link.restoreBuiltinGenWave({ enable: true, timeoutMs: 300 });
    expect(stRestore.enabled).toBe(true);
    expect(stRestore.customActive).toBe(false);

    link.dispose();
  });

  it("rejects invalid uploadGenWave lengths and surfaces ScopeProtocolError on 0x14 failure", async () => {
    const transport = new MockTransport();
    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_SET_GEN_WAVE) {
        const err = new Uint8Array(4);
        err[0] = FRAME_UNKNOWN_TYPE;
        err[1] = FRAME_SET_GEN_WAVE;
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_ERROR, frame.seq, err)));
      }
    };

    const link = new ZeeTweakLink(transport);
    expect(() => link.uploadGenWave(new Uint8Array(128))).toThrow(RangeError);
    await expect(link.queryGenWaveStatus(300)).rejects.toBeInstanceOf(ScopeProtocolError);
    link.dispose();
  });

  it("decodes CAP_CONTROL and executes 0x15 SCOPE_CTRL queries and setters", async () => {
    const transport = new MockTransport();
    const seenOps: number[] = [];
    let tbIdx = 12;
    let ch1Vdiv = 10;
    let ch1Coupling = 0;
    let ch1Probe = 0;
    let ch1Bw20 = false;
    let ch1Voff = 0;
    let ch2En = true;
    let trigSrc = 0;
    let trigMode = 0;
    let trigEdge = 0;
    let trigManual = false;
    let trigPx = 0;
    let trigOffUv = 0;
    let runState = 1;
    let sgEn = false;
    let sgPat = 0;
    let sgDuty = 500;
    let sgFreq10 = 10000;

    const buildStateReply = (): Uint8Array => {
      const p = new Uint8Array(SCOPE_STATE_LEN);
      const dv = new DataView(p.buffer);
      let flags = 0;
      if (ch2En) flags |= SCOPE_ST_FLAG_CH2;
      if (trigManual) flags |= SCOPE_ST_FLAG_TRIG_MANUAL;
      if (ch1Bw20) flags |= SCOPE_ST_FLAG_CH1_BW20M;
      if (sgEn) flags |= SCOPE_ST_FLAG_SIGGEN_EN;
      let trigFlags = 0;
      if (trigSrc === 1) trigFlags |= SCOPE_ST_TRIG_SRC_CH2;
      if (trigMode === 1) trigFlags |= SCOPE_ST_TRIG_MODE_NORM;
      if (trigEdge === 1) trigFlags |= SCOPE_ST_TRIG_EDGE_FALL;
      dv.setUint8(0, FRAME_OK);
      dv.setUint8(1, 1);
      dv.setUint8(2, runState);
      dv.setUint8(3, flags);
      dv.setUint8(4, tbIdx);
      dv.setUint8(5, ch1Vdiv);
      dv.setUint8(6, (ch1Coupling & 1) | ((ch1Probe & 3) << 1));
      dv.setUint8(7, 9);
      dv.setUint8(8, 0);
      dv.setUint8(9, trigFlags);
      dv.setUint8(10, Math.max(28, Math.min(227, trigPx + 128)));
      dv.setUint8(11, sgPat);
      dv.setInt16(12, ch1Voff, true);
      dv.setInt16(14, 0, true);
      dv.setInt16(16, trigPx, true);
      dv.setUint16(18, sgDuty, true);
      dv.setUint32(20, sgFreq10, true);
      dv.setInt32(24, trigOffUv, true);
      return p;
    };

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_HELLO) {
        const p = new Uint8Array(9);
        const dv = new DataView(p.buffer);
        dv.setUint8(0, 1);
        dv.setUint16(1, 64, true);
        dv.setUint16(3, 1024, true);
        dv.setUint32(5, 0xff | CAP_CONTROL, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_INFO, frame.seq, p)));
        return;
      }
      if (frame.type !== FRAME_SCOPE_CTRL) return;
      const op = frame.payload[0] ?? SCOPE_OP_QUERY;
      seenOps.push(op);
      const dv = new DataView(
        frame.payload.buffer,
        frame.payload.byteOffset,
        frame.payload.byteLength,
      );
      if (op === SCOPE_OP_SET_TIMEBASE) {
        tbIdx = frame.payload[1] ?? tbIdx;
      } else if (op === SCOPE_OP_SET_VDIV) {
        if (runState === 0) {
          queueMicrotask(() =>
            transport.emitRx(
              packFrame(FRAME_ERROR, frame.seq, new Uint8Array([FRAME_BUSY, FRAME_SCOPE_CTRL, 0, 0])),
            ),
          );
          return;
        }
        ch1Vdiv = frame.payload[2] ?? ch1Vdiv;
      } else if (op === SCOPE_OP_SET_CHANNEL) {
        const ch = frame.payload[1] ?? 0;
        const mask = frame.payload[2] ?? 0;
        const vals = frame.payload[3] ?? 0;
        if (ch === 1 && (mask & 0x01) !== 0) ch2En = (vals & 0x01) !== 0;
        if (ch === 0 && (mask & 0x02) !== 0) ch1Coupling = (vals >> 1) & 1;
        if (ch === 0 && (mask & 0x04) !== 0) ch1Probe = (vals >> 2) & 3;
        if (ch === 0 && (mask & 0x08) !== 0) ch1Bw20 = ((vals >> 4) & 1) !== 0;
      } else if (op === SCOPE_OP_SET_VERT_OFFSET) {
        ch1Voff = dv.getInt16(2, true);
      } else if (op === SCOPE_OP_SET_TRIGGER) {
        const mask = frame.payload[1] ?? 0;
        if (mask & 0x01) trigSrc = frame.payload[2] ?? 0;
        if (mask & 0x02) trigMode = frame.payload[3] ?? 0;
        if (mask & 0x04) trigEdge = frame.payload[4] ?? 0;
        if (mask & 0x08) trigManual = (frame.payload[5] ?? 0) !== 0;
      } else if (op === SCOPE_OP_SET_TRIG_LEVEL) {
        trigManual = true;
        trigPx = dv.getInt32(2, true);
        trigOffUv = trigPx * 40000;
      } else if (op === SCOPE_OP_SET_RUN_STATE) {
        runState = frame.payload[1] ?? runState;
      } else if (op === SCOPE_OP_ACTION) {
        if (frame.payload[1] === SCOPE_ACT_TRIG_50PCT) trigManual = false;
      } else if (op === SCOPE_OP_SET_SIGGEN) {
        const mask = frame.payload[1] ?? 0;
        if (mask & 0x01) sgEn = (frame.payload[2] ?? 0) !== 0;
        if (mask & 0x02) sgPat = frame.payload[3] ?? 0;
        if (mask & 0x04) sgDuty = dv.getUint16(4, true);
        if (mask & 0x08) sgFreq10 = dv.getUint32(6, true);
      }
      queueMicrotask(() => transport.emitRx(packFrame(FRAME_SCOPE_STATE, frame.seq, buildStateReply())));
    };

    const link = new ZeeTweakLink(transport);
    const info = await link.hello(1, 300);
    expect(info.supportsControl).toBe(true);

    const q = await link.queryScopeState(300);
    expect(q.timebaseIndex).toBe(12);
    expect(q.ch2Enabled).toBe(true);

    const stTb = await link.setScopeTimebase(18, 300);
    expect(stTb.timebaseIndex).toBe(18);

    const stVd = await link.setScopeVdiv(0, 8, 300);
    expect(stVd.ch1.vdivIndex).toBe(8);

    const stCh = await link.setScopeChannel(0, { coupling: 1, probeMode: 1, bw20M: true }, 300);
    expect(stCh.ch1.coupling).toBe(1);
    expect(stCh.ch1.probeMode).toBe(1);
    expect(stCh.ch1.bw20M).toBe(true);

    const stOff = await link.setScopeVertOffset(0, -25, 300);
    expect(stOff.ch1.vertOffsetPx).toBe(-25);

    const stTr = await link.setScopeTrigger({ source: 1, mode: 1, edge: 1, levelManual: true }, 300);
    expect(stTr.trigger.source).toBe(1);
    expect(stTr.trigger.mode).toBe(1);
    expect(stTr.trigger.edge).toBe(1);
    expect(stTr.trigManual).toBe(true);

    const stLvl = await link.setScopeTriggerLevel(40, "pixels", 300);
    expect(stLvl.trigger.levelPx).toBe(40);
    expect(stLvl.trigger.levelAdc).toBe(168);

    const st50 = await link.runScopeAction(SCOPE_ACT_TRIG_50PCT, 300);
    expect(st50.trigManual).toBe(false);

    const stSg = await link.setScopeSiggen(
      { enable: true, pattern: 1, dutyPermille: 250, freqHz: 12500.5 },
      300,
    );
    expect(stSg.siggen.enabled).toBe(true);
    expect(stSg.siggen.pattern).toBe(1);
    expect(stSg.siggen.dutyPermille).toBe(250);
    expect(stSg.siggen.freqHz).toBeCloseTo(12500.5, 4);

    const stStop = await link.setScopeRunState(0, 300);
    expect(stStop.runState).toBe(0);
    await expect(link.setScopeVdiv(0, 10, 300)).rejects.toBeInstanceOf(ScopeProtocolError);

    expect(seenOps).toEqual([
      SCOPE_OP_QUERY,
      SCOPE_OP_SET_TIMEBASE,
      SCOPE_OP_SET_VDIV,
      SCOPE_OP_SET_CHANNEL,
      SCOPE_OP_SET_VERT_OFFSET,
      SCOPE_OP_SET_TRIGGER,
      SCOPE_OP_SET_TRIG_LEVEL,
      SCOPE_OP_ACTION,
      SCOPE_OP_SET_SIGGEN,
      SCOPE_OP_SET_RUN_STATE,
      SCOPE_OP_SET_VDIV,
    ]);
    // Keep unused import check satisfied
    expect(SCOPE_ST_SIGGEN_CUSTOM).toBe(0x08);
    link.dispose();
  });

  it("negotiates CAP_WINDOW sliding window (W=4), suppresses duplicate NAKs, and stays compatible with legacy 5-byte ACKs", async () => {
    const transport = new MockTransport();
    const chunks = [
      new Uint8Array([1, 2, 3, 4]),
      new Uint8Array([5, 6, 7, 8]),
      new Uint8Array([9, 10, 11, 12]),
      new Uint8Array([13, 14, 15, 16]),
    ];
    let advertiseWindow = true;
    let corruptSeq1Once = true;
    let lastWindow = 1;
    const ackPayloads: Uint8Array[] = [];

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_HELLO) {
        const info = new Uint8Array(9);
        const dv = new DataView(info.buffer);
        dv.setUint8(0, 1);
        dv.setUint16(1, 64, true);
        dv.setUint16(3, 1024, true);
        dv.setUint32(
          5,
          0x0f | CAP_FLASH | (advertiseWindow ? CAP_WINDOW : 0),
          true,
        );
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_INFO, frame.seq, info)));
        return;
      }
      if (frame.type === FRAME_LCD_SCREENSHOT) {
        const begin = new Uint8Array(10);
        const dv = new DataView(begin.buffer);
        dv.setUint8(0, FRAME_OK);
        dv.setUint16(1, frame.seq, true);
        dv.setUint8(3, FRAME_CONTAINER_LCD_SCREENSHOT);
        dv.setUint16(4, 16, true);
        dv.setUint32(6, 16, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_LCD_SHOT_BEGIN, frame.seq, begin)));
        return;
      }
      if (frame.type === FRAME_DATA_ACK) {
        ackPayloads.push(frame.payload);
        const dv = new DataView(frame.payload.buffer, frame.payload.byteOffset);
        const nxt = dv.getUint16(2, true);
        const status = dv.getUint8(4);
        if (nxt === 0 && status === FRAME_OK) {
          const w = frame.payload.length === 6 ? (frame.payload[5] ?? 1) : 1;
          lastWindow = w;
          queueMicrotask(() => {
            if (w > 1) {
              // Burst all 4 frames, corrupting seq 1 once so seq 2 and 3 arrive out of order
              for (let s = 0; s < chunks.length; s++) {
                const pkt = packFrame(FRAME_DATA, s, chunks[s]);
                if (s === 1 && corruptSeq1Once) {
                  corruptSeq1Once = false;
                  pkt[pkt.length - 1] = (pkt[pkt.length - 1] ?? 0) ^ 0xff;
                }
                transport.emitRx(pkt);
              }
            } else {
              transport.emitRx(packFrame(FRAME_DATA, 0, chunks[0]));
            }
          });
        } else if (status !== FRAME_OK) {
          // Go-Back-N replay from nxt
          queueMicrotask(() => {
            for (let s = nxt; s < chunks.length; s++) {
              transport.emitRx(packFrame(FRAME_DATA, s, chunks[s]));
            }
          });
        } else if (lastWindow === 1 && nxt < chunks.length) {
          queueMicrotask(() => transport.emitRx(packFrame(FRAME_DATA, nxt, chunks[nxt])));
        }
      }
    };

    const link = new ZeeTweakLink(transport);
    const infoWin = await link.hello(1, 300);
    expect(infoWin.supportsWindow).toBe(true);

    const resWin = await link.captureLcdScreenshot();
    expect(Array.from(resWin.data)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
    ]);
    expect(resWin.frames).toBe(4);
    expect(resWin.crcRetries).toBe(1);
    expect(resWin.outOfOrder).toBe(2);

    // First ACK (BEGIN ACK) must be 6 bytes with window = DATA_ACK_WINDOW_DEFAULT
    expect(ackPayloads[0]?.length).toBe(6);
    expect(ackPayloads[0]?.[5]).toBe(DATA_ACK_WINDOW_DEFAULT);
    // Only one NAK (status != 0) sent for seq 1 despite 1 CRC error + 2 out-of-order frames
    const naks = ackPayloads.filter((p) => p[4] !== FRAME_OK);
    expect(naks.length).toBe(1);
    expect(new DataView(naks[0]!.buffer, naks[0]!.byteOffset).getUint16(2, true)).toBe(1);

    // Explicit setAckWindow(2) sends 6-byte BEGIN ACK with window=2; setAckWindow(1) sends 5-byte BEGIN ACK
    ackPayloads.length = 0;
    link.setAckWindow(2);
    expect(link.getAckWindow()).toBe(2);
    const resW2 = await link.captureLcdScreenshot();
    expect(resW2.frames).toBe(4);
    expect(ackPayloads[0]?.length).toBe(6);
    expect(ackPayloads[0]?.[5]).toBe(2);

    ackPayloads.length = 0;
    link.setAckWindow(1);
    expect(link.getAckWindow()).toBe(1);
    const resW1 = await link.captureLcdScreenshot();
    expect(resW1.frames).toBe(4);
    expect(ackPayloads[0]?.length).toBe(5);

    // Legacy firmware (no CAP_WINDOW): must send 5-byte BEGIN ACK even with ackWindow=4
    link.setAckWindow(4);
    ackPayloads.length = 0;
    advertiseWindow = false;
    const infoLegacy = await link.hello(1, 300);
    expect(infoLegacy.supportsWindow).toBe(false);

    const resLegacy = await link.captureLcdScreenshot();
    expect(Array.from(resLegacy.data)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
    ]);
    expect(ackPayloads[0]?.length).toBe(5);
    link.dispose();
  });

  it("delivers passive ZWDUMP > 2200 B immediately without triggering DMM probe", async () => {
    const ch1 = new Uint8Array(2400);
    ch1.fill(128);
    const settings = new Uint8Array(ZWDUMP_SETTINGS_LEN);
    const meas1 = new Uint8Array(ZWDUMP_MEAS_LEN);
    const meas2 = new Uint8Array(ZWDUMP_MEAS_LEN);
    const total = ZWDUMP_HEADER_LEN + ch1.length + ZWDUMP_STATE_LEN;
    const zwdump = new Uint8Array(total);
    zwdump.set(new TextEncoder().encode("ZWDUMP\0\0"), 0);
    const dv = new DataView(zwdump.buffer);
    dv.setUint32(8, 5, true);
    dv.setUint32(12, ZWDUMP_FLAG_FULL, true);
    dv.setUint32(16, ch1.length, true);
    dv.setUint32(20, 0, true);
    dv.setUint32(24, 1, true);
    dv.setUint32(28, 20_000_000, true);
    dv.setUint32(32, 1_000_000, true);
    dv.setUint32(40, crc32(ch1), true);
    dv.setUint32(48, ch1.length, true);
    dv.setUint32(52, 1024, true);
    dv.setUint32(56, Math.ceil(total / 1024), true);
    dv.setUint32(64, ZWDUMP_SETTINGS_LEN, true);
    dv.setUint32(68, crc32(settings), true);
    dv.setUint32(72, ZWDUMP_MEAS_LEN, true);
    dv.setUint32(76, crc32(meas1), true);
    dv.setUint32(80, ZWDUMP_MEAS_LEN, true);
    dv.setUint32(84, crc32(meas2), true);
    dv.setUint32(88, ZWDUMP_STATE_LEN, true);
    dv.setUint32(92, ZWDUMP_ENC_RAW, true);
    dv.setUint32(96, ch1.length, true);
    dv.setUint32(100, 1000, true);
    zwdump.set(ch1, ZWDUMP_HEADER_LEN);
    const stOff = ZWDUMP_HEADER_LEN + ch1.length;
    zwdump.set(settings, stOff);
    zwdump.set(meas1, stOff + ZWDUMP_SETTINGS_LEN);
    zwdump.set(meas2, stOff + ZWDUMP_SETTINGS_LEN + ZWDUMP_MEAS_LEN);

    const transport = new MockTransport();

    const passivePayloads: Uint8Array[] = [];
    const onSuspectedDmmStream = vi.fn();
    const link = new ZeeTweakLink(transport, {
      pushIdleMs: 5000,
      onPassiveData: (p) => passivePayloads.push(p),
      onSuspectedDmmStream,
    });

    // Feed in 64-byte chunks (like USB bulk transfers)
    for (let i = 0; i < zwdump.length; i += 64) {
      transport.emitRx(zwdump.subarray(i, Math.min(zwdump.length, i + 64)));
    }

    expect(onSuspectedDmmStream).not.toHaveBeenCalled();
    expect(passivePayloads.length).toBe(1);
    expect(passivePayloads[0]!.length).toBe(zwdump.length);
    link.dispose();
  });

  it("allows readPersistFlash on FPGA slot 0 (0x08087000..0x08095FFF) and rejects out-of-range windows", async () => {
    const transport = new MockTransport();
    const seenPersist: { addr: number; len: number }[] = [];
    const payload = new Uint8Array([1, 2, 3, 4]);

    transport.onHostFrame = (frame) => {
      if (frame.type === FRAME_PERSIST) {
        const dv = new DataView(frame.payload.buffer, frame.payload.byteOffset, frame.payload.byteLength);
        seenPersist.push({ addr: dv.getUint32(0, true), len: dv.getUint32(4, true) });
        const begin = new Uint8Array(10);
        const bdv = new DataView(begin.buffer);
        bdv.setUint8(0, FRAME_OK);
        bdv.setUint16(1, frame.seq, true);
        bdv.setUint8(3, FRAME_CONTAINER_FLASH);
        bdv.setUint16(4, 1024, true);
        bdv.setUint32(6, payload.length, true);
        queueMicrotask(() => transport.emitRx(packFrame(FRAME_PERSIST_BEGIN, frame.seq, begin)));
      } else if (frame.type === FRAME_DATA_ACK) {
        const dv = new DataView(frame.payload.buffer, frame.payload.byteOffset, frame.payload.byteLength);
        const nextExpected = dv.getUint16(2, true);
        if (nextExpected === 0) {
          queueMicrotask(() => transport.emitRx(packFrame(FRAME_DATA, 0, payload)));
        }
      }
    };

    const link = new ZeeTweakLink(transport);
    const res = await link.readPersistFlash(FPGA_SLOT0_BASE, 0xf000);
    expect(seenPersist).toEqual([{ addr: 0x08087000, len: 0xf000 }]);
    expect(Array.from(res.data)).toEqual([1, 2, 3, 4]);

    expect(() => link.readPersistFlash(0x08010000, 256)).toThrow(RangeError);
    expect(() => link.readPersistFlash(0x08095000, 0x2000)).toThrow(RangeError);
    expect(() => link.readPersistFlash(0x080ff000, 256)).toThrow(RangeError);
    link.dispose();
  });
});
