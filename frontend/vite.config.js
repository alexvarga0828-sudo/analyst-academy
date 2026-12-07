import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const STATIC = !!process.env.VITE_STATIC;

// In dev, Vite serves the UI on :5173 and forwards /api to FastAPI on :8000.
// `host: true` lets a phone on the same Wi-Fi open http://<your-computer-ip>:5173
//
// VITE_STATIC=1 (see ../build_static.sh) builds a no-server web version into
// dist-static/ with relative paths and stable file names, for static hosting.
export default defineConfig({
  plugins: [react()],
  base: STATIC ? "./" : "/",
  server: {
    host: true,
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  build: STATIC
    ? {
        outDir: "dist-static",
        chunkSizeWarningLimit: 2000,
        rollupOptions: {
          output: {
            entryFileNames: "assets/app.js",
            chunkFileNames: "assets/[name].js",
            assetFileNames: "assets/[name][extname]",
          },
        },
      }
    : { chunkSizeWarningLimit: 2000 },
});
