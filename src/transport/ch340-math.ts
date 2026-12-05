/**
 * WCH CH340/CH341 baud rate divisor & prescaler calculation.
 *
 * Uses the 48 MHz internal clock formula:
 *   baud = 48_000_000 / (2^(12 - 3*ps - fact) * div)
 *   ps in [0..3], fact in {0, 1}, div in [fact ? 9 : 2, 256]
 *   low  = 0x80 | (fact << 2) | ps   (bit 7 disables 32-byte RX holdback)
 *   high = (256 - div) & 0xFF
 *   val  = (high << 8) | low
 */

export const CH340_CLOCK_HZ = 48_000_000;

export interface Ch340Divisor {
  /** 16-bit value written to register 0x1312. */
  val: number;
  /** Actual achieved baud rate in bps. */
  actual: number;
  /** Relative frequency error (0.0016 = 0.16%). */
  err: number;
  ps: number;
  fact: number;
  div: number;
}

export function calcCh340Divisor(baudRate: number): Ch340Divisor {
  if (!Number.isFinite(baudRate) || baudRate <= 0) {
    throw new RangeError(`Invalid CH340 baud rate: ${baudRate}`);
  }
  let best: Ch340Divisor | null = null;
  for (let ps = 0; ps <= 3; ps++) {
    for (let fact = 0; fact <= 1; fact++) {
      const clkDiv = 1 << (12 - 3 * ps - fact);
      const base = CH340_CLOCK_HZ / clkDiv;
      const div = Math.round(base / baudRate);
      const minDiv = fact !== 0 ? 9 : 2;
      if (div < minDiv || div > 256) continue;
      const actual = base / div;
      const err = Math.abs(actual - baudRate) / baudRate;
      if (
        best === null ||
        err < best.err - 1e-6 ||
        (Math.abs(err - best.err) <= 1e-6 && fact < best.fact)
      ) {
        const low = 0x80 | (fact << 2) | ps;
        const high = (256 - div) & 0xff;
        best = { val: (high << 8) | low, actual, err, ps, fact, div };
      }
    }
  }
  if (!best) {
    throw new RangeError(`Unsupported CH340 baud rate: ${baudRate}`);
  }
  return best;
}
