/** A static file server with path mounts and a few response headers the harness needs. */
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".glb": "model/gltf-binary",
  ".task": "application/octet-stream",
  ".data": "application/octet-stream",
};

export interface StaticServer {
  url: string;
  close(): Promise<void>;
}

/**
 * `mounts` maps a URL prefix to a directory or to a single file; longer prefixes win.
 * `isolate` adds the COOP/COEP headers that make the page cross-origin isolated, which
 * `performance.measureUserAgentSpecificMemory()` requires.
 */
export const serveStatic = (
  mounts: Record<string, string>,
  options: { isolate?: boolean } = {},
): Promise<StaticServer> =>
  new Promise((resolve) => {
    const prefixes = Object.keys(mounts).sort((a, b) => b.length - a.length);
    const server = http.createServer((request, response) => {
      const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
      for (const prefix of prefixes) {
        if (!pathname.startsWith(prefix)) continue;
        const target = mounts[prefix];
        const isFile = existsSync(target) && statSync(target).isFile();
        const file = isFile ? target : path.join(target, pathname.slice(prefix.length));
        if (!isFile && !path.resolve(file).startsWith(path.resolve(target))) break;
        if (!existsSync(file) || !statSync(file).isFile()) continue;
        const headers: Record<string, string | number> = {
          "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
          "content-length": statSync(file).size,
          "cache-control": "no-store",
        };
        if (options.isolate) {
          headers["cross-origin-opener-policy"] = "same-origin";
          headers["cross-origin-embedder-policy"] = "require-corp";
          headers["cross-origin-resource-policy"] = "same-origin";
        }
        response.writeHead(200, headers);
        if (request.method === "HEAD") response.end();
        else createReadStream(file).pipe(response);
        return;
      }
      response.writeHead(404, { "content-type": "text/plain" }).end("not found");
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
