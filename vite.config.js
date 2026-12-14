// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
import { defineConfig } from "vite";

export default defineConfig({
  root: ".",
  build: { outDir: "dist", rollupOptions: { input: { main: "index.html", popup: "popup.html" } } },
  server: { port: 1420, strictPort: true },
  clearScreen: false,
});
