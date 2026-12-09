// Turns an audio file into text with AssemblyAI. It uses Node's built-in http, so no extra package is needed.
//   1. upload the file            POST /v2/upload
//   2. ask for the transcript     POST /v2/transcript
//   3. wait until it is finished  GET  /v2/transcript/:id
const fs = require("fs");
const http = require("http");
const https = require("https");

const BASE_URL = () => process.env.ASSEMBLYAI_BASE_URL || "https://api.assemblyai.com";

// STT-3.7 is the newest model. Universal-2 covers the other languages (such as Kannada).
const SPEECH_MODELS = ["assemblyai-stt-3-7", "universal-2"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The key is normally ASSEMBLYAI_API_KEY. If you named it differently in .env,
// a setting with both "ASSEMBLY" and "KEY" (or TOKEN or SECRET) in its name is used.
const KEY_NAME = /assembly.*(key|token|secret)|(key|token|secret).*assembly/i;
const getApiKey = () => {
  if (process.env.ASSEMBLYAI_API_KEY) return process.env.ASSEMBLYAI_API_KEY.trim();
  const name = Object.keys(process.env).find(
    (key) => KEY_NAME.test(key) && String(process.env[key] || "").trim()
  );
  return name ? process.env[name].trim() : "";
};

// A small helper around http/https. Sends JSON or a file and returns { status, body }.
const request = (method, urlText, { headers = {}, json, filePath, timeoutMs = 60000 } = {}) =>
  new Promise((resolve, reject) => {
    const url = new URL(urlText);
    const client = url.protocol === "http:" ? http : https;
    const finalHeaders = { ...headers };

    let payload = null;
    let fileSize = 0;
    if (json !== undefined) {
      payload = Buffer.from(JSON.stringify(json));
      finalHeaders["content-type"] = "application/json";
      finalHeaders["content-length"] = payload.length;
    } else if (filePath) {
      fileSize = fs.statSync(filePath).size;
      finalHeaders["content-type"] = "application/octet-stream";
      finalHeaders["content-length"] = fileSize;
    }

    const req = client.request(url, { method, headers: finalHeaders }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let body = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = { error: text.slice(0, 300) };
        }
        resolve({ status: res.statusCode, body });
      });
      res.on("error", reject);
    });

    // Gives up when nothing happens for a while (a stuck connection)
    req.setTimeout(timeoutMs, () => req.destroy(new Error("The connection to AssemblyAI timed out")));
    req.on("error", reject);

    if (payload) {
      req.end(payload);
    } else if (filePath) {
      const stream = fs.createReadStream(filePath);
      stream.on("error", (error) => req.destroy(error));
      stream.pipe(req);
    } else {
      req.end();
    }
  });

const apiError = (status, body, what) => {
  const detail = (body && (body.error || body.message)) || `HTTP ${status}`;
  const error = new Error(
    status === 401 || status === 403
      ? "AssemblyAI did not accept the API key. Check the key in server/.env."
      : `AssemblyAI could not ${what}: ${detail}`
  );
  error.status = status;
  return error;
};

const uploadAudio = async (filePath, key) => {
  const { status, body } = await request("POST", `${BASE_URL()}/v2/upload`, {
    headers: { authorization: key },
    filePath,
    timeoutMs: 120000,
  });
  if (status < 200 || status >= 300 || !body || !body.upload_url) {
    throw apiError(status, body, "receive the audio file");
  }
  return body.upload_url;
};

// What we ask AssemblyAI to do, for the chosen language
const buildJob = (audioUrl, language, withSpeakers) => {
  const job = { audio_url: audioUrl, speech_models: SPEECH_MODELS };
  if (withSpeakers) job.speaker_labels = true;
  if (!language || language === "auto") {
    job.language_detection = true; // AssemblyAI listens and finds the language
  } else {
    job.language_code = language;
  }
  return job;
};

const startJob = async (job, key) => {
  const { status, body } = await request("POST", `${BASE_URL()}/v2/transcript`, {
    headers: { authorization: key },
    json: job,
  });
  if (status < 200 || status >= 300 || !body || !body.id) {
    throw apiError(status, body, "start the transcript");
  }
  return body.id;
};

const POLL_FAST_MS = 3000;
const POLL_SLOW_MS = 6000;
const MAX_WAIT_MS = 45 * 60 * 1000;

const waitForJob = async (id, key, { pollMs, maxWaitMs }) => {
  const begin = Date.now();
  let failedChecks = 0;

  for (;;) {
    let result = null;
    try {
      const { status, body } = await request("GET", `${BASE_URL()}/v2/transcript/${id}`, {
        headers: { authorization: key },
        timeoutMs: 30000,
      });
      if (status === 401 || status === 403) throw apiError(status, body, "check the transcript");
      if (status >= 200 && status < 300 && body) {
        result = body;
        failedChecks = 0;
      } else if (status >= 400 && status < 500 && status !== 429) {
        throw apiError(status, body, "check the transcript");
      } else {
        failedChecks += 1;
      }
    } catch (error) {
      // A short network problem is fine. Stop after several in a row.
      if (error.status) throw error;
      failedChecks += 1;
      if (failedChecks >= 6) throw error;
    }

    if (result && result.status === "completed") return result;
    if (result && result.status === "error") {
      const error = new Error(result.error || "AssemblyAI could not transcribe this audio");
      error.fromJob = true;
      throw error;
    }
    if (Date.now() - begin > maxWaitMs) {
      throw new Error("The transcript took too long. Please try again.");
    }
    await sleep(Date.now() - begin < 120000 ? pollMs.fast : pollMs.slow);
  }
};

// Languages that cannot tell speakers apart give this kind of message
const isSpeakerLabelProblem = (error) =>
  /speaker_labels|speaker labels|diariz/i.test(String((error && error.message) || ""));

// A recording with no talking gives this kind of message when the language is auto-detected
const isNoSpeech = (error) =>
  /no spoken audio|no speech|does not appear to contain|without spoken audio/i.test(
    String((error && error.message) || "")
  );

// Returns { text, utterances, audio_duration, language_code, language_confidence, speech_model_used, speakersAvailable }
// options.language: "auto" or a code such as "hi" or "kn"
const transcribeAudio = async (filePath, options = {}) => {
  const key = getApiKey();
  if (!key) {
    throw new Error("The AssemblyAI key is missing. Add ASSEMBLYAI_API_KEY to server/.env.");
  }
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error("The audio file could not be found on the server.");
  }

  const language = options.language || "auto";
  const pollMs = { fast: options.pollFastMs ?? POLL_FAST_MS, slow: options.pollSlowMs ?? POLL_SLOW_MS };
  const maxWaitMs = options.maxWaitMs ?? MAX_WAIT_MS;

  const audioUrl = await uploadAudio(filePath, key);

  let withSpeakers = true;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const id = await startJob(buildJob(audioUrl, language, withSpeakers), key);
      const result = await waitForJob(id, key, { pollMs, maxWaitMs });
      return { ...result, speakersAvailable: withSpeakers };
    } catch (error) {
      // This language has no speaker labels: do it again without them
      if (withSpeakers && isSpeakerLabelProblem(error)) {
        console.warn(`Speaker labels are not available for "${language}". Trying again without them.`);
        withSpeakers = false;
        continue;
      }
      // Nobody spoke: give back an empty transcript. The summary step says "No speech was detected".
      if (isNoSpeech(error)) {
        return { text: "", utterances: [], audio_duration: 0, speakersAvailable: false };
      }
      throw error;
    }
  }
};

module.exports = { transcribeAudio, buildJob, getApiKey, SPEECH_MODELS };
