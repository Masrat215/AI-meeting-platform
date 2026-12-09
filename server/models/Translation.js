const mongoose = require("mongoose");

// A saved translation of a meeting's summary and action items.
// One document for each meeting and language, so a translation is only paid for once.
const translationSchema = new mongoose.Schema(
  {
    meetingId: { type: mongoose.Schema.Types.ObjectId, ref: "Meeting", required: true },
    // Language code, for example "kn" or "hi"
    language: { type: String, required: true },
    summaryText: { type: String, default: "" },
    // In the same order as the summary's action items
    actionItems: [
      {
        _id: false,
        task: { type: String, default: "" },
        deadline: { type: String, default: "" },
      },
    ],
    // A fingerprint of the text that was translated. If the summary changes, the translation is made again.
    sourceHash: { type: String, required: true },
  },
  { timestamps: true }
);

translationSchema.index({ meetingId: 1, language: 1 }, { unique: true });

module.exports = mongoose.model("Translation", translationSchema);
