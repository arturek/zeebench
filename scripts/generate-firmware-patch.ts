import { mkdir, open, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectPatchApplication } from "../src/firmware/application.ts";
import { isReleaseId, MAX_INPUT_BYTES, patchPath, type PatchBase, type PatchRelease } from "../src/firmware/catalog.ts";
import { verifyPatchedApplication } from "../src/firmware/zwp1.ts";
import { sha256Hex } from "../src/parsers/fls.ts";
import { encodeZwp1 } from "./encode-zwp1.ts";

async function readInput(path: string) {
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_INPUT_BYTES) throw new Error("Expected an FLS file of at most 1 MiB");
    const bytes = new Uint8Array(stat.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error("Firmware input ended during read");
      offset += bytesRead;
    }
    if ((await handle.stat()).size !== stat.size) throw new Error("Firmware input changed during read");
    return bytes;
  } finally {
    await handle.close();
  }
}

async function main() {
  const [basePath, targetPath, id, privateDirectory, ...extra] = process.argv.slice(2);
  if (!basePath || !targetPath || !id || !isReleaseId(id) || !privateDirectory || extra.length) {
    throw new Error("Usage: npm run firmware:patch -- <base.fls> <target.fls> <release-id> <existing-private-directory>");
  }
  const destination = await realpath(privateDirectory);
  for (const repo of ["../", "../../zeebench-firmware", "../../ZeeTweak"]) {
    const repoPath = fileURLToPath(new URL(repo, import.meta.url));
    const fromRepo = relative(repoPath, destination);
    if (!fromRepo || (!isAbsolute(fromRepo) && fromRepo !== ".." && !fromRepo.startsWith(`..${sep}`))) {
      throw new Error("Select a private output directory outside the firmware and application repositories");
    }
  }
  const base = await inspectPatchApplication(await readInput(basePath), "base.fls");
  const target = await inspectPatchApplication(await readInput(targetPath), "target.fls");
  const { patch, ...stats } = encodeZwp1(base.stream, target.stream);
  const patchSha256 = await sha256Hex(patch);
  const baseMetadata = {
    baseAppBytes: base.stream.length, baseAppSha256: base.sha256,
    patchPath: patchPath(id, patchSha256), patchBytes: patch.length, patchSha256,
  };
  const metadata = { id, appBytes: target.stream.length, appSha256: target.sha256, bases: [baseMetadata] };
  const entry: PatchBase = { label: "", downloadPageUrl: "", ...baseMetadata };
  // Only locally verified byte metadata is generated. Publication fields require release review.
  const candidate: PatchRelease = {
    ...metadata, bases: [entry], label: "", model: "DSO3D12", hardwareRevisions: [],
    notes: "", sourceUrl: "", buildInstructionsUrl: "", noticesUrl: "",
  };
  const result = await verifyPatchedApplication(base, patch, candidate, entry);
  if (result.stream.some((byte, i) => byte !== target.stream[i])) {
    throw new Error("Round trip differs from the target application");
  }
  const output = resolve(destination, id);
  await mkdir(output, { mode: 0o700 });
  await writeFile(resolve(output, `${patchSha256}.zwpatch`), patch, { flag: "wx", mode: 0o600 });
  await writeFile(resolve(output, "candidate.json"), JSON.stringify(metadata, null, 2) + "\n",
    { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({ output, ...metadata, ...stats }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
