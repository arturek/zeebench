import { MAX_INPUT_BYTES, type PatchBase } from "./catalog.ts";

export async function downloadFirmwarePatch(origin: string, base: PatchBase, signal: AbortSignal) {
  const url = new URL(base.patchPath, origin);
  if (url.origin !== origin || url.pathname !== base.patchPath || url.search || url.hash) {
    throw new Error("Firmware patch URL is outside the configured catalog origin");
  }
  if (!Number.isInteger(base.patchBytes) || base.patchBytes < 1 || base.patchBytes > MAX_INPUT_BYTES) {
    throw new Error("Invalid patch download size");
  }
  const response = await fetch(url, {
    mode: "cors", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", signal,
  });
  const reader = response.body?.getReader();
  if (!reader) throw new Error(`Patch response has no body (HTTP ${response.status})`);
  try {
    if (!response.ok) throw new Error(`Patch download failed (HTTP ${response.status})`);
    if (response.headers.get("content-type")?.toLowerCase().includes("text/html")) {
      throw new Error("Patch host returned an HTML page");
    }
    // Content-Length describes the encoded HTTP body when compression is used.
    const length = response.headers.get("content-length");
    if (length !== null && !response.headers.get("content-encoding") && Number(length) > MAX_INPUT_BYTES) {
      throw new Error("Patch exceeds the download size limit");
    }
    const patch = new Uint8Array(base.patchBytes);
    let offset = 0;
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > patch.length - offset) throw new Error("Patch exceeds the expected download size");
      patch.set(value, offset);
      offset += value.length;
    }
    signal.throwIfAborted();
    if (offset !== patch.length) throw new Error("Patch download is incomplete");
    return patch;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
