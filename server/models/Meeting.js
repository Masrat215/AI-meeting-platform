const mongoose = require("mongoose");

const meetingSchema = new mongoose.Schema(
  {
    // The user who uploaded this meeting
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    title: { type: String, required: true, trim: true },
    originalFileName: { type: String },
    audioFilePath: { type: String },
    status: {
      type: String,
      enum: [
        "uploaded",
        "transcribing",
        "transcribed",
        "summarizing",
        "done",
        "failed",
      ],
      default: "uploaded",
    },
    createdBy: { type: String, default: "Guest" },
    errorMessage: { type: String },
    // Length of the recording in milliseconds (saved when the transcript is ready)
    durationMs: { type: Number, default: 0 },
    // Secret code in the public share link. Empty means the meeting is not shared.
    shareToken: { type: String, index: true },
    // Language chosen for the recording: "auto" or a code such as "hi" or "kn"
    language: { type: String, default: "auto" },
    // Language of the written summary: "same" (as the meeting) or a code such as "en"
    summaryLanguage: { type: String, default: "same" },
    // The language that was really spoken (found by AssemblyAI)
    detectedLanguage: { type: String },
    // Where the audio came from
    source: { type: String, enum: ["upload", "recording"], default: "upload" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Meeting", meetingSchema);
