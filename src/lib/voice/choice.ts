// The voice that reads aloud: Female or Male, picked in Settings. The pick
// lives in localStorage ("voice"), as the theme does, and goes with every
// POST /api/speech. Female until a pick: the Edge voices, which read before
// the voice model, are female.

export type VoiceChoice = "female" | "male";

export const VOICE_CHOICES: VoiceChoice[] = ["female", "male"];
export const DEFAULT_VOICE: VoiceChoice = "female";

// The voice model's prebuilt voices (Gemini Live API, speechConfig): Kore is
// female, Puck is male.
export const LIVE_VOICES: Record<VoiceChoice, string> = { female: "Kore", male: "Puck" };

const listeners = new Set<() => void>();

/** The voice picked on this device. Client only. */
export function readVoiceChoice(): VoiceChoice {
  try {
    return localStorage.getItem("voice") === "male" ? "male" : DEFAULT_VOICE;
  } catch {
    return DEFAULT_VOICE;
  }
}

export function subscribeVoiceChoice(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

export function setVoiceChoice(voice: VoiceChoice) {
  try {
    localStorage.setItem("voice", voice);
  } catch {
    // Storage is off: the voice holds for this page.
  }
  for (const cb of listeners) cb();
}
