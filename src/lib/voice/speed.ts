// The speed Read aloud reads at: 0.5x, 1x, 1.5x, 2x, or 3x, picked in the
// menu under the Read aloud button. The pick lives in localStorage
// ("voice-speed"), as the voice does (lib/voice/choice.ts), and holds for
// every voice that reads: the voice model's stream (PcmVoice,
// lib/voice/pcm.ts), an audio file, and the browser voice. Client only.

export const VOICE_SPEEDS = [0.5, 1, 1.5, 2, 3] as const;
export type VoiceSpeed = (typeof VOICE_SPEEDS)[number];
export const DEFAULT_SPEED: VoiceSpeed = 1;

const listeners = new Set<() => void>();
// Storage is off: the pick holds for this page.
let held: VoiceSpeed | null = null;

/** The speed picked on this device. */
export function readVoiceSpeed(): VoiceSpeed {
  if (held !== null) return held;
  try {
    const stored = Number(localStorage.getItem("voice-speed"));
    return VOICE_SPEEDS.find((s) => s === stored) ?? DEFAULT_SPEED;
  } catch {
    return DEFAULT_SPEED;
  }
}

export function subscribeVoiceSpeed(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

export function setVoiceSpeed(speed: VoiceSpeed) {
  try {
    localStorage.setItem("voice-speed", String(speed));
    held = null;
  } catch {
    held = speed;
  }
  for (const cb of listeners) cb();
}

/** The label of a speed: "1.5x". */
export function speedLabel(speed: VoiceSpeed): string {
  return `${speed}x`;
}

/** An audio file plays at the picked speed, at its own pitch. A new `src`
    sets the element back to its default rate, so both are set. */
export function setAudioSpeed(el: HTMLAudioElement, speed: VoiceSpeed = readVoiceSpeed()) {
  el.preservesPitch = true;
  el.defaultPlaybackRate = speed;
  el.playbackRate = speed;
}
