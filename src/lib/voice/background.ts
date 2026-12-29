import { voiceContext } from "@/lib/voice/pcm";

// Read aloud with the screen locked, or with Unitos behind another app
// (SPEC.md §6, Voice). Client only.
//
// The voice model's PCM plays through an AudioContext. A phone stops an
// AudioContext when the screen locks, unless the page also plays media the
// system counts as playback. So for as long as a reading runs:
//
// 1. A silent audio file loops in an audio element. The phone then treats
//    the page as a player: the page keeps running, the AudioContext keeps
//    sounding, and the lock screen shows the reading with Play and Pause.
// 2. The page's audio session is `playback` where the browser has one
//    (Safari 16.4+): sound with the ringer switch off, and behind the lock.
// 3. The Media Session names the document and takes Play, Pause, and Stop
//    from the lock screen, a headset, or a watch.
//
// A phone call or another app's sound interrupts the AudioContext. When the
// page is seen again, a reading that was not paused goes on.

type Handlers = {
  /** Play, pressed on the lock screen. */
  resume: () => void;
  /** Pause, pressed on the lock screen. */
  pause: () => void;
  /** Stop, pressed on the lock screen. */
  stop: () => void;
};

type AudioSession = { type: string };

const SILENCE_SECONDS = 10;
const SILENCE_RATE = 8000;

let quiet: HTMLAudioElement | null = null;
let quietUrl: string | null = null;
let held = false;
/** The reading sounds now: not paused, not stopped. */
let sounding = false;
let listening = false;

/** Ten seconds of silence as a WAV file: long enough that a phone counts
    its loop as playback. */
function silenceUrl(): string {
  if (quietUrl) return quietUrl;
  const samples = SILENCE_SECONDS * SILENCE_RATE;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SILENCE_RATE, true);
  view.setUint32(28, SILENCE_RATE, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  ascii(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  quietUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  return quietUrl;
}

function audioSession(): AudioSession | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as Navigator & { audioSession?: AudioSession }).audioSession ?? null;
}

function setSession(type: "playback" | "auto"): void {
  const session = audioSession();
  if (!session) return;
  try {
    session.type = type;
  } catch {
    // A browser that knows no such type keeps its own.
  }
}

function setPlaybackState(state: MediaSessionPlaybackState): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  navigator.mediaSession.playbackState = state;
}

function setHandlers(handlers: Handlers | null): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const set = (action: MediaSessionAction, handler: (() => void) | null) => {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // The browser does not know the action.
    }
  };
  set("play", handlers?.resume ?? null);
  set("pause", handlers?.pause ?? null);
  set("stop", handlers?.stop ?? null);
}

/** The page is seen again: a reading that a call or another app's sound
    interrupted goes on. */
function onSeen(): void {
  if (document.visibilityState !== "visible" || !held || !sounding) return;
  const ctx = voiceContext();
  if (ctx && ctx.state !== "running") void ctx.resume().catch(() => {});
  if (quiet?.paused) void quiet.play().catch(() => {});
}

/** A reading starts. Call it from the press that starts the reading: a
    browser lets sound start only from a press. */
export function holdAudio(title: string, handlers: Handlers): void {
  if (typeof window === "undefined" || typeof Audio === "undefined") return;
  held = true;
  sounding = true;
  setSession("playback");
  quiet ??= new Audio();
  quiet.loop = true;
  quiet.preload = "auto";
  if (!quiet.src) quiet.src = silenceUrl();
  void quiet.play().catch(() => {});
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: "Unitos",
        artwork: [{ src: "/icon.png", sizes: "512x512", type: "image/png" }],
      });
    } catch {
      // No metadata: the lock screen shows the page's title.
    }
  }
  setHandlers(handlers);
  setPlaybackState("playing");
  if (!listening) {
    listening = true;
    document.addEventListener("visibilitychange", onSeen);
  }
}

/** The reading pauses (`false`) or goes on (`true`). The lock screen's
    button follows. */
export function audioSounds(on: boolean): void {
  if (!held) return;
  sounding = on;
  if (on) void quiet?.play().catch(() => {});
  else quiet?.pause();
  setPlaybackState(on ? "playing" : "paused");
}

/** The reading is over: the page is no longer a player. */
export function releaseAudio(): void {
  if (!held) return;
  held = false;
  sounding = false;
  quiet?.pause();
  setHandlers(null);
  setPlaybackState("none");
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) navigator.mediaSession.metadata = null;
  // Voice typing records next: the browser picks the session again.
  setSession("auto");
}
