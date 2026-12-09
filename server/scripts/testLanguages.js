// Checks the language list, the AssemblyAI calls and the Gemini summary.
// It uses a small fake AssemblyAI server and a fake Gemini, so no internet, key or database is needed.
// Run from the server folder:  node scripts/testLanguages.js
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const Module = require("module");

const languages = require("../services/languages");
const assembly = require("../services/assemblyai");

let passed = 0;
let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log("  ok   ", name);
  } catch (error) {
    failed++;
    console.log("  FAIL ", name, "->", error.message);
  }
};

// Hides the "failed after ..." lines that the code prints on purpose during these tests
const quiet = async (fn) => {
  const originalError = console.error;
  const originalWarn = console.warn;
  const originalLog = console.log;
  console.error = () => {};
  console.warn = () => {};
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.error = originalError;
    console.warn = originalWarn;
    console.log = originalLog;
  }
};

// ---------- a fake AssemblyAI ----------
const startFakeAssembly = (scenario) =>
  new Promise((resolve) => {
    const state = { uploads: [], jobs: [], polls: {}, auth: [] };
    const server = http.createServer((req, res) => {
      state.auth.push(req.headers.authorization);
      const reply = (status, body) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks);
        const base = `http://127.0.0.1:${server.address().port}`;

        if (req.method === "POST" && req.url === "/v2/upload") {
          if (scenario.uploadStatus) return reply(scenario.uploadStatus, { error: "bad key" });
          state.uploads.push(raw.length);
          return reply(200, { upload_url: `${base}/files/abc` });
        }
        if (req.method === "POST" && req.url === "/v2/transcript") {
          const job = JSON.parse(raw.toString("utf8"));
          state.jobs.push(job);
          return reply(200, { id: `job${state.jobs.length}`, status: "queued" });
        }
        const match = req.url.match(/^\/v2\/transcript\/(job\d+)$/);
        if (req.method === "GET" && match) {
          const id = match[1];
          state.polls[id] = (state.polls[id] || 0) + 1;
          if (state.polls[id] === 1) return reply(200, { id, status: "processing" });
          const index = Number(id.replace("job", "")) - 1;
          return reply(200, scenario.result(index, state.jobs[index]));
        }
        reply(404, { error: "not found" });
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` }));
  });

const COMPLETED = {
  status: "completed",
  text: "Hello team",
  audio_duration: 12,
  utterances: [{ speaker: "A", text: "Hello team", start: 0, end: 1500 }],
  language_code: "hi",
  language_confidence: 0.98,
};

// ---------- a fake Gemini ----------
const fakeGemini = (script) => {
  const calls = [];
  class GoogleGenAI {
    constructor() {
      this.interactions = {
        create: async (request) => {
          calls.push(request);
          return script(request, calls.length);
        },
      };
    }
  }
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "@google/genai") return { GoogleGenAI };
    return originalLoad.call(this, request, ...rest);
  };
  return { calls, restore: () => (Module._load = originalLoad) };
};

const goodJson = JSON.stringify({
  summary: "Team agreed to ship on Friday.",
  action_items: [
    { task: "Send the plan", assignee: "Priya", deadline: "Friday" },
    { task: "  ", assignee: "X", deadline: "Y" },
    { task: "Book the room", assignee: "", deadline: "" },
  ],
  speakers: [{ label: "Speaker A", name: " Priya " }, { label: "", name: "Nobody" }],
});

const run = async () => {
  console.log("language list");
  await check("has more than 90 languages and no repeated codes", () => {
    const codes = languages.LANGUAGES.map((language) => language.code);
    assert.ok(codes.length > 90);
    assert.strictEqual(new Set(codes).size, codes.length);
  });
  await check("Hindi and Kannada are there, with their own names", () => {
    assert.strictEqual(languages.languageName("hi"), "Hindi");
    assert.strictEqual(languages.languageName("kn"), "Kannada");
    const kannada = languages.LANGUAGES.find((language) => language.code === "kn");
    assert.strictEqual(kannada.native, "ಕನ್ನಡ");
  });
  await check("Indian languages come first", () => {
    const first = languages.LANGUAGES.slice(0, 5).map((language) => language.code);
    assert.deepStrictEqual(first, ["hi", "kn", "te", "ta", "ml"]);
  });
  await check("every language has all its details", () => {
    languages.LANGUAGES.forEach((language) => {
      assert.ok(language.code && language.name && language.native, language.code);
      assert.ok(["high", "good", "moderate", "low"].includes(language.accuracy), language.code);
      assert.ok(["in", "w"].includes(language.group), language.code);
    });
  });
  await check("auto and same are valid choices, nonsense is not", () => {
    assert.ok(languages.isSpokenLanguage("auto"));
    assert.ok(languages.isSpokenLanguage("kn"));
    assert.ok(!languages.isSpokenLanguage("klingon"));
    assert.ok(!languages.isSpokenLanguage(undefined));
    assert.ok(!languages.isSpokenLanguage({ $ne: 1 }));
    assert.ok(languages.isSummaryLanguage("same"));
    assert.ok(languages.isSummaryLanguage("hi"));
    assert.ok(!languages.isSummaryLanguage("auto"));
  });
  await check("a regional code still gets a name", () => {
    assert.strictEqual(languages.languageName("en_us"), "English");
    assert.strictEqual(languages.languageName("zz"), "zz");
  });

  console.log("\nwhat is sent to AssemblyAI");
  await check("a chosen language is sent as language_code", () => {
    const job = assembly.buildJob("http://x/f", "kn", true);
    assert.strictEqual(job.language_code, "kn");
    assert.strictEqual(job.language_detection, undefined);
    assert.strictEqual(job.speaker_labels, true);
    assert.deepStrictEqual(job.speech_models, ["assemblyai-stt-3-7", "universal-2"]);
  });
  await check("auto turns language detection on", () => {
    const job = assembly.buildJob("http://x/f", "auto", true);
    assert.strictEqual(job.language_detection, true);
    assert.strictEqual(job.language_code, undefined);
  });

  console.log("\ntalking to a fake AssemblyAI");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-lang-"));
  const audio = path.join(dir, "talk.webm");
  fs.writeFileSync(audio, Buffer.alloc(200000, 7));
  const fast = { pollFastMs: 5, pollSlowMs: 5 };
  process.env.ASSEMBLYAI_API_KEY = "test-key-123";

  await check("Hindi: the file is uploaded and the transcript comes back", async () => {
    const fake = await startFakeAssembly({ result: () => COMPLETED });
    process.env.ASSEMBLYAI_BASE_URL = fake.url;
    const result = await assembly.transcribeAudio(audio, { language: "hi", ...fast });
    fake.server.close();
    assert.strictEqual(fake.state.uploads[0], 200000);
    assert.strictEqual(fake.state.jobs[0].language_code, "hi");
    assert.strictEqual(fake.state.jobs[0].speaker_labels, true);
    assert.ok(fake.state.auth.every((value) => value === "test-key-123"));
    assert.strictEqual(result.text, "Hello team");
    assert.strictEqual(result.utterances[0].speaker, "A");
    assert.strictEqual(result.audio_duration, 12);
  });

  await check("auto: language_detection is sent and the detected language comes back", async () => {
    const fake = await startFakeAssembly({ result: () => ({ ...COMPLETED, language_code: "kn" }) });
    process.env.ASSEMBLYAI_BASE_URL = fake.url;
    const result = await assembly.transcribeAudio(audio, { language: "auto", ...fast });
    fake.server.close();
    assert.strictEqual(fake.state.jobs[0].language_detection, true);
    assert.strictEqual(fake.state.jobs[0].language_code, undefined);
    assert.strictEqual(result.language_code, "kn");
  });

  await check("a language without speaker labels is tried again without them", async () => {
    const fake = await startFakeAssembly({
      result: (index) =>
        index === 0
          ? { status: "error", error: "The following models are not available in this language: speaker_labels." }
          : { ...COMPLETED, utterances: null },
    });
    process.env.ASSEMBLYAI_BASE_URL = fake.url;
    const result = await quiet(() => assembly.transcribeAudio(audio, { language: "kn", ...fast }));
    fake.server.close();
    assert.strictEqual(fake.state.jobs.length, 2);
    assert.strictEqual(fake.state.jobs[0].speaker_labels, true);
    assert.strictEqual(fake.state.jobs[1].speaker_labels, undefined);
    assert.strictEqual(result.speakersAvailable, false);
    assert.strictEqual(result.text, "Hello team");
  });

  await check("a recording with no talking gives an empty transcript, not a crash", async () => {
    const fake = await startFakeAssembly({
      result: () => ({ status: "error", error: "language_detection cannot be performed on files with no spoken audio" }),
    });
    process.env.ASSEMBLYAI_BASE_URL = fake.url;
    const result = await assembly.transcribeAudio(audio, { language: "auto", ...fast });
    fake.server.close();
    assert.strictEqual(result.text, "");
    assert.deepStrictEqual(result.utterances, []);
  });

  await check("another AssemblyAI error is passed on with its message", async () => {
    const fake = await startFakeAssembly({ result: () => ({ status: "error", error: "Audio file is corrupt" }) });
    process.env.ASSEMBLYAI_BASE_URL = fake.url;
    await assert.rejects(assembly.transcribeAudio(audio, { language: "hi", ...fast }), /Audio file is corrupt/);
    fake.server.close();
  });

  await check("a wrong key gives a clear message", async () => {
    const fake = await startFakeAssembly({ uploadStatus: 401, result: () => COMPLETED });
    process.env.ASSEMBLYAI_BASE_URL = fake.url;
    await assert.rejects(assembly.transcribeAudio(audio, { language: "hi", ...fast }), /did not accept the API key/);
    fake.server.close();
  });

  await check("a job that never finishes stops waiting", async () => {
    const fake = await startFakeAssembly({ result: () => ({ status: "processing" }) });
    process.env.ASSEMBLYAI_BASE_URL = fake.url;
    await assert.rejects(
      assembly.transcribeAudio(audio, { language: "hi", pollFastMs: 5, pollSlowMs: 5, maxWaitMs: 80 }),
      /took too long/
    );
    fake.server.close();
  });

  await check("a missing file is reported", async () => {
    await assert.rejects(assembly.transcribeAudio(path.join(dir, "nope.mp3"), {}), /could not be found/);
  });

  await check("a differently named key in .env is found", async () => {
    const fake = await startFakeAssembly({ result: () => COMPLETED });
    process.env.ASSEMBLYAI_BASE_URL = fake.url;
    delete process.env.ASSEMBLYAI_API_KEY;
    process.env.MY_ASSEMBLY_AI_KEY = "other-name-key";
    await assembly.transcribeAudio(audio, { language: "hi", ...fast });
    fake.server.close();
    assert.ok(fake.state.auth.every((value) => value === "other-name-key"));
    delete process.env.MY_ASSEMBLY_AI_KEY;
    process.env.ASSEMBLYAI_API_KEY = "test-key-123";
  });

  await check("no key at all gives a clear message", async () => {
    const saved = process.env.ASSEMBLYAI_API_KEY;
    delete process.env.ASSEMBLYAI_API_KEY;
    await assert.rejects(assembly.transcribeAudio(audio, {}), /key is missing/);
    process.env.ASSEMBLYAI_API_KEY = saved;
  });

  console.log("\nthe summary (fake Gemini)");
  process.env.GEMINI_API_KEY = "fake";
  delete process.env.GEMINI_MODEL;
  delete process.env.GEMINI_FALLBACK_MODELS;
  const gemini = require("../services/gemini");
  const quick = { timeoutMs: 200, totalMs: 5000, retryDelayMs: 5 };

  await check("the summary is read correctly and tidied", async () => {
    const fake = fakeGemini(() => ({ output_text: goodJson }));
    const result = await quiet(() => gemini.generateSummary("Speaker A: hi", quick));
    fake.restore();
    assert.strictEqual(result.summary, "Team agreed to ship on Friday.");
    assert.strictEqual(result.actionItems.length, 2);
    assert.strictEqual(result.actionItems[1].assignee, "Unassigned");
    assert.strictEqual(result.actionItems[1].deadline, "Not specified");
    assert.deepStrictEqual(result.speakers, [{ label: "A", name: "Priya" }]);
  });

  await check("the chosen summary language is in the prompt", async () => {
    const fake = fakeGemini(() => ({ output_text: goodJson }));
    await quiet(() => gemini.generateSummary("Speaker A: hi", { ...quick, languageName: "Kannada" }));
    fake.restore();
    assert.ok(fake.calls[0].input.includes("in Kannada"));
    assert.ok(fake.calls[0].input.includes('"Unassigned" and "Not specified"'));
  });

  await check("with no language chosen, the meeting's own language is used", async () => {
    const fake = fakeGemini(() => ({ output_text: goodJson }));
    await quiet(() => gemini.generateSummary("Speaker A: hi", quick));
    fake.restore();
    assert.ok(fake.calls[0].input.includes("same language as the transcript"));
  });

  await check("when the first model is busy (503) the next one answers", async () => {
    const fake = fakeGemini((request, count) => {
      if (count === 1) {
        const error = new Error("This model is currently experiencing high demand");
        error.status = 503;
        throw error;
      }
      return { output_text: goodJson };
    });
    const result = await quiet(() => gemini.generateSummary("t", quick));
    fake.restore();
    assert.strictEqual(fake.calls.length, 2);
    assert.strictEqual(fake.calls[0].model, "gemini-3.8-flash");
    assert.strictEqual(fake.calls[1].model, "gemini-3.6-flash");
    assert.strictEqual(result.summary, "Team agreed to ship on Friday.");
  });

  await check("a model that hangs is skipped", async () => {
    const fake = fakeGemini((request, count) =>
      count === 1 ? new Promise(() => {}) : { output_text: goodJson }
    );
    const result = await quiet(() => gemini.generateSummary("t", { ...quick, timeoutMs: 40 }));
    fake.restore();
    assert.strictEqual(fake.calls.length, 2);
    assert.ok(result.summary);
  });

  await check("an unreadable answer moves on to the next model", async () => {
    const fake = fakeGemini((request, count) => ({ output_text: count === 1 ? "not json" : goodJson }));
    const result = await quiet(() => gemini.generateSummary("t", quick));
    fake.restore();
    assert.strictEqual(fake.calls.length, 2);
    assert.ok(result.summary);
  });

  await check("a wrong key stops at once", async () => {
    const fake = fakeGemini(() => {
      const error = new Error("API key not valid");
      error.status = 403;
      throw error;
    });
    await assert.rejects(quiet(() => gemini.generateSummary("t", quick)), /API key/);
    fake.restore();
    assert.strictEqual(fake.calls.length, 1);
  });

  await check("when every model fails, it goes round twice and then reports the error", async () => {
    const fake = fakeGemini(() => {
      const error = new Error("overloaded");
      error.status = 503;
      throw error;
    });
    await assert.rejects(quiet(() => gemini.generateSummary("t", quick)), /overloaded/);
    fake.restore();
    assert.strictEqual(fake.calls.length, 6);
  });

  await check("models can be chosen in .env", async () => {
    process.env.GEMINI_MODEL = "my-model";
    process.env.GEMINI_FALLBACK_MODELS = "backup-1, backup-2";
    assert.deepStrictEqual(gemini.modelList(), ["my-model", "backup-1", "backup-2"]);
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_FALLBACK_MODELS;
  });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
};

run().catch((error) => {
  console.error("The test itself crashed:", error);
  process.exit(1);
});
