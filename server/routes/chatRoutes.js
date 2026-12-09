const express = require("express");
const mongoose = require("mongoose");
const requireAuth = require("../middleware/auth");
const Meeting = require("../models/Meeting");
const Transcript = require("../models/Transcript");
const Summary = require("../models/Summary");
const {
  askMeeting,
  buildTranscriptText,
  cleanHistory,
  cleanQuestion,
  createRateLimiter,
  friendlyError,
} = require("../services/chat");

const router = express.Router();

// 12 questions per minute for each user
const allowQuestion = createRateLimiter(12, 60 * 1000);

// POST /api/meetings/:id/chat  body: { question, history }
router.post("/:id/chat", requireAuth, async (req, res) => {
  try {
    if (!allowQuestion(String(req.user._id))) {
      return res
        .status(429)
        .json({ error: "Too many questions. Please wait a minute and try again." });
    }

    const question = cleanQuestion(req.body && req.body.question);
    if (!question) {
      return res.status(400).json({ error: "Please type a question." });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: "Meeting not found" });
    }
    const meeting = await Meeting.findOne({ _id: req.params.id, owner: req.user._id });
    if (!meeting) {
      return res.status(404).json({ error: "Meeting not found" });
    }
    if (meeting.status !== "done") {
      return res
        .status(409)
        .json({ error: "This meeting is still being processed. Try again when it is done." });
    }

    const [transcript, summary] = await Promise.all([
      Transcript.findOne({ meetingId: meeting._id }),
      Summary.findOne({ meetingId: meeting._id }),
    ]);
    if (!transcript || !String(transcript.fullText || "").trim()) {
      return res.status(409).json({ error: "This meeting has no transcript to ask about." });
    }

    const answer = await askMeeting({
      transcriptText: buildTranscriptText(
        transcript.speakerSegments,
        transcript.fullText,
        summary && summary.speakers
      ),
      summaryText: summary && summary.summaryText,
      history: cleanHistory(req.body.history),
      question,
    });

    res.json({ answer });
  } catch (error) {
    console.error("Chat failed:", error.message);
    const problem = friendlyError(error);
    res.status(problem.status).json({ error: problem.message });
  }
});

module.exports = router;
