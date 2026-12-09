require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const connectDB = require("./db");
const Meeting = require("./models/Meeting");
const authRoutes = require("./routes/authRoutes");
const meetingRoutes = require("./routes/meetingRoutes");
const taskRoutes = require("./routes/taskRoutes");
const analyticsRoutes = require("./routes/analyticsRoutes");
const chatRoutes = require("./routes/chatRoutes");
const translateRoutes = require("./routes/translateRoutes");
const { ownerRouter: shareOwnerRoutes, publicRouter: sharePublicRoutes } = require("./routes/shareRoutes");

// The server cannot sign people in without this secret key
if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is missing. Add it to server/.env and restart.");
  process.exit(1);
}

const app = express();

// Render puts one proxy in front of the server. This lets the rate
// limiter see the real address of each visitor.
app.set("trust proxy", 1);

app.use(helmet());

// Only allow the website address(es) listed in CLIENT_URL (comma separated).
// When CLIENT_URL is not set (local development), allow everything.
const allowedOrigins = process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(",").map((url) => url.trim())
  : true;

app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

app.get("/", (req, res) => {
  res.json({ message: "ScribWave API is running" });
});

app.use("/api/auth", authRoutes);
app.use("/api/meetings", chatRoutes);
app.use("/api/meetings", translateRoutes);
app.use("/api/meetings", shareOwnerRoutes);
app.use("/api/meetings", meetingRoutes);
app.use("/api/tasks", taskRoutes);
app.use("/api/analytics", analyticsRoutes);
// Public, read-only pages for meetings that the owner chose to share
app.use("/api/shared", sharePublicRoutes);

// Handles errors such as a wrong file type or a file that is too large
app.use((err, req, res, next) => {
  res.status(400).json({ error: err.message });
});

const PORT = process.env.PORT || 5000;

// A meeting still "processing" after 15 minutes can never finish (for example
// because the server restarted). Mark it as failed so it does not stay stuck.
const STALE_AFTER_MS = 15 * 60 * 1000;

const failStaleMeetings = async () => {
  try {
    const result = await Meeting.updateMany(
      {
        status: { $in: ["uploaded", "transcribing", "transcribed", "summarizing"] },
        updatedAt: { $lt: new Date(Date.now() - STALE_AFTER_MS) },
      },
      {
        status: "failed",
        errorMessage:
          "Processing was interrupted, for example by a server restart. Please upload the recording again.",
      }
    );
    if (result.modifiedCount > 0) {
      console.log(`Marked ${result.modifiedCount} stuck meetings as failed`);
    }
  } catch (error) {
    console.error("Stuck meeting check failed:", error.message);
  }
};

connectDB().then(() => {
  failStaleMeetings();
  setInterval(failStaleMeetings, 5 * 60 * 1000);

  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
});
