const express = require("express");
const mongoose = require("mongoose");
const requireAuth = require("../middleware/auth");
const Meeting = require("../models/Meeting");
const Summary = require("../models/Summary");
const {
  newToken,
  isValidToken,
  publicView,
  createRateLimiter,
} = require("../services/share");

// ---- For the owner (logged in) ----  /api/meetings/:id/share
const ownerRouter = express.Router();

const findOwnMeeting = (req) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
  return Meeting.findOne({ _id: req.params.id, owner: req.user._id });
};

// Create the share link (or return the one that already exists)
ownerRouter.post("/:id/share", requireAuth, async (req, res) => {
  try {
    const meeting = await findOwnMeeting(req);
    if (!meeting) {
      return res.status(404).json({ error: "Meeting not found" });
    }
    if (meeting.status !== "done") {
      return res.status(409).json({ error: "Only finished meetings can be shared." });
    }

    if (!meeting.shareToken) {
      meeting.shareToken = newToken();
      // Sharing should not change the "last updated" time of the meeting
      await meeting.save({ timestamps: false });
    }
    res.json({ token: meeting.shareToken });
  } catch (error) {
    console.error("Share failed:", error.message);
    res.status(500).json({ error: "Could not create the share link." });
  }
});

// Stop sharing: the old link stops working at once
ownerRouter.delete("/:id/share", requireAuth, async (req, res) => {
  try {
    const meeting = await findOwnMeeting(req);
    if (!meeting) {
      return res.status(404).json({ error: "Meeting not found" });
    }
    await Meeting.updateOne(
      { _id: meeting._id },
      { $unset: { shareToken: 1 } },
      { timestamps: false }
    );
    res.json({ ok: true });
  } catch (error) {
    console.error("Unshare failed:", error.message);
    res.status(500).json({ error: "Could not stop sharing." });
  }
});

// ---- For anyone with the link (no login) ----  /api/shared/:token
const publicRouter = express.Router();

// 60 views per minute for each visitor
const allowView = createRateLimiter(60, 60 * 1000);

publicRouter.get("/:token", async (req, res) => {
  // Never keep a copy, so a stopped link cannot be opened from a cache
  res.set("Cache-Control", "no-store");
  try {
    if (!allowView(String(req.ip))) {
      return res.status(429).json({ error: "Too many requests. Please wait a minute." });
    }

    const notAvailable = () =>
      res
        .status(404)
        .json({ error: "This link is not available. The owner may have stopped sharing it." });

    if (!isValidToken(req.params.token)) return notAvailable();

    const meeting = await Meeting.findOne({ shareToken: req.params.token, status: "done" });
    if (!meeting) return notAvailable();

    const summary = await Summary.findOne({ meetingId: meeting._id });
    res.json(publicView(meeting, summary));
  } catch (error) {
    console.error("Shared view failed:", error.message);
    res.status(500).json({ error: "Could not load this page." });
  }
});

module.exports = { ownerRouter, publicRouter };
