const Meeting = require("../models/Meeting");
const Transcript = require("../models/Transcript");
const Summary = require("../models/Summary");
const { transcribeAudio } = require("./assemblyai");
const { generateSummary } = require("./gemini");
const { languageName } = require("./languages");

const processMeeting = async (meetingId) => {
  let stage = "transcription";

  try {
    // ---- Part 1: transcription ----
    const meeting = await Meeting.findByIdAndUpdate(
      meetingId,
      { status: "transcribing" },
      { returnDocument: "after" }
    );
    if (!meeting) return; // the meeting was deleted in the meantime

    // The language chosen on the upload page ("auto" lets AssemblyAI find it)
    const result = await transcribeAudio(meeting.audioFilePath, {
      language: meeting.language || "auto",
    });

    const speakerSegments = (result.utterances || []).map((u) => ({
      speaker: u.speaker,
      text: u.text,
      start: u.start,
      end: u.end,
    }));
    const fullText = result.text || "";

    // Length of the recording: AssemblyAI gives it in seconds. If it is missing,
    // use the end of the last spoken part instead.
    const lastSegmentEnd = speakerSegments.reduce(
      (max, segment) => Math.max(max, segment.end || 0),
      0
    );
    const durationMs = result.audio_duration
      ? Math.round(result.audio_duration * 1000)
      : lastSegmentEnd;

    // The language that was really spoken (found by AssemblyAI, or the one chosen)
    const spokenLanguage =
      result.language_code || (meeting.language && meeting.language !== "auto" ? meeting.language : "");

    await Transcript.create({ meetingId, fullText, speakerSegments });
    await Meeting.findByIdAndUpdate(meetingId, {
      status: "transcribed",
      durationMs,
      ...(spokenLanguage ? { detectedLanguage: spokenLanguage } : {}),
    });
    console.log(`Meeting ${meetingId} transcribed${spokenLanguage ? ` (${spokenLanguage})` : ""}`);

    // ---- Part 2: summary, action items and speaker names ----
    stage = "summary";
    await Meeting.findByIdAndUpdate(meetingId, { status: "summarizing" });

    if (!fullText.trim()) {
      await Summary.create({
        meetingId,
        summaryText: "No speech was detected in this recording.",
        actionItems: [],
        speakers: [],
      });
    } else {
      // Give the AI the speaker-labelled version when we have it
      const transcriptText =
        speakerSegments.length > 0
          ? speakerSegments.map((s) => `Speaker ${s.speaker}: ${s.text}`).join("\n")
          : fullText;

      // "same" = write the notes in the language of the meeting
      const wanted = meeting.summaryLanguage || "same";
      const { summary, actionItems, speakers } = await generateSummary(transcriptText, {
        languageName: wanted === "same" ? "" : languageName(wanted),
      });
      await Summary.create({
        meetingId,
        summaryText: summary,
        actionItems,
        speakers,
      });
    }

    await Meeting.findByIdAndUpdate(meetingId, { status: "done" });
    console.log(`Meeting ${meetingId} summarized`);
  } catch (error) {
    const message = error.response?.data?.error || error.message;
    console.error(`Processing failed for meeting ${meetingId} (${stage}):`, message);
    await Meeting.findByIdAndUpdate(meetingId, {
      status: "failed",
      errorMessage: `Failed during ${stage}: ${message}`,
    });
  }
};

module.exports = { processMeeting };
