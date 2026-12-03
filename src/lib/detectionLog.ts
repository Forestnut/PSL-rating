/**
 * Routing for what the MediaPipe / TensorFlow Lite WASM runtime writes to stderr.
 *
 * Emscripten sends the runtime's stderr to `console.error`, whatever the line says. TensorFlow Lite
 * announces normal progress there: "INFO: Created TensorFlow Lite XNNPACK delegate for CPU." appears
 * on the first inference of every model instance, on the CPU *and* the GPU delegate. A healthy
 * detection therefore printed an error, and the Next.js development overlay reported it as an
 * application error ("1 Issue") although landmarks had been placed.
 *
 * The runtime's own severity prefix decides the level here: informational lines go to
 * `console.info`, warnings to `console.warn`, and only errors — or lines without a recognised
 * prefix — stay on `console.error`. Nothing is dropped: every routed line is also kept for the
 * copyable diagnostics report.
 *
 * How the hook works: the Emscripten glue runs `var err = console.error.bind(console)` when the WASM
 * module is instantiated, so the function that is `console.error` *at that moment* receives the
 * runtime's stderr for the lifetime of the instance. `withNativeLogRouting` swaps the router in for
 * that moment only and restores the previous function afterwards. Wrapping the synchronous
 * `detect()` call as well keeps the routing working should the glue ever look `console.error` up at
 * call time instead.
 */

export type NativeLogLevel = "info" | "warning" | "error";

export interface NativeLogEntry {
  level: NativeLogLevel;
  text: string;
}

/**
 * Severity of one runtime line, read from the prefix the runtime itself wrote.
 *
 *  - TensorFlow Lite's logger: `INFO: …`, `WARNING: …`, `ERROR: …`.
 *  - glog / absl: `I1111 20:48:54.451000 …`, `W…`, `E…`, `F…` (letter, date digits, time).
 *
 * Anything without a recognised informational or warning prefix is an error. An unknown line is
 * never downgraded: hiding a real failure would be worse than one extra red line.
 */
export const classifyNativeLogLine = (text: string): NativeLogLevel => {
  const line = text.trimStart();
  if (/^(INFO|VERBOSE|DEBUG):/.test(line) || /^[IDV]\d{4,8} \d\d:\d\d:\d\d/.test(line)) return "info";
  if (/^WARNING:/.test(line) || /^W\d{4,8} \d\d:\d\d:\d\d/.test(line)) return "warning";
  return "error";
};

type ConsoleMethod = (...args: unknown[]) => void;

const RECENT_LIMIT = 40;
const TEXT_LIMIT = 400;

const recent: { seq: number; entry: NativeLogEntry }[] = [];
let sequence = 0;
/** The exact `console.error` function that was in place when routing started; put back afterwards. */
let replaced: ConsoleMethod | null = null;
let depth = 0;

const remember = (entry: NativeLogEntry) => {
  sequence += 1;
  recent.push({ seq: sequence, entry });
  if (recent.length > RECENT_LIMIT) recent.splice(0, recent.length - RECENT_LIMIT);
};

const describe = (args: unknown[]): string => {
  const text = args
    .map((arg) => (typeof arg === "string" ? arg : arg instanceof Error ? `${arg.name}: ${arg.message}` : String(arg)))
    .join(" ");
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}…` : text;
};

/**
 * Sends a real error to the page's `console.error`. Outside a routing window that is whatever the
 * page uses (for example the development overlay's wrapper); inside one, `console.error` is the
 * router itself, so the function it replaced is called instead.
 */
const forwardError: ConsoleMethod = (...args) => {
  if (typeof console === "undefined") return;
  if (console.error !== routeNativeLog) console.error(...args);
  else replaced?.apply(console, args);
};

/**
 * The function the WASM runtime ends up calling for every stderr line. Its identity is stable, so a
 * runtime instance that bound it keeps being routed after `console.error` has been restored.
 */
const routeNativeLog: ConsoleMethod = (...args) => {
  if (typeof args[0] !== "string") {
    forwardError(...args);
    return;
  }
  const level = classifyNativeLogLine(args[0]);
  remember({ level, text: describe(args) });
  if (level === "info") console.info(...args);
  else if (level === "warning") console.warn(...args);
  else forwardError(...args);
};

const install = () => {
  if (typeof console === "undefined") return;
  if (depth === 0 && console.error !== routeNativeLog) {
    replaced = console.error;
    console.error = routeNativeLog;
  }
  depth += 1;
};

const uninstall = () => {
  if (typeof console === "undefined") return;
  depth = Math.max(0, depth - 1);
  // Only undo what this module did: if something else replaced `console.error` meanwhile, leave it alone.
  if (depth === 0 && console.error === routeNativeLog && replaced) console.error = replaced;
};

/** Routes runtime stderr while an asynchronous task runs — used around model creation, when the WASM module binds its stderr. */
export const withNativeLogRouting = async <T>(task: () => Promise<T>): Promise<T> => {
  install();
  try {
    return await task();
  } finally {
    uninstall();
  }
};

/** Routes runtime stderr during a synchronous call — used around `detect()`. */
export const withNativeLogRoutingSync = <T>(task: () => T): T => {
  install();
  try {
    return task();
  } finally {
    uninstall();
  }
};

/** A position in the runtime log; pass it to `nativeLogSince` to read only what was written afterwards. */
export const nativeLogMark = (): number => sequence;

/** Runtime lines written after `mark` (at most the last 40 are retained). Contains no image data. */
export const nativeLogSince = (mark = 0): NativeLogEntry[] =>
  recent.filter((item) => item.seq > mark).map((item) => item.entry);

export const clearNativeLog = (): void => {
  recent.length = 0;
};
