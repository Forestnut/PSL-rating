import { assertSafeConfig, readConfig } from "./config";
import { createApp } from "./app";

const config = readConfig();
assertSafeConfig(config);
const app = await createApp(config);
await app.listen(config.port, config.host);
console.log(
  `FaceLab API on http://${config.host}:${config.port} — ${config.password ? "password required" : "no password (loopback only)"}`,
);
