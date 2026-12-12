/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { offlineWorkbench } from "./scripts/offline-workbench.ts";

export default defineConfig({
  plugins: [react(), offlineWorkbench()],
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
