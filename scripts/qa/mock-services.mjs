// Stand-ins for the outside services the new AI tools call, for the QA loop
// (zero external calls): DeepL translation, Groq Whisper transcription, and
// xAI's Grok Voice Transcribe, one server on :3398. Point the app at it with
//   DEEPL_API_KEY=mock:fx DEEPL_API_URL=http://localhost:3398
//   GROQ_API_KEY=mock GROQ_API_URL=http://localhost:3398/openai/v1/audio/transcriptions
//   XAI_API_KEY=mock XAI_API_URL=http://localhost:3398/v1/stt
//   SUPADATA_API_KEY=mock SUPADATA_API_URL=http://localhost:3398/v1/transcript
//   GEMINI_API_KEY=mock GEMINI_API_URL=http://localhost:3398
import http from "node:http";

const PORT = Number(process.env.MOCK_SERVICES_PORT ?? 3398);

// Grok Voice Transcribe (POST /v1/stt): what each call sent, for the checks
// (GET /v1/stt/log; DELETE clears it and the phrase count).
const sttLog = [];
let sttCount = 0;

/** The fields of a multipart body, in order: [name, value | "(file)"]. */
function multipartFields(body, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType ?? "");
  if (!boundary) return [];
  const text = body.toString("latin1");
  const fields = [];
  for (const part of text.split(`--${boundary[1] ?? boundary[2]}`)) {
    const name = /name="([^"]+)"/.exec(part);
    if (!name) continue;
    const at = part.indexOf("\r\n\r\n");
    const file = /filename="/.test(part.slice(0, at));
    fields.push([name[1], file ? "(file)" : part.slice(at + 4).replace(/\r\n$/, "")]);
  }
  return fields;
}

/** A transcript in xAI's shape: the words with their times, and the voices
    when asked for. */
function sttAnswer(sentences, diarize) {
  const words = [];
  let at = 0.2;
  sentences.forEach(([speaker, sentence], i) => {
    if (i > 0) at += 1.2; // a pause between sentences
    for (const text of sentence.split(" ")) {
      words.push({ text, start: Number(at.toFixed(2)), end: Number((at + 0.3).toFixed(2)), ...(diarize ? { speaker } : {}) });
      at += 0.35;
    }
  });
  return { text: sentences.map(([, s]) => s).join(" "), language: "en", duration: Number((at + 0.2).toFixed(2)), words };
}

// Supadata and Gemini (the YouTube ladder's check): see /mock/mode below.
const mode = { supadata: process.env.MOCK_SUPADATA ?? "ok", gemini: process.env.MOCK_GEMINI ?? "ok" };
let jobChecks = 0;
const SUPADATA_LINES = [
  "Welcome back to the show.",
  "Today we talk about how the company grew.",
  "You set the goal and the system achieves it.",
  "That is the whole business model.",
  "Thanks for listening.",
];

const server = http.createServer((req, res) => {
  let raw = [];
  req.on("data", (c) => raw.push(c));
  req.on("end", () => {
    const body = Buffer.concat(raw);
    // The stand-ins' modes, set by a check between its cases:
    // POST /mock/mode {"supadata": "ok" | "job" | "refuse", "gemini": "ok" | "refuse"}.
    if (req.url === "/mock/mode") {
      Object.assign(mode, JSON.parse(body.toString("utf8") || "{}"));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(mode));
      return;
    }
    // Supadata (GET /v1/transcript?url=…): a YouTube video's transcript as
    // cues in milliseconds; "job" answers 202 and the job completes on its
    // second status check; "refuse" answers 403.
    if (req.url?.startsWith("/v1/transcript")) {
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.headers["x-api-key"] !== "mock") return json(401, { error: "unauthorized", message: "Invalid API key" });
      const transcript = {
        lang: "en",
        content: SUPADATA_LINES.map((text, i) => ({ text, offset: i * 4000, duration: 3800, lang: "en" })),
      };
      const job = /^\/v1\/transcript\/([^?]+)/.exec(req.url);
      if (job) {
        jobChecks += 1;
        return json(200, jobChecks < 2 ? { status: "active" } : { status: "completed", ...transcript });
      }
      if (mode.supadata === "refuse") return json(403, { error: "forbidden", message: "Video is restricted" });
      if (mode.supadata === "job") {
        jobChecks = 0;
        return json(202, { jobId: "job-1" });
      }
      return json(200, transcript);
    }
    // Gemini (lib/video/gemini.ts, GEMINI_API_URL): countTokens answers an
    // hour of video (a window of it for a request that names a range), so a
    // transcription runs in windows; generateContent answers two timed
    // segments on the window's own clock; "refuse" answers 429.
    if (req.url?.includes(":countTokens")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ totalTokens: body.includes("startOffset") ? 6000 : 360000 }));
      return;
    }
    if (req.url?.includes(":generateContent")) {
      res.writeHead(mode.gemini === "refuse" ? 429 : 200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          mode.gemini === "refuse"
            ? { error: { message: "Your prepayment credits are depleted" } }
            : {
                candidates: [
                  {
                    content: {
                      parts: [
                        {
                          text: JSON.stringify({
                            segments: [
                              { start: "0:05", end: "0:12", text: "Mock words Gemini heard in this window." },
                              { start: "0:12", end: "0:20", text: "And the next sentence." },
                            ],
                          }),
                        },
                      ],
                    },
                  },
                ],
                usageMetadata: { promptTokenCount: 90000, candidatesTokenCount: 60 },
              },
        ),
      );
      return;
    }
    // DeepL: every text comes back tagged with its target language, so the
    // UI test can tell a translation from the original.
    if (req.url?.startsWith("/v2/translate")) {
      let json;
      try {
        json = JSON.parse(body.toString("utf8"));
      } catch {
        res.writeHead(400).end("bad json");
        return;
      }
      const target = String(json.target_lang ?? "EN-US").slice(0, 2);
      const translations = (json.text ?? []).map((text) => ({
        detected_source_language: /[一-鿿]/.test(text) ? "ZH" : "EN",
        text: `[${target}] ${text}`,
      }));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ translations }));
      return;
    }
    // Grok Voice Transcribe: the fields are checked as xAI's endpoint reads
    // them (the file last), and every recording transcribes to one numbered
    // phrase, so a check can tell the order the phrases were said in. Odd
    // phrases answer late: words must still be handed on in order.
    if (req.url?.startsWith("/v1/stt/log")) {
      if (req.method === "DELETE") {
        sttLog.length = 0;
        sttCount = 0;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(sttLog));
      return;
    }
    if (req.url?.startsWith("/v1/stt")) {
      const fields = multipartFields(body, req.headers["content-type"]);
      const names = fields.map(([name]) => name);
      const get = (name) => fields.find(([n]) => n === name)?.[1];
      const refuse = (status, error) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ error }));
      };
      if (req.headers.authorization !== "Bearer mock") return refuse(401, "Invalid or missing API key");
      if (!names.includes("file")) return refuse(400, "file or url is required");
      if (names[names.length - 1] !== "file") return refuse(400, "file must be the last field");
      if (get("format") === "true" && !get("language")) return refuse(400, "format requires language");
      const diarize = get("diarize") === "true";
      sttLog.push({ fields: Object.fromEntries(fields), bytes: body.length });
      // MOCK_STT=fail: the model is down, so the ladder's next rung answers.
      if (process.env.MOCK_STT === "fail") return refuse(503, "Service unavailable");
      // A recording of almost nothing has no speech in it.
      if (body.length < 1500) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ text: "", language: "en", duration: 0.4 }));
        return;
      }
      const n = ++sttCount;
      // MOCK_STT_PHRASES: a JSON list of phrases answered in turn, as a
      // person speaks them, fillers and all (the clean-up's check).
      const spoken = process.env.MOCK_STT_PHRASES ? JSON.parse(process.env.MOCK_STT_PHRASES) : null;
      const answer = diarize
        ? sttAnswer([[0, `Mock phrase ${n}, the first voice.`], [1, "And the second voice answers."]], true)
        : sttAnswer([[0, spoken ? spoken[(n - 1) % spoken.length] : `Mock phrase ${n}.`]], false);
      setTimeout(() => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(answer));
      }, n % 2 === 1 && !spoken ? 3500 : 100);
      return;
    }
    // Groq Whisper: any recording transcribes to two timed segments.
    if (req.url?.includes("/audio/transcriptions")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          text: "Mock voice note, um, the first point. And the second point.",
          segments: [
            { start: 0, end: 2.5, text: "Mock voice note, um, the first point." },
            { start: 2.6, end: 5, text: "And the second point." },
          ],
        }),
      );
      return;
    }
    res.writeHead(404).end("not found");
  });
});

server.listen(PORT, () => console.log(`mock services on :${PORT}`));
