import { describe, expect, it, vi } from "vitest";
import { createCaptureFeedback, type AudioContextLike } from "../src/lib/captureFeedback";

function makeFakeAudioContext() {
  const startedFreqs: number[] = [];
  const resume = vi.fn(async () => undefined);
  const close = vi.fn(async () => undefined);
  const ctx: AudioContextLike = {
    currentTime: 0,
    state: "suspended",
    destination: {},
    createOscillator() {
      return {
        type: "sine",
        frequency: {
          setValueAtTime: (freq: number) => {
            startedFreqs.push(freq);
          },
          exponentialRampToValueAtTime: () => undefined,
        },
        connect: () => undefined,
        start: () => undefined,
        stop: () => undefined,
      };
    },
    createGain() {
      return {
        gain: {
          setValueAtTime: () => undefined,
          exponentialRampToValueAtTime: () => undefined,
        },
        connect: () => undefined,
      };
    },
    resume,
    close,
  };
  return { ctx, startedFreqs, resume, close };
}

describe("captureFeedback", () => {
  it("operates safely as a no-op in SSR/Node without AudioContext or navigator.vibrate", () => {
    const fb = createCaptureFeedback({
      audioContextFactory: () => null,
      vibrate: null,
    });
    expect(() => fb.unlock()).not.toThrow();
    expect(fb.playTick(100)).toBe(true);
    expect(fb.playSideComplete()).toBe(true);
    expect(fb.playScanComplete()).toBe(true);
    expect(() => fb.dispose()).not.toThrow();
  });

  it("throttles tick cues, triggers distinct side-complete and scan-complete patterns, and respects mute", () => {
    const { ctx, startedFreqs, resume, close } = makeFakeAudioContext();
    const vibrate = vi.fn(() => true);
    let now = 1000;

    const fb = createCaptureFeedback({
      tickCooldownMs: 180,
      audioContextFactory: () => ctx,
      vibrate,
      now: () => now,
    });

    fb.unlock();
    expect(resume).toHaveBeenCalledTimes(1);

    expect(fb.playTick()).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith(12);
    expect(startedFreqs).toContain(880);

    // Within cooldown: skipped
    now += 80;
    expect(fb.playTick()).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(1);

    // After cooldown: fires again
    now += 150;
    expect(fb.playTick()).toBe(true);
    expect(vibrate).toHaveBeenCalledTimes(2);

    // Side complete fires double tone + [40, 60, 40] vibration
    startedFreqs.length = 0;
    expect(fb.playSideComplete()).toBe(true);
    expect(startedFreqs).toEqual([660, 880]);
    expect(vibrate).toHaveBeenLastCalledWith([40, 60, 40]);

    // Scan complete fires C5-E5-G5 chord + completion vibration
    startedFreqs.length = 0;
    expect(fb.playScanComplete()).toBe(true);
    expect(startedFreqs).toEqual([523.25, 659.25, 783.99]);
    expect(vibrate).toHaveBeenLastCalledWith([35, 50, 75]);

    // Mute suppresses both audio and haptics
    const prevVibCalls = vibrate.mock.calls.length;
    fb.setMuted(true);
    expect(fb.isMuted()).toBe(true);
    now += 500;
    expect(fb.playTick()).toBe(false);
    expect(fb.playSideComplete()).toBe(false);
    expect(fb.playScanComplete()).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(prevVibCalls);

    // Unmute restores feedback
    fb.setMuted(false);
    expect(fb.isMuted()).toBe(false);
    expect(fb.playTick()).toBe(true);
    expect(vibrate).toHaveBeenCalledTimes(prevVibCalls + 1);

    fb.dispose();
    expect(close).toHaveBeenCalledTimes(1);
    expect(fb.playTick(now + 1000)).toBe(false);
  });
});
