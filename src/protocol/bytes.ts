/**
 * Byte array manipulation helpers.
 */

export function concatBytes(arrays: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const arr of arrays) {
    total += arr.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

export function toHex(bytes: Uint8Array, maxBytes = 32): string {
  const slice = bytes.subarray(0, maxBytes);
  let text = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(" ");
  if (bytes.length > maxBytes) {
    text += ` ... (+${bytes.length - maxBytes} B)`;
  }
  return text;
}

export function asciiMatches(bytes: Uint8Array, offset: number, ascii: string): boolean {
  if (offset < 0 || offset + ascii.length > bytes.length) {
    return false;
  }
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
