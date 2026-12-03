import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The AI routes live in apps/api (NestJS). In development and `vite preview` the browser keeps calling
// /api/* on this origin and Vite forwards it, so the app never needs to know the API's address.
const api = (process.env.FACELAB_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "");
const proxy = { "/api": { target: api, changeOrigin: true } };

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: { host: "0.0.0.0", port: 3000, proxy },
  preview: { host: "0.0.0.0", port: 3000, proxy },
  build: { outDir: "dist", sourcemap: true },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
  },
});
