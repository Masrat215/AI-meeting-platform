const express = require("express");
const mongoose = require("mongoose");
const requireAuth = require("../middleware/auth");
const Meeting = require("../models/Meeting");
const Summary = require("../models/Summary");
const Translation = require("../models/Translation");
const { createRateLimiter, friendlyError } = require("../services/chat");
const { translateSummary, sourceHash } = require("../services/translate");
const { isSummaryLanguage, languageName } = require("../services/languages");

const router = express.Router();

// 10 new translations per minute for each user
const allowTranslation = createRateLimiter(10, 60 * 1000);

const findOwnMeeting = (req) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
  return Meeting.findOne({ _id: req.params.id, owner: req.user._id });
};

const view = (translation, cached) => ({
  language: translation.language,
  languageName: languageName(translation.language),
  summaryText: translation.summaryText,
  actionItems: translation.actionItems.map((item) => ({ task: item.task, deadline: item.deadline })),
  cached,
});

// GET /api/meetings/:id/translations -> the translations that are already saved and still up to date
router.get("/:id/translations", requireAuth, async (req, res) => {
  try {
    const meeting = await findOwnMeeting(req);
    if (!meeting) return res.status(404).json({ error: "Meeting not found" });

    const summary = await Summary.findOne({ meetingId: meeting._id });
    if (!summary) return res.json({ translations: [] });

    const hash = sourceHash(summary.summaryText, summary.actionItems);
    const saved = await Translation.find({ meetingId: meeting._id, sourceHash: hash });
    res.json({ translations: saved.map((translation) => view(translation, true)) });
  } catch (error) {
    res.status(500).json({ error: "Could not load the translations." });
  }
});

// POST /api/meetings/:id/translate  body: { language }
router.post("/:id/translate", requireAuth, async (req, res) => {
  try {
    const language = req.body && req.body.language;
    if (typeof language !== "string" || language === "same" || !isSummaryLanguage(language)) {
      return res.status(400).json({ error: "Please choose a language." });
    }

    const meeting = await findOwnMeeting(req);
    if (!meeting) return res.status(404).json({ error: "Meeting not found" });
    if (meeting.status !== "done") {
      return res.status(409).json({ error: "This meeting is still being processed." });
    }

    const summary = await Summary.findOne({ meetingId: meeting._id });
    if (!summary || !String(summary.summaryText || "").trim()) {
      return res.status(409).json({ error: "This meeting has no summary to translate." });
    }

    const hash = sourceHash(summary.summaryText, summary.actionItems);

    // Already translated and nothing has changed since: no need to ask the AI again
    const saved = await Translation.findOne({ meetingId: meeting._id, language, sourceHash: hash });
    if (saved) return res.json(view(saved, true));

    if (!allowTranslation(String(req.user._id))) {
      return res.status(429).json({ error: "Too many translations. Please wait a minute and try again." });
    }

    const result = await translateSummary({
      summaryText: summary.summaryText,
      actionItems: summary.actionItems,
      languageName: languageName(language),
    });

    const translation = await Translation.findOneAndUpdate(
      { meetingId: meeting._id, language },
      {
        $set: {
          summaryText: result.summaryText,
          actionItems: result.actionItems,
          sourceHash: hash,
        },
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );

    res.json(view(translation, false));
  } catch (error) {
    console.error("Translation failed:", error.message);
    const problem = friendlyError(error);
    res.status(problem.status).json({ error: problem.message });
  }
});

module.exports = router;
