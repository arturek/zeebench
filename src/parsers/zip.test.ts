import { describe, expect, it } from "vitest";
import { crc32 } from "../protocol/crc.ts";
import { buildZipArchive, listZipEntryNames, readZipArchive } from "./zip.ts";

const encode = (value: string) => new TextEncoder().encode(value);
const files = [
  { name: "version", data: encode("2") },
  { name: "segments/0/µ", data: encode("abcd") },
];

// Model a streaming writer: zero local sizes, descriptor following the compressed bytes.
async function deflatedZip(data: Uint8Array<ArrayBuffer>, declaredSize = data.length) {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const descriptor = new Uint8Array(16);
  const fields = new DataView(descriptor.buffer);
  fields.setUint32(0, 0x08074b50, true);
  fields.setUint32(4, crc32(data), true);
  fields.setUint32(8, compressed.length, true);
  fields.setUint32(12, declaredSize, true);

  const payload = new Uint8Array(compressed.length + descriptor.length);
  payload.set(compressed);
  payload.set(descriptor, compressed.length);
  const zip = buildZipArchive([{ name: "metadata", data: payload }]);
  const view = new DataView(zip.buffer);
  const directory = view.getUint32(zip.length - 6, true);
  view.setUint16(6, 8, true);
  view.setUint16(8, 8, true);
  zip.fill(0, 14, 26);
  view.setUint16(directory + 8, 8, true);
  view.setUint16(directory + 10, 8, true);
  zip.set(descriptor.subarray(4), directory + 16);
  return zip;
}

describe("readZipArchive", () => {
  it("reads stored entries with a trailing comment and non-zero byte offset", async () => {
    const stored = buildZipArchive(files);
    const zip = new Uint8Array(3 + stored.length + 32).subarray(3);
    zip.set(stored);
    zip[stored.length - 2] = 32;
    zip.set(encode("PK\x05\x06"), stored.length);
    expect(listZipEntryNames(zip)).toEqual(files.map(f => f.name));
    expect(await readZipArchive(zip, { maxEntries: 2, maxTotalBytes: 5 }))
      .toEqual(new Map(files.map(f => [f.name, f.data])));
  });

  it("reads raw Deflate entries with data descriptors", async () => {
    const data = encode("hello".repeat(40000));
    const entries = await readZipArchive(await deflatedZip(data));
    expect(entries.get("metadata")?.every((byte, i) => byte === data[i])).toBe(true);
    expect(entries.get("metadata")?.length).toBe(data.length);
  });

  it("rejects output exceeding declared size during inflation", async () => {
    const zip = await deflatedZip(encode("hello".repeat(40000)), 1);
    await expect(readZipArchive(zip, { maxTotalBytes: 1 })).rejects.toThrow(/declared size/);
  });

  it("checks CRC against the actual bytes", async () => {
    const zip = buildZipArchive(files);
    zip[30 + "version".length] = 0;
    await expect(readZipArchive(zip)).rejects.toThrow(/CRC/);
  });

  it("limits both entry count and cumulative uncompressed size", async () => {
    const zip = buildZipArchive(files);
    await expect(readZipArchive(zip, { maxEntries: 1 })).rejects.toThrow(/count exceeds limit/);
    await expect(readZipArchive(zip, { maxTotalBytes: 4 })).rejects.toThrow(/size exceeds limit/);
  });

  it("rejects duplicate names and truncated directories", async () => {
    await expect(readZipArchive(buildZipArchive([...files, ...files]))).rejects.toThrow(/duplicate/);
    await expect(readZipArchive(buildZipArchive(files).subarray(0, -1))).rejects.toThrow(/footer/);
  });
});
