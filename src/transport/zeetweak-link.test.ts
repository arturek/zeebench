import { describe, expect, it } from "vitest";
import { FS9922_BAUD_RATE, type DmmReading } from "../parsers/fs9922.ts";
import {
  CAP_FLASH,
  FRAME_BAUD_STATUS,
  FRAME_BUSY,
  FRAME_CONTAINER_LCD_SCREENSHOT,
  FRAME_DATA,
  FRAME_DATA_ACK,
  FRAME_ERROR,
  FRAME_HELLO,
  FRAME_INFO,
  FRAME_LCD_SCREENSHOT,
  FRAME_LCD_SHOT_BEGIN,
  FRAME_OK,
  FRAME_SET_BAUD,
  FrameParser,
  packFrame,
  type ParsedFrame,
} from "../protocol/frame.ts";
import { calcCh340Divisor, type Ch340Divisor } from "./ch340-math.ts";
import type { ByteTransport } from "./ch340.ts";
import {
  ZeeTweakLink,
  ackTimeoutMs,
  midFrameIdleTimeoutMs,
} from "./zeetweak-link.ts";

class MockTransport implements ByteTransport {
  baudRate = 115200;
  readonly deviceLabel = "1a86:7523 (Mock)";
  readonly chipVersion = "35 00";
  isConnected = true;

  private readonly dataListeners = new Set<(chunk: Uint8Array) => void>();
  private readonly disconnectListeners = new Set<(reason?: string) => void>();
  private readonly txParser = new FrameParser();
  onHostFrame?: (frame: ParsedFrame) => void;

  async write(bytes: Uint8Array): Promise<void> {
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
});
