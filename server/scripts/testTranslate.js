// Checks the "translate the summary" feature with a fake Gemini and a fake database.
// No internet, key or database is needed.
// Run from the server folder:  node scripts/testTranslate.js
const assert = require("assert");
const path = require("path");
const Module = require("module");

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

const quiet = async (fn) => {
  const saved = [console.error, console.warn, console.log];
  console.error = console.warn = console.log = () => {};
  try {
    return await fn();
  } finally {
    [console.error, console.warn, console.log] = saved;
  }
};

// ---------- fakes ----------
const geminiCalls = [];
let geminiScript = () => ({ output_text: "{}" });

const db = {
  meeting: null,
  summary: null,
  translations: [],
  queries: [],
  updates: [],
};

const sameQuery = (doc, query) => Object.keys(query).every((key) => String(doc[key]) === String(query[key]));

const router = { handlers: {} };
["get", "post"].forEach((method) => {
  router[method] = (route, ...handlers) => {
    router.handlers[`${method.toUpperCase()} ${route}`] = handlers;
  };
});

const originalLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === "@google/genai") {
    return {
      GoogleGenAI: class {
        constructor() {
          this.interactions = {
            create: async (req) => {
              geminiCalls.push(req);
              return geminiScript(req, geminiCalls.length);
            },
          };
        }
      },
    };
  }
  if (request === "express") return { Router: () => router };
  if (request === "mongoose") return { Types: { ObjectId: { isValid: (id) => /^[0-9a-f]{24}$/.test(String(id)) } } };
  if (/middleware\/auth$/.test(request)) return (req, res, next) => next();
  if (/models\/Meeting$/.test(request)) {
    return {
      findOne: async (query) => {
        db.queries.push(query);
        return db.meeting && sameQuery(db.meeting, query) ? db.meeting : null;
      },
    };
  }
  if (/models\/Summary$/.test(request)) return { findOne: async () => db.summary };
  if (/models\/Translation$/.test(request)) {
    return {
      findOne: async (query) => db.translations.find((doc) => sameQuery(doc, query)) || null,
      find: async (query) => db.translations.filter((doc) => sameQuery(doc, query)),
      findOneAndUpdate: async (query, update) => {
        db.updates.push({ query, update });
        const doc = { ...query, ...update.$set };
        db.translations.push(doc);
        return doc;
      },
    };
  }
  return originalLoad.call(this, request, parent, ...rest);
};

process.env.GEMINI_API_KEY = "fake";
delete process.env.GEMINI_MODEL;
delete process.env.GEMINI_FALLBACK_MODELS;

const translate = require("../services/translate");
require("../routes/translateRoutes");

const quick = { timeoutMs: 200, totalMs: 5000, retryDelayMs: 5 };
const ITEMS = [
  { task: "Send the plan", deadline: "Friday", assignee: "Priya", completed: false, _id: "a1" },
  { task: "Book the room", deadline: "Not specified", assignee: "Unassigned", completed: true, _id: "a2" },
];
const good = JSON.stringify({
  summary: "ತಂಡವು ಶುಕ್ರವಾರ ಬಿಡುಗಡೆ ಮಾಡಲು ಒಪ್ಪಿತು.",
  action_items: [
    { task: "ಯೋಜನೆಯನ್ನು ಕಳುಹಿಸಿ", deadline: "ಶುಕ್ರವಾರ" },
    { task: "ಕೋಣೆಯನ್ನು ಕಾಯ್ದಿರಿಸಿ", deadline: "ನಿರ್ದಿಷ್ಟಪಡಿಸಲಾಗಿಲ್ಲ" },
  ],
});

const call = async (routeName, req) => {
  const handlers = router.handlers[routeName];
  const handler = handlers[handlers.length - 1];
  let out;
  const res = {
    status(code) {
      this.code = code;
      return this;
    },
    json(body) {
      out = { code: this.code || 200, body };
    },
  };
  await quiet(() => handler(req, res));
  return out;
};

const ID = "507f1f77bcf86cd799439011";
const request = (body, userId = "u1", id = ID) => ({ params: { id }, body, user: { _id: userId } });
const freshDb = () => {
  db.meeting = { _id: ID, owner: "u1", status: "done" };
  db.summary = { summaryText: "The team agreed to ship on Friday.", actionItems: ITEMS };
  db.translations = [];
  db.queries = [];
  db.updates = [];
  geminiCalls.length = 0;
  geminiScript = () => ({ output_text: good });
};

const run = async () => {
  console.log("the translation service");
  await check("the fingerprint ignores ticks but notices changed text", () => {
    const a = translate.sourceHash("S", ITEMS);
    const ticked = ITEMS.map((item) => ({ ...item, completed: !item.completed }));
    assert.strictEqual(translate.sourceHash("S", ticked), a);
    assert.notStrictEqual(translate.sourceHash("S2", ITEMS), a);
    assert.notStrictEqual(translate.sourceHash("S", [{ ...ITEMS[0], task: "Other" }, ITEMS[1]]), a);
  });

  await check("the prompt names the language and carries the notes", () => {
    const prompt = translate.buildPrompt("Hello team", [{ task: "A", deadline: "Friday" }], "Kannada");
    assert.ok(prompt.includes("into Kannada"));
    assert.ok(prompt.includes("Hello team"));
    assert.ok(prompt.includes('"task":"A"'));
    assert.ok(prompt.includes('exactly "Not specified"'));
  });

  await check("a translation is read and 'Not specified' stays in English", async () => {
    freshDb();
    const result = await quiet(() =>
      translate.translateSummary({ summaryText: "x", actionItems: ITEMS, languageName: "Kannada" }, quick)
    );
    assert.strictEqual(result.actionItems.length, 2);
    assert.strictEqual(result.actionItems[0].deadline, "ಶುಕ್ರವಾರ");
    assert.strictEqual(result.actionItems[1].deadline, "Not specified");
    assert.ok(result.summaryText.startsWith("ತಂಡ"));
  });

  await check("only task and deadline are sent to the AI, not ids or names", async () => {
    freshDb();
    await quiet(() => translate.translateSummary({ summaryText: "x", actionItems: ITEMS, languageName: "Hindi" }, quick));
    const sent = geminiCalls[0].input;
    assert.ok(!sent.includes("a1") && !sent.includes("Priya"));
  });

  await check("a wrong number of action items is not accepted; the next model is tried", async () => {
    freshDb();
    geminiScript = (req, count) =>
      count === 1
        ? { output_text: JSON.stringify({ summary: "x", action_items: [{ task: "only one", deadline: "d" }] }) }
        : { output_text: good };
    const result = await quiet(() =>
      translate.translateSummary({ summaryText: "x", actionItems: ITEMS, languageName: "Kannada" }, quick)
    );
    assert.strictEqual(geminiCalls.length, 2);
    assert.strictEqual(geminiCalls[1].model, "gemini-3.6-flash");
    assert.strictEqual(result.actionItems.length, 2);
  });

  await check("an empty translation is not accepted", async () => {
    freshDb();
    geminiScript = () => ({ output_text: JSON.stringify({ summary: "  ", action_items: [] }) });
    await assert.rejects(
      quiet(() => translate.translateSummary({ summaryText: "x", actionItems: [], languageName: "Hindi" }, quick)),
      /empty/
    );
  });

  await check("a meeting with no action items can still be translated", async () => {
    freshDb();
    geminiScript = () => ({ output_text: JSON.stringify({ summary: "नमस्ते टीम।", action_items: [] }) });
    const result = await quiet(() =>
      translate.translateSummary({ summaryText: "Hello team.", actionItems: [], languageName: "Hindi" }, quick)
    );
    assert.deepStrictEqual(result.actionItems, []);
    assert.strictEqual(result.summaryText, "नमस्ते टीम।");
  });

  console.log("\nthe translate route");
  await check("a missing, wrong or 'same' language is refused", async () => {
    freshDb();
    for (const body of [undefined, {}, { language: "same" }, { language: "klingon" }, { language: { $ne: 1 } }, { language: ["kn"] }]) {
      const out = await call("POST /:id/translate", request(body));
      assert.strictEqual(out.code, 400, JSON.stringify(body));
    }
    assert.strictEqual(geminiCalls.length, 0);
  });

  await check("only the owner's meeting is found", async () => {
    freshDb();
    const out = await call("POST /:id/translate", request({ language: "kn" }, "someone-else"));
    assert.strictEqual(out.code, 404);
    assert.deepStrictEqual(db.queries[0], { _id: ID, owner: "someone-else" });
    const bad = await call("POST /:id/translate", request({ language: "kn" }, "u1", "not-an-id"));
    assert.strictEqual(bad.code, 404);
  });

  await check("a meeting that is still processing is refused", async () => {
    freshDb();
    db.meeting.status = "summarizing";
    assert.strictEqual((await call("POST /:id/translate", request({ language: "kn" }))).code, 409);
  });

  await check("a meeting without a summary is refused", async () => {
    freshDb();
    db.summary = null;
    assert.strictEqual((await call("POST /:id/translate", request({ language: "kn" }))).code, 409);
  });

  await check("a new translation is made, saved and returned", async () => {
    freshDb();
    const out = await call("POST /:id/translate", request({ language: "kn" }));
    assert.strictEqual(out.code, 200);
    assert.strictEqual(out.body.language, "kn");
    assert.strictEqual(out.body.languageName, "Kannada");
    assert.strictEqual(out.body.cached, false);
    assert.strictEqual(out.body.actionItems.length, 2);
    assert.strictEqual(db.updates.length, 1);
    assert.strictEqual(db.updates[0].query.language, "kn");
    assert.ok(db.updates[0].update.$set.sourceHash);
    assert.strictEqual(geminiCalls.length, 1);
  });

  await check("asking again uses the saved one and does not call the AI", async () => {
    // freshDb() above left one saved translation behind
    geminiCalls.length = 0;
    const out = await call("POST /:id/translate", request({ language: "kn" }));
    assert.strictEqual(out.body.cached, true);
    assert.strictEqual(geminiCalls.length, 0);
  });

  await check("when the summary has changed, it is translated again", async () => {
    db.summary = { summaryText: "A different summary.", actionItems: ITEMS };
    geminiCalls.length = 0;
    const out = await call("POST /:id/translate", request({ language: "kn" }));
    assert.strictEqual(out.body.cached, false);
    assert.strictEqual(geminiCalls.length, 1);
  });

  await check("a busy Google gives a friendly message", async () => {
    freshDb();
    geminiScript = () => {
      const error = new Error("high demand");
      error.status = 503;
      throw error;
    };
    const out = await call("POST /:id/translate", request({ language: "hi" }));
    assert.strictEqual(out.code, 503);
    assert.ok(/busy/i.test(out.body.error));
    assert.strictEqual(db.updates.length, 0, "nothing is saved when it fails");
  });

  await check("too many new translations in a minute are slowed down", async () => {
    freshDb();
    db.meeting.owner = "heavy-user";
    const languagesToTry = ["hi", "ta", "te", "ml", "mr", "bn", "gu", "pa", "ur", "ne", "es", "fr"];
    const codes = [];
    for (const language of languagesToTry) {
      const out = await call("POST /:id/translate", request({ language }, "heavy-user"));
      codes.push(out.code);
    }
    assert.ok(codes.includes(429), codes.join(","));
    assert.strictEqual(codes.filter((code) => code === 200).length, 10);
  });

  console.log("\nthe list of saved translations");
  await check("only up-to-date translations of the owner's meeting are listed", async () => {
    freshDb();
    await call("POST /:id/translate", request({ language: "kn" }, "u1"));
    db.translations.push({ meetingId: ID, language: "hi", summaryText: "old", actionItems: [], sourceHash: "outdated" });
    const out = await call("GET /:id/translations", request(undefined));
    assert.strictEqual(out.code, 200);
    assert.deepStrictEqual(out.body.translations.map((item) => item.language), ["kn"]);
    const stranger = await call("GET /:id/translations", request(undefined, "someone-else"));
    assert.strictEqual(stranger.code, 404);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
};

run().catch((error) => {
  console.error("The test itself crashed:", error);
  process.exit(1);
});
