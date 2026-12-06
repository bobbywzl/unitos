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

// Speaker voices (lib/voice/speakers.ts): the voices the speakers of a
// conversation are read in, per gender, the first speaker the first voice.
// None is Kore or Puck, so no speaker sounds like the voice picked in
// Settings, which reads the words outside the conversation. Google's list
// of the 30 prebuilt voices, each with its gender:
// firebase.google.com/docs/ai-logic/live-api/configuration
export const LIVE_SPEAKER_VOICES: Record<VoiceChoice, string[]> = {
  female: ["Aoede", "Sulafat", "Gacrux", "Leda", "Zephyr", "Despina"],
  male: ["Charon", "Fenrir", "Orus", "Iapetus", "Algieba", "Enceladus"],
};

/** The voice model's voice: a speaker's, or the one picked in Settings. */
export function liveVoiceFor(voice: VoiceChoice, speaker?: { gender: VoiceChoice; n: number }): string {
  if (!speaker) return LIVE_VOICES[voice];
  const pool = LIVE_SPEAKER_VOICES[speaker.gender];
  return pool[speaker.n % pool.length];
}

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
