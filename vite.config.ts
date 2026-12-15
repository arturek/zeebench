/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { offlineWorkbench } from "./scripts/offline-workbench.ts";

// Workers Builds deploys prod to production and all other branches to previews.
const branch = process.env.WORKERS_CI_BRANCH;
const preview = Boolean(branch && branch !== "prod");

export default defineConfig({
  define: {
    "import.meta.env.PREVIEW_BUILD": preview,
  },
  plugins: [
    react(),
    preview && {
      name: "zeebench-preview-title",
      transformIndexHtml(html) {
        return html.replace("<title>", "<title>[Preview] ");
      },
    },
    offlineWorkbench(),
  ],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    globals: true,
  },
});
