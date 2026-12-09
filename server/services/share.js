// Helpers for the public "share link" of a meeting.
const crypto = require("crypto");

// 32 random letters and digits that nobody can guess
const newToken = () => crypto.randomBytes(16).toString("hex");

const isValidToken = (token) => /^[a-f0-9]{32}$/.test(String(token || ""));

// What a visitor may see. Nothing else leaves the server: no transcript,
// no recording, no owner, no file names, no ids.
const publicView = (meeting, summary) => ({
  title: meeting.title,
  createdAt: meeting.createdAt,
  durationMs: meeting.durationMs || 0,
  summaryText: (summary && summary.summaryText) || "",
  actionItems: ((summary && summary.actionItems) || []).map((item) => ({
    task: item.task,
    assignee: item.assignee,
    deadline: item.deadline,
    completed: Boolean(item.completed),
  })),
});

// A small limiter kept in memory: at most `max` views per visitor per window
const createRateLimiter = (max, windowMs) => {
  const hits = new Map();
  return (key, now = Date.now()) => {
    const recent = (hits.get(key) || []).filter((time) => now - time < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    // Forget visitors that have been quiet, so the map does not grow forever
    if (hits.size > 1000) {
      for (const [other, times] of hits) {
        if (times.every((time) => now - time >= windowMs)) hits.delete(other);
      }
    }
    return true;
  };
};

module.exports = { newToken, isValidToken, publicView, createRateLimiter };
