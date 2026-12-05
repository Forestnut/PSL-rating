import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The AI routes live in apps/api (NestJS). In development and `vite preview` the browser keeps calling
// /api/* on this origin and Vite forwards it, so the app never needs to know the API's address.
const api = (process.env.FACELAB_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "");
const proxy = { "/api": { target: api, changeOrigin: true } };
// The proxy hands every /api request to the API as if it came from this machine. So the web server
// listens on this machine only, unless the API has a password and the person asks for more:
// FACELAB_WEB_HOST=0.0.0.0 (a container, a phone on the same network).
const host = process.env.FACELAB_WEB_HOST ?? "127.0.0.1";

export default defineConfig({
  plugins: [react()],
  // `.env.local` lives at the repository root. Only the two public cloud values are exposed to the
  // browser (the project URL and the publishable key); nothing else from the environment is.
  envDir: fileURLToPath(new URL("../..", import.meta.url)),
  envPrefix: ["VITE_", "FACELAB_SUPABASE_"],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: { host, port: 3000, proxy },
  preview: { host, port: 3000, proxy },
  build: { outDir: "dist", sourcemap: true },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
  },
});
