import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import { pickCloudEnv } from "./src/lib/cloud";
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

const cloudEnv = pickCloudEnv(
  loadEnv(process.env.NODE_ENV ?? "development", fileURLToPath(new URL("../..", import.meta.url)), [
    "FACELAB_SUPABASE_",
    "FACELAB_AUTH_",
  ]),
);

// Link previews (Open Graph) need an absolute image address. Vercel names the production domain at
// build time; anywhere else it can be given by hand (FACELAB_SITE_URL). Left empty, the address stays
// relative, which a browser tab does not mind and a link preview ignores.
const siteUrl = (
  process.env.FACELAB_SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "")
).replace(/\/+$/, "");

export default defineConfig({
  plugins: [
    react(),
    { name: "facelab-site-url", transformIndexHtml: (html: string) => html.replaceAll("%SITE_URL%", siteUrl) },
  ],
  // `.env.local` lives at the repository root. Exactly two public cloud values are compiled into the
  // browser bundle, picked by name (see `pickCloudEnv`); no variable is exposed by a shared prefix.
  define: { __FACELAB_CLOUD__: JSON.stringify(cloudEnv) },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: { host, port: 3000, proxy },
  preview: { host, port: 3000, proxy },
  build: {
    outDir: "dist",
    sourcemap: true,
    rolldownOptions: {
      output: {
        // The framework changes rarely, the app on every deploy: separate files let a returning visitor
        // keep the first from cache and fetch only the second.
        codeSplitting: {
          groups: [
            {
              name: "vendor-react",
              test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
              priority: 20,
            },
            {
              name: "vendor-motion",
              test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
  },
});
