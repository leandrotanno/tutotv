/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = env.VITE_API_TARGET || "http://127.0.0.1:3000";
  return {
    base: env.VITE_BASE_PATH || "/tutotv/",
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        "/health": { target, changeOrigin: true },
        "/healthz": { target, changeOrigin: true },
        "/tutotv/api": { target, changeOrigin: true },
        "/tutotv/ws": { target, changeOrigin: true, ws: true },
        "/api": { target, changeOrigin: true },
        "/ws": { target, changeOrigin: true, ws: true },
      },
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test/setup.ts"],
    },
  };
});
