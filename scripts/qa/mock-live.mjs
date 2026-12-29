// A stand-in for the Gemini Live API (lib/voice/live.ts), for local checks:
// no call leaves this machine. One WebSocket server on :3397.
//   GEMINI_API_KEY=mock GEMINI_LIVE_URL=ws://localhost:3397/live
//
// A text in: a tone as 24 kHz PCM, 50 ms per letter, silent at a space and
// longer at a comma and a sentence end, then turnComplete.
// A recording in (activityStart … activityEnd): its transcript, in two
// messages, then turnComplete: "heard <seconds> seconds", or MOCK_LIVE_WORDS.
// A recording of silence (every sample near zero) has no words.
//   MOCK_LIVE_PACE=1       the voice comes as fast as it plays, not all at once
//   MOCK_LIVE_REFUSE=top   refuses a setup with generationConfig (the other
//                          place for responseModalities is then tried)
//   MOCK_LIVE_REFUSE=all   refuses every setup (no credit)
//   GET http://localhost:3397/log → what each session sent
import http from "node:http";
import { createRequire } from "node:module";

const { WebSocketServer } = createRequire(import.meta.url)("ws");
const PORT = Number(process.env.MOCK_LIVE_PORT ?? 3397);
const log = [];

const server = http.createServer((req, res) => {
  if (req.method === "DELETE") log.length = 0;
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(log));
});
const wss = new WebSocketServer({ server });

/** A voice for `said`: a tone for each letter and digit, 50 ms each, silence
    for a space, and a pause after a comma (200 ms) and a sentence end
    (400 ms), so the page can find the word being read. */
function tone(said) {
  const parts = [];
  let n = 0;
  for (const c of said) {
    const loud = /[\p{L}\p{N}]/u.test(c);
    const seconds = loud || c === " " ? 0.05 : /[.!?。！？]/.test(c) ? 0.4 : /[,;:，；：—]/.test(c) ? 0.2 : 0.05;
    const part = Buffer.alloc(Math.round(seconds * 24_000) * 2);
    if (loud) for (let i = 0; i < part.length / 2; i++) part.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * (n + i)) / 24_000)), i * 2);
    n += part.length / 2;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

wss.on("connection", (ws, req) => {
  const entry = { key: new URL(req.url, "http://x").searchParams.get("key"), setup: null, text: null, audioBytes: 0, mimeType: null };
  log.push(entry);
  let loud = false;
  // Binary frames, as the real server sends.
  const send = (message) => ws.send(Buffer.from(JSON.stringify(message)));
  ws.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.setup) {
      entry.setup = message.setup;
      const refuse = process.env.MOCK_LIVE_REFUSE;
      if (refuse === "all") return ws.close(1011, "You exceeded your current quota.");
      if (refuse === "top" && message.setup.generationConfig) {
        return ws.close(1007, 'Invalid JSON payload received. Unknown name "generationConfig" at \'setup\'');
      }
      return send({ setupComplete: {} });
    }
    const input = message.realtimeInput ?? {};
    if (typeof input.text === "string") {
      entry.text = input.text;
      const said = input.text.replace(/^Read this text aloud, word for word:\n\n/, "");
      const pcm = tone(said);
      // MOCK_LIVE_PACE=1 sends the voice as fast as it plays, as the real
      // model does; unset, all at once.
      const pace = Number(process.env.MOCK_LIVE_PACE ?? 0);
      const chunk = (at) => send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm.subarray(at, at + 9600).toString("base64") } }] } } });
      const end = () => {
        send({ serverContent: { generationComplete: true } });
        send({ serverContent: { turnComplete: true } });
      };
      if (pace > 0) {
        let at = 0;
        const timer = setInterval(() => {
          if (ws.readyState !== 1) return clearInterval(timer);
          if (at >= pcm.length) {
            clearInterval(timer);
            return end();
          }
          chunk(at);
          at += 9600;
        }, 200 / pace);
      } else {
        for (let at = 0; at < pcm.length; at += 9600) chunk(at);
        end();
      }
    }
    if (input.audio) {
      const pcm = Buffer.from(input.audio.data, "base64");
      entry.audioBytes += pcm.length;
      entry.mimeType = input.audio.mimeType;
      for (let i = 0; i + 1 < pcm.length && !loud; i += 2) if (Math.abs(pcm.readInt16LE(i)) > 300) loud = true;
    }
    if (input.activityEnd) {
      if (loud) {
        const words = process.env.MOCK_LIVE_WORDS ?? `heard ${(entry.audioBytes / 32_000).toFixed(1)} seconds`;
        const half = Math.ceil(words.length / 2);
        send({ serverContent: { inputTranscription: { text: words.slice(0, half) } } });
        send({ serverContent: { inputTranscription: { text: words.slice(half) } } });
      }
      send({ serverContent: { modelTurn: { parts: [{ inlineData: { data: tone("ab").toString("base64") } }] } } });
      send({ serverContent: { turnComplete: true } });
    }
  });
});

server.listen(PORT, () => console.log(`mock Gemini Live on :${PORT}`));
