import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The shared Vite setup, as in the other Koelony frontends: React and Tailwind 4. The extension's
 * two kinds of output (pages and the service worker; one IIFE per content script) are built by
 * scripts/build.ts on top of this file, and the previews by scripts/preview.ts.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // onnxruntime-web is bundled into the ASR worker; pre-bundling it only slows dev down.
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  worker: { format: "es" },
  build: { target: "chrome121", cssMinify: true },
});
