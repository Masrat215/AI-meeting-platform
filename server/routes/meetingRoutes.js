const express = require("express");
const fs = require("fs");
const mongoose = require("mongoose");
const upload = require("../middleware/upload");
const requireAuth = require("../middleware/auth");
const checkUploadLimit = require("../middleware/uploadLimit");
const Meeting = require("../models/Meeting");
const Transcript = require("../models/Transcript");
const Summary = require("../models/Summary");
const Translation = require("../models/Translation");
const { processMeeting } = require("../services/meetingProcessor");
const { isSpokenLanguage, isSummaryLanguage } = require("../services/languages");

const router = express.Router();

// Every route below needs a logged-in user
router.use(requireAuth);

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

// Finds a meeting only if it belongs to the logged-in user
const findOwnMeeting = (req) => {
  if (!isValidId(req.params.id)) return null;
  return Meeting.findOne({ _id: req.params.id, owner: req.user._id });
};

// POST /api/meetings/upload -> receive audio, create meeting, start processing
router.post(
  "/upload",
  checkUploadLimit,
  upload.single("audio"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "Please attach an audio file" });
      }

      const title = (req.body && req.body.title) || req.file.originalname;

      // Language choices from the upload page. Anything unknown becomes the safe default.
      const body = req.body || {};
      const language = isSpokenLanguage(body.language) ? body.language : "auto";
      const summaryLanguage = isSummaryLanguage(body.summaryLanguage) ? body.summaryLanguage : "same";
      const source = body.source === "recording" ? "recording" : "upload";

      const meeting = await Meeting.create({
        owner: req.user._id,
        title,
        originalFileName: req.file.originalname,
        audioFilePath: req.file.path,
        language,
        summaryLanguage,
        source,
      });

      // Reply straight away; the processing continues in the background
      res.status(201).json({ message: "Audio uploaded successfully", meeting });

      processMeeting(meeting._id);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

// Meetings that are still being worked on
const PROCESSING = ["uploaded", "transcribing", "transcribed", "summarizing"];

// Makes typed text safe to use in a search, so that characters such as
// ( or .* are treated as plain letters
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Returns a Date, or null when the text is empty or not a real date
const parseDate = (value) => {
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
};

// GET /api/meetings -> the user's meetings, with search, filters and sorting
// Optional query: q, status (all|done|processing|failed), from, to,
// sort (newest|oldest|title), limit (1 to 100, default 10)
router.get("/", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().slice(0, 100);
    const status = String(req.query.status || "all");
    const sort = String(req.query.sort || "newest");
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
    const from = parseDate(req.query.from);
    const to = parseDate(req.query.to);

    const filter = { owner: req.user._id };

    if (q) {
      const pattern = new RegExp(escapeRegex(q), "i");
      filter.$or = [{ title: pattern }, { originalFileName: pattern }];
    }

    if (status === "done" || status === "failed") {
      filter.status = status;
    } else if (status === "processing") {
      filter.status = { $in: PROCESSING };
    }

    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = from;
      if (to) filter.createdAt.$lte = to;
    }

    const order =
      sort === "oldest"
        ? { createdAt: 1 }
        : sort === "title"
        ? { title: 1, createdAt: -1 }
        : { createdAt: -1 };

    const query = Meeting.find(filter).sort(order).limit(limit);
    // Sort titles without caring about capital letters
    if (sort === "title") query.collation({ locale: "en", strength: 2 });

    const [meetings, total, allCount, doneCount, failedCount] = await Promise.all([
      query,
      Meeting.countDocuments(filter),
      Meeting.countDocuments({ owner: req.user._id }),
      Meeting.countDocuments({ owner: req.user._id, status: "done" }),
      Meeting.countDocuments({ owner: req.user._id, status: "failed" }),
    ]);

    res.json({
      meetings,
      total,
      hasMore: total > meetings.length,
      // Totals for all of the user's meetings, whatever the filter is
      stats: {
        total: allCount,
        done: doneCount,
        failed: failedCount,
        processing: allCount - doneCount - failedCount,
      },
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/meetings/:id -> one meeting with its transcript and summary
router.get("/:id", async (req, res) => {
  try {
    const meeting = await findOwnMeeting(req);
    if (!meeting) {
      return res.status(404).json({ error: "Meeting not found" });
    }

    const transcript = await Transcript.findOne({ meetingId: meeting._id });
    const summary = await Summary.findOne({ meetingId: meeting._id });

    res.json({ meeting, transcript, summary });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/meetings/:id/retry -> run a failed meeting again from the start
router.post("/:id/retry", async (req, res) => {
  try {
    const meeting = await findOwnMeeting(req);
    if (!meeting) {
      return res.status(404).json({ error: "Meeting not found" });
    }

    if (meeting.status !== "failed") {
      return res.status(400).json({ error: "Only failed meetings can be retried" });
    }

    if (!meeting.audioFilePath || !fs.existsSync(meeting.audioFilePath)) {
      return res.status(400).json({
        error:
          "The audio file is no longer on the server. Please upload the recording again.",
      });
    }

    await Transcript.deleteMany({ meetingId: meeting._id });
    await Summary.deleteMany({ meetingId: meeting._id });

    meeting.status = "uploaded";
    meeting.errorMessage = undefined;
    await meeting.save();

    res.json({ message: "Retry started", meeting });

    processMeeting(meeting._id);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/meetings/:id -> remove a meeting, its results and its audio file
router.delete("/:id", async (req, res) => {
  try {
    const meeting = await findOwnMeeting(req);
    if (!meeting) {
      return res.status(404).json({ error: "Meeting not found" });
    }

    if (meeting.audioFilePath) {
      await fs.promises.unlink(meeting.audioFilePath).catch(() => {});
    }

    await Transcript.deleteMany({ meetingId: meeting._id });
    await Summary.deleteMany({ meetingId: meeting._id });
    await Translation.deleteMany({ meetingId: meeting._id });
    await meeting.deleteOne();

    res.json({ message: "Meeting deleted" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PATCH /api/meetings/:id/speakers -> set or clear the real name of one speaker
router.patch("/:id/speakers", async (req, res) => {
  try {
    const meeting = await findOwnMeeting(req);
    if (!meeting) {
      return res.status(404).json({ error: "Meeting not found" });
    }

    const label = String((req.body && req.body.label) || "")
      .trim()
      .toUpperCase();
    const name = String((req.body && req.body.name) || "").trim();

    if (!/^[A-Z]$/.test(label)) {
      return res.status(400).json({ error: "Invalid speaker" });
    }
    if (name.length > 40) {
      return res
        .status(400)
        .json({ error: "Names can be up to 40 characters long" });
    }

    const summary = await Summary.findOne({ meetingId: meeting._id });
    if (!summary) {
      return res
        .status(400)
        .json({ error: "Speaker names can be edited once the summary is ready" });
    }

    const others = summary.speakers.filter((s) => s.label !== label);
    summary.speakers = name ? [...others, { label, name }] : others;
    await summary.save();

    res.json({ summary });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PATCH /api/meetings/:id/actions/:itemId -> tick or untick one action item
router.patch("/:id/actions/:itemId", async (req, res) => {
  try {
    const meeting = await findOwnMeeting(req);
    if (!meeting) {
      return res.status(404).json({ error: "Meeting not found" });
    }

    if (!isValidId(req.params.itemId)) {
      return res.status(404).json({ error: "Action item not found" });
    }

    const completed = req.body && req.body.completed;
    if (typeof completed !== "boolean") {
      return res.status(400).json({ error: "completed must be true or false" });
    }

    const summary = await Summary.findOne({ meetingId: meeting._id });
    const item = summary ? summary.actionItems.id(req.params.itemId) : null;
    if (!item) {
      return res.status(404).json({ error: "Action item not found" });
    }

    item.completed = completed;
    item.completedAt = completed ? new Date() : null;
    await summary.save();

    res.json({ item });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
