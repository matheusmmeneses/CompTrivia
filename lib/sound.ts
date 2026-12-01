/**
 * 8-bit sound effects, synthesized with the Web Audio API (square and triangle waves, like an
 * old console's sound chip). No audio files: nothing extra to download.
 *
 * Browsers only allow sound after the player interacts with the page, so the audio context is
 * created and resumed on the first click or key press. Until then every effect is silently
 * skipped. `setSoundEnabled(false)` (the Settings toggle) mutes everything.
 */

export type Sfx = "boot" | "start" | "correct" | "invalid" | "suggest" | "fault" | "tick" | "results" | "click";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = true;
let unlockInstalled = false;

const VOLUME = 0.07;

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  if (master) master.gain.value = on ? VOLUME : 0;
}

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = enabled ? VOLUME : 0;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      return null;
    }
  }
  return ctx;
}

/** Resumes audio on the first user gesture (required by browsers). Safe to call many times. */
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === "undefined") return;
  unlockInstalled = true;
  const unlock = () => {
    const c = context();
    if (c && c.state === "suspended") void c.resume();
    if (c?.state === "running") {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    }
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}

type Wave = "square" | "triangle" | "sawtooth";

/** One note: frequency in Hz, start offset and length in seconds. */
function note(freq: number, at: number, length: number, wave: Wave = "square", gain = 1, slideTo?: number): void {
  const c = ctx;
  if (!c || !master) return;
  const t0 = c.currentTime + at;
  const osc = c.createOscillator();
  const env = c.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + length);
  // Short attack and release so notes don't click.
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain, t0 + 0.005);
  env.gain.setValueAtTime(gain, t0 + Math.max(0.005, length - 0.02));
  env.gain.linearRampToValueAtTime(0, t0 + length);
  osc.connect(env).connect(master);
  osc.start(t0);
  osc.stop(t0 + length + 0.01);
}

// A minor-pentatonic-ish palette (Hz), high enough to sound like a chip.
const C5 = 523.25, E5 = 659.25, G5 = 783.99, A5 = 880, C6 = 1046.5, E6 = 1318.5, G6 = 1568;

/**
 * Plays an effect. `level` (0-6) makes "correct" climb higher for rarer answers:
 * 1 = magnetic tape ... 6 = register.
 */
export function play(sfx: Sfx, level = 1): void {
  if (!enabled) return;
  const c = context();
  if (!c || c.state !== "running") return;
  switch (sfx) {
    case "click":
      note(1200, 0, 0.03, "square", 0.5);
      break;
    case "boot":
      note(1760, 0, 0.04, "square", 0.6);
      break;
    case "start":
      note(C5, 0, 0.07);
      note(G5, 0.08, 0.07);
      note(C6, 0.16, 0.12);
      break;
    case "correct": {
      const steps = [C5, E5, G5, A5, C6, E6, G6].slice(0, Math.min(7, 2 + Math.max(0, level)));
      steps.forEach((f, i) => note(f, i * 0.055, i === steps.length - 1 ? 0.16 : 0.06));
      break;
    }
    case "invalid":
      note(180, 0, 0.09, "square", 0.8);
      note(140, 0.1, 0.12, "square", 0.8);
      break;
    case "suggest":
      note(G5, 0, 0.06, "triangle");
      note(C6, 0.07, 0.09, "triangle");
      break;
    case "fault":
      note(400, 0, 0.35, "sawtooth", 0.6, 60);
      break;
    case "tick":
      note(990, 0, 0.035, "square", 0.45);
      break;
    case "results":
      [C5, E5, G5, C6].forEach((f, i) => note(f, i * 0.1, 0.09));
      note(E6, 0.42, 0.08);
      note(C6, 0.52, 0.28, "triangle");
      break;
  }
}
