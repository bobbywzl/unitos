import { MAX_RECORDING_SECONDS, RECORDING_BITS_PER_SECOND } from "@/lib/feedback/limits";

// The screenshot and the screen recording of the Feedback box (SPEC.md §18):
// the browser's own screen capture (getDisplayMedia), so the reader picks
// what is shared and the browser shows that it is. Nothing leaves the
// browser until the reader sends the feedback. Browser only.

// Options Chrome reads and the DOM types do not list yet.
type DisplayOptions = DisplayMediaStreamOptions & {
  preferCurrentTab?: boolean;
  selfBrowserSurface?: "include" | "exclude";
};

/** The browser can capture the screen: a desktop browser. A phone cannot. */
export function captureSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}

function askForScreen(): Promise<MediaStream> {
  const options: DisplayOptions = {
    video: { frameRate: 30 },
    audio: false,
    // The tab the reader is on is the first offer.
    preferCurrentTab: true,
    selfBrowserSurface: "include",
  };
  return navigator.mediaDevices.getDisplayMedia(options);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A screenshot above this size is stored as a JPEG: it goes up in one request. */
const PNG_BYTES = 3_500_000;

/** One picture of what the reader shares, or null when the reader cancels. */
export async function takeScreenshot(): Promise<Blob | null> {
  let stream: MediaStream;
  try {
    stream = await askForScreen();
  } catch {
    return null;
  }
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // The browser's own picker and the Feedback box leave the screen first.
    await wait(350);
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context || canvas.width === 0) return null;
    context.drawImage(video, 0, 0);
    const blob = (type: string, quality?: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    const png = await blob("image/png");
    if (png && png.size <= PNG_BYTES) return png;
    return (await blob("image/jpeg", 0.9)) ?? png;
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

export type Recording = {
  /** Stop the recording; `done` then resolves with the video. */
  stop: () => void;
  done: Promise<{ blob: Blob; seconds: number } | null>;
};

const RECORDING_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];

/** Start a recording of what the reader shares, or null when the reader
    cancels. It stops on stop(), when the reader ends the sharing in the
    browser, and by itself at MAX_RECORDING_SECONDS. */
export async function startRecording(): Promise<Recording | null> {
  let stream: MediaStream;
  try {
    stream = await askForScreen();
  } catch {
    return null;
  }
  const mimeType = RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: RECORDING_BITS_PER_SECOND });
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    return null;
  }
  const chunks: Blob[] = [];
  const startedAt = Date.now();
  const stop = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  const limit = setTimeout(stop, MAX_RECORDING_SECONDS * 1000);
  stream.getTracks().forEach((track) => track.addEventListener("ended", stop));
  const done = new Promise<{ blob: Blob; seconds: number } | null>((resolve) => {
    recorder.addEventListener("dataavailable", (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    });
    recorder.addEventListener("stop", () => {
      clearTimeout(limit);
      stream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(chunks, { type: (recorder.mimeType || mimeType || "video/webm").split(";")[0] });
      resolve(blob.size > 0 ? { blob, seconds: Math.round((Date.now() - startedAt) / 1000) } : null);
    });
    recorder.addEventListener("error", () => resolve(null));
  });
  recorder.start(1000);
  return { stop, done };
}
