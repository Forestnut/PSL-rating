/** Starts the production build of the app on a free port, or points at one that is already running. */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { REPO_ROOT, env } from "./env";

export interface AppServer {
  baseUrl: string;
  stop(): Promise<void>;
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const waitUntilUp = async (
  url: string,
  child: ChildProcess | null,
  log: () => string,
  timeoutMs = 60_000,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null)
      throw new Error(`The app server exited with code ${child.exitCode}.\n${log()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (response.status < 500) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`The app did not answer at ${url} within ${timeoutMs / 1000} s.\n${log()}`);
};

export const startApp = async (): Promise<AppServer> => {
  if (env.baseUrl) {
    const baseUrl = env.baseUrl.replace(/\/$/, "");
    await waitUntilUp(baseUrl, null, () => "FACELAB_BASE_URL was given, so no server was started.", 15_000);
    return { baseUrl, stop: async () => undefined };
  }
  if (!existsSync(path.join(REPO_ROOT, "dist", "index.html"))) {
    throw new Error(
      "There is no production build (dist/index.html). Run `pnpm build` first, or use `pnpm test:e2e`, which builds.",
    );
  }
  const port = env.port ?? (await freePort());
  const output: string[] = [];
  const child = spawn(
    process.execPath,
    [
      path.join(REPO_ROOT, "node_modules", "vite", "bin", "vite.js"),
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, NODE_ENV: "production" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitUntilUp(baseUrl, child, () => output.join("").slice(-2000));
  } catch (error) {
    child.kill();
    throw error;
  }
  return {
    baseUrl,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill();
        setTimeout(() => child.kill("SIGKILL"), 5000).unref();
      }),
  };
};
