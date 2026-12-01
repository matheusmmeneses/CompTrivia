export interface Settings {
  /** Static scene (no animation loop), no blinking/glitch: for slower computers. */
  lessMotion: boolean;
  /** Offer a "did you mean" correction for near-miss answers. */
  corrections: boolean;
  /** 8-bit sound effects. */
  sound: boolean;
}

export const DEFAULT_SETTINGS: Settings = { lessMotion: false, corrections: true, sound: true };

const KEY = "comptrivia:v1:settings";

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    return {
      lessMotion: typeof raw.lessMotion === "boolean" ? raw.lessMotion : DEFAULT_SETTINGS.lessMotion,
      corrections: typeof raw.corrections === "boolean" ? raw.corrections : DEFAULT_SETTINGS.corrections,
      sound: typeof raw.sound === "boolean" ? raw.sound : DEFAULT_SETTINGS.sound,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {}
}
