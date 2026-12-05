/**
 * CRC-16/CCITT-FALSE, IEEE CRC-32, and JAMCRC-32 implementations.
 */

/**
 * CRC-16/CCITT-FALSE: init 0xFFFF, poly 0x1021, MSB-first, no final XOR.
 * Used by the ZeeTweak 5.x wire framing layer.
 */
export function crc16CcittFalse(data: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= (data[i] ?? 0) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * CRC-16/XMODEM: init 0x0000, poly 0x1021, MSB-first, no final XOR.
 * Used by XMODEM-1K blocks when flashing WinnerMicro W806 firmware.
 */
export function crc16Xmodem(data: Uint8Array): number {
  let crc = 0x0000;
  for (let i = 0; i < data.length; i++) {
    crc ^= (data[i] ?? 0) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Standard IEEE 802.3 CRC-32 (matching zlib.crc32).
 * Used to verify ZWSHOT, ZWDUMP, and ZWFLSH container payloads.
 */
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    const idx = (c ^ (data[i] ?? 0)) & 0xff;
    c = (CRC32_TABLE[idx] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * JAMCRC-32 (IEEE CRC-32 without final bitwise inversion).
 * Used by W806/Zeeweii `.fls` firmware container headers and bodies.
 */
export function jamCrc32(data: Uint8Array): number {
  return (crc32(data) ^ 0xffffffff) >>> 0;
}
