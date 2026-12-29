import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

// Keep public files explicit. A future download in public/ shouldn't silently
// become part of every installation.
const publicFiles = [
  "manifest.webmanifest",
  "favicon.svg",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "dso3d12-help.html",
  "privacy.html",
  "help/help.css",
  "help/help.js",
  "help/index.html",
  "help/connection.html",
  "help/capture.html",
  "help/viewport.html",
  "help/math.html",
  "help/protocol-decoder.html",
  "help/tools.html",
  "help/inspector.html",
  "help/gallery.html",
  "help/dmm.html",
  "help/remote.html",
  "help/more.html",
];

export function offlineWorkbench(): Plugin {
  return {
    name: "zeebench-offline",
    apply: "build",
    writeBundle({ dir }, bundle) {
      if (!dir) throw new Error("Missing Vite output directory");
      const entry = Object.values(bundle).find((file) => file.type === "chunk" && file.isEntry);
      if (!entry) throw new Error("Missing workbench entry point");
      const assets = Object.keys(bundle).filter((name) => /^assets\/.+\.(css|js)$/.test(name)).sort();
      const files = ["index.html", ...publicFiles, ...assets];
      const paths = files.map((name) => name === "index.html" ? "/" : `/${name}`);
      const worker = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
      const hash = createHash("sha256").update(worker);
      for (const file of files) {
        hash.update(file).update(readFileSync(join(dir, file)));
      }
      const version = hash.digest("hex").slice(0, 20);
      const config = { version, paths, entry: `/${entry.fileName}` };
      writeFileSync(join(dir, "sw.js"), `const shell = ${JSON.stringify(config)};\n${worker}`);
    },
  };
}
