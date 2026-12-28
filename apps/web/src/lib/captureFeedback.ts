/**
 * Lightweight, dependency-free audio & haptic feedback controller for hands-free 3D face scanning.
 *
 * Uses pure Web Audio API oscillators + `navigator.vibrate`, with safe guards for SSR, iOS Safari
 * (no `vibrate`), muted state, and autoplay-policy unlock on first user gesture.
 */

export interface AudioParamLike {
  setValueAtTime(value: number, startTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
}

export interface OscillatorNodeLike {
  type: OscillatorType;
  frequency: AudioParamLike;
  connect(destination: unknown): void;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface GainNodeLike {
  gain: AudioParamLike;
  connect(destination: unknown): void;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state?: string;
  readonly destination: unknown;
  createOscillator(): OscillatorNodeLike;
  createGain(): GainNodeLike;
  resume?: () => Promise<void>;
  close?: () => Promise<void>;
}

export interface CaptureFeedbackController {
  unlock(): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  playTick(nowMs?: number): boolean;
  playSideComplete(nowMs?: number): boolean;
  playScanComplete(nowMs?: number): boolean;
  dispose(): void;
}

export interface CaptureFeedbackOptions {
  initialMuted?: boolean;
  tickCooldownMs?: number;
  audioContextFactory?: () => AudioContextLike | null;
  vibrate?: ((pattern: number | number[]) => boolean) | null;
  now?: () => number;
}

function defaultAudioContextFactory(): AudioContextLike | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  if (typeof Ctor !== "function") return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function defaultVibrate(pattern: number | number[]): boolean {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
  try {
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}

function scheduleTone(
  ctx: AudioContextLike,
  opts: {
    startFreq: number;
    endFreq?: number;
    startTime: number;
    durationSec: number;
    peakGain: number;
    type?: OscillatorType;
  },
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.startFreq, opts.startTime);
  if (opts.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(opts.endFreq, opts.startTime + opts.durationSec);
  }
  gain.gain.setValueAtTime(0.0001, opts.startTime);
  gain.gain.exponentialRampToValueAtTime(opts.peakGain, opts.startTime + Math.min(0.012, opts.durationSec * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, opts.startTime + opts.durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(opts.startTime);
  osc.stop(opts.startTime + opts.durationSec + 0.015);
}

/** Creates an SSR- and iOS-safe controller for throttled scan ticks, side completion cues, and completion chord. */
export function createCaptureFeedback(options: CaptureFeedbackOptions = {}): CaptureFeedbackController {
  let muted = Boolean(options.initialMuted);
  const tickCooldownMs = Math.max(0, options.tickCooldownMs ?? 180);
  const audioFactory = options.audioContextFactory ?? defaultAudioContextFactory;
  const vibrateFn = options.vibrate === undefined ? defaultVibrate : options.vibrate;
  const nowFn = options.now ?? (() => Date.now());

  let ctx: AudioContextLike | null = null;
  let lastTickMs = -Infinity;
  let disposed = false;

  const ensureContext = (): AudioContextLike | null => {
    if (disposed) return null;
    if (!ctx) {
      try {
        ctx = audioFactory();
      } catch {
        ctx = null;
      }
    }
    if (ctx && ctx.state === "suspended" && typeof ctx.resume === "function") {
      try {
        void Promise.resolve(ctx.resume()).catch(() => undefined);
      } catch {
        /* ignore resume failures before user gesture */
      }
    }
    return ctx;
  };

  const emitVibrate = (pattern: number | number[]) => {
    if (!vibrateFn) return;
    try {
      vibrateFn(pattern);
    } catch {
      /* ignore blocked haptics */
    }
  };

  return {
    unlock() {
      if (disposed) return;
      ensureContext();
    },

    setMuted(nextMuted: boolean) {
      muted = Boolean(nextMuted);
    },

    isMuted() {
      return muted;
    },

    playTick(nowMs = nowFn()): boolean {
      if (disposed || muted) return false;
      if (nowMs - lastTickMs < tickCooldownMs) return false;
      lastTickMs = nowMs;

      const audio = ensureContext();
      if (audio) {
        try {
          scheduleTone(audio, {
            startFreq: 880,
            endFreq: 1040,
            startTime: audio.currentTime,
            durationSec: 0.028,
            peakGain: 0.045,
          });
        } catch {
          /* ignore audio scheduling errors */
        }
      }
      emitVibrate(12);
      return true;
    },

    playSideComplete(): boolean {
      if (disposed || muted) return false;

      const audio = ensureContext();
      if (audio) {
        try {
          const t0 = audio.currentTime;
          scheduleTone(audio, {
            startFreq: 660,
            startTime: t0,
            durationSec: 0.07,
            peakGain: 0.085,
          });
          scheduleTone(audio, {
            startFreq: 880,
            startTime: t0 + 0.095,
            durationSec: 0.07,
            peakGain: 0.085,
          });
        } catch {
          /* ignore audio scheduling errors */
        }
      }
      emitVibrate([40, 60, 40]);
      return true;
    },

    playScanComplete(): boolean {
      if (disposed || muted) return false;

      const audio = ensureContext();
      if (audio) {
        try {
          const t0 = audio.currentTime;
          const notes = [523.25, 659.25, 783.99];
          notes.forEach((freq, idx) => {
            scheduleTone(audio, {
              startFreq: freq,
              startTime: t0 + idx * 0.065,
              durationSec: 0.18,
              peakGain: 0.085,
            });
          });
        } catch {
          /* ignore audio scheduling errors */
        }
      }
      emitVibrate([35, 50, 75]);
      return true;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (ctx && typeof ctx.close === "function") {
        try {
          void Promise.resolve(ctx.close()).catch(() => undefined);
        } catch {
          /* ignore close failures */
        }
      }
      ctx = null;
    },
  };
}
