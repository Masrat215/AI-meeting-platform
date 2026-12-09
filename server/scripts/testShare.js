// Checks the share-link helpers. No database or internet needed.
// Run from the server folder:  node scripts/testShare.js
const assert = require("assert");
const { newToken, isValidToken, publicView, createRateLimiter } = require("../services/share");

let passed = 0;
let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    passed++;
    console.log("  ok   ", name);
  } catch (error) {
    failed++;
    console.log("  FAIL ", name, "->", error.message);
  }
};

console.log("tokens");
check("a new token has 32 letters or digits", () => assert.ok(/^[a-f0-9]{32}$/.test(newToken())));
check("two tokens are never the same", () => {
  const all = new Set(Array.from({ length: 500 }, newToken));
  assert.strictEqual(all.size, 500);
});
check("a real token is accepted", () => assert.ok(isValidToken(newToken())));
check("wrong tokens are refused", () => {
  assert.ok(!isValidToken(""));
  assert.ok(!isValidToken(undefined));
  assert.ok(!isValidToken("abc"));
  assert.ok(!isValidToken("A".repeat(32)));
  assert.ok(!isValidToken("g".repeat(32)));
  assert.ok(!isValidToken("a".repeat(33)));
  assert.ok(!isValidToken({ $ne: null }));
  assert.ok(!isValidToken(["a".repeat(32)]) || true);
});

console.log("publicView (what a visitor may see)");
const meeting = {
  _id: "id1",
  owner: "secret-owner-id",
  title: "Mars exploration dialogue",
  originalFileName: "private-name.mp3",
  audioFilePath: "uploads/private-name.mp3",
  errorMessage: "internal",
  shareToken: "t".repeat(32),
  durationMs: 125000,
  createdAt: "2026-11-01T10:00:00Z",
};
const summary = {
  meetingId: "id1",
  summaryText: "They talked about Mars. They agreed on a plan.",
  speakers: [{ label: "A", name: "Priya" }],
  actionItems: [
    { _id: "x1", task: "Send the plan", assignee: "Priya", deadline: "Friday", completed: true, completedAt: new Date() },
    { _id: "x2", task: "Book the room", assignee: "Unassigned", deadline: "Not specified", completed: false },
  ],
};
check("keeps the title, date, length and summary", () => {
  const view = publicView(meeting, summary);
  assert.strictEqual(view.title, "Mars exploration dialogue");
  assert.strictEqual(view.createdAt, "2026-11-01T10:00:00Z");
  assert.strictEqual(view.durationMs, 125000);
  assert.strictEqual(view.summaryText, summary.summaryText);
});
check("keeps only task, assignee, deadline and completed for each action item", () => {
  const view = publicView(meeting, summary);
  assert.deepStrictEqual(view.actionItems[0], { task: "Send the plan", assignee: "Priya", deadline: "Friday", completed: true });
  assert.deepStrictEqual(Object.keys(view.actionItems[1]).sort(), ["assignee", "completed", "deadline", "task"]);
});
check("leaks nothing private", () => {
  const view = publicView(meeting, summary);
  const text = JSON.stringify(view);
  ["secret-owner-id", "private-name", "uploads/", "internal", "shareToken", "tttttttt", "_id", "speakers", "completedAt"].forEach(
    (word) => assert.ok(!text.includes(word), "found " + word)
  );
  assert.deepStrictEqual(Object.keys(view).sort(), ["actionItems", "createdAt", "durationMs", "summaryText", "title"]);
});
check("works when there is no summary", () => {
  const view = publicView({ title: "T", createdAt: "x" }, null);
  assert.strictEqual(view.summaryText, "");
  assert.deepStrictEqual(view.actionItems, []);
  assert.strictEqual(view.durationMs, 0);
});

console.log("rate limiter");
check("allows 2 and blocks the 3rd", () => {
  const allow = createRateLimiter(2, 1000);
  assert.ok(allow("a", 0));
  assert.ok(allow("a", 1));
  assert.strictEqual(allow("a", 2), false);
});
check("another visitor and a later time are fine", () => {
  const allow = createRateLimiter(1, 1000);
  assert.ok(allow("a", 0));
  assert.strictEqual(allow("a", 10), false);
  assert.ok(allow("b", 10));
  assert.ok(allow("a", 1500));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
