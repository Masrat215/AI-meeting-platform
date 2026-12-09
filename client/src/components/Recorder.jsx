import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Info, Mic, Pause, Play, RotateCcw, Square } from "lucide-react";
import Button from "./ui/Button";

// Records the microphone in the browser and hands back an audio file.
// The file goes to the server like any uploaded recording.

const MAX_MS = 2 * 60 * 60 * 1000; // 2 hours
const BIT_RATE = 64000; // plenty for speech, and keeps the file small
const BAR_WIDTH = 3;
const BAR_GAP = 3;
const SAMPLE_EVERY_MS = 55; // how often a new bar is added to the waveform
const SILENT_AFTER_MS = 5000;
const SILENT_LEVEL = 0.012;

const MIME_CHOICES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

const pickMime = () => {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  return MIME_CHOICES.find((type) => MediaRecorder.isTypeSupported(type)) || "";
};

const extensionFor = (mime) =>
  mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";

const pad = (number) => String(number).padStart(2, "0");

const clock = (ms) => {
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
};

const fileNameFor = (mime, date = new Date()) =>
  `Recording-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(
    date.getHours()
  )}${pad(date.getMinutes())}.${extensionFor(mime)}`;

// Turns the browser's error into words a person can act on
const explainError = (error) => {
  const name = error && error.name;
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Microphone access is blocked. Click the lock icon next to the web address, allow the microphone, then try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found. Connect one and try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Your microphone is being used by another app. Close that app and try again.";
  }
  return "The recording could not start. Please try again.";
};

function Recorder({ disabled = false, onFile, onBusyChange }) {
  // idle -> starting -> recording <-> paused -> done
  const [status, setStatus] = useState("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [silent, setSilent] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [announce, setAnnounce] = useState("");

  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const mimeRef = useRef("");
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const frameRef = useRef(0);
  const timerRef = useRef(0);
  const levelsRef = useRef([]);
  const lastSampleRef = useRef(0);
  const peakRef = useRef(0);
  const silentRef = useRef(false);
  const accumulatedRef = useRef(0); // time recorded before the current stretch
  const stretchStartRef = useRef(0); // when the current stretch began
  const statusRef = useRef("idle");
  const urlRef = useRef("");

  // Keeps the state (for the screen) and the ref (for timers and frames) the same
  const changeStatus = useCallback((next) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const active = status === "recording" || status === "paused";

  useEffect(() => {
    if (onBusyChange) onBusyChange(active || status === "starting");
  }, [active, status, onBusyChange]);

  const elapsedNow = () =>
    accumulatedRef.current +
    (statusRef.current === "recording" ? performance.now() - stretchStartRef.current : 0);

  // ---- drawing the waveform ----
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const slots = Math.floor(width / (BAR_WIDTH + BAR_GAP));
    const levels = levelsRef.current;
    const gradient = context.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, "#0d9488");
    gradient.addColorStop(1, "#22d3ee");
    context.fillStyle = gradient;

    const middle = height / 2;
    for (let slot = 0; slot < slots; slot++) {
      // the newest sample is on the right
      const index = levels.length - slots + slot;
      const level = index >= 0 ? levels[index] : 0;
      const barHeight = Math.max(3, level * (height - 6));
      const x = slot * (BAR_WIDTH + BAR_GAP);
      const y = middle - barHeight / 2;
      context.globalAlpha = index >= 0 ? 1 : 0.35;
      context.beginPath();
      if (context.roundRect) context.roundRect(x, y, BAR_WIDTH, barHeight, 1.5);
      else context.rect(x, y, BAR_WIDTH, barHeight);
      context.fill();
    }
    context.globalAlpha = 1;
  }, []);

  const sample = useCallback(() => {
    const analyser = analyserRef.current;
    if (!analyser) return 0;
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const value = (data[i] - 128) / 128;
      sum += value * value;
    }
    return Math.sqrt(sum / data.length); // 0 (silence) to about 1 (very loud)
  }, []);

  const loop = useCallback(
    (now) => {
      if (statusRef.current === "recording") {
        if (now - lastSampleRef.current >= SAMPLE_EVERY_MS) {
          lastSampleRef.current = now;
          const rms = sample();
          peakRef.current = Math.max(peakRef.current, rms);
          levelsRef.current.push(Math.min(1, Math.sqrt(rms) * 1.6));
          if (levelsRef.current.length > 600) levelsRef.current.splice(0, levelsRef.current.length - 600);
        }
      }
      draw();
      if (statusRef.current === "recording") {
        frameRef.current = requestAnimationFrame(loop);
      }
    },
    [draw, sample]
  );

  // Draw the resting waveform and keep it sharp when the window changes size
  useEffect(() => {
    draw();
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => draw());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [draw]);

  // ---- letting go of the microphone ----
  const releaseMicrophone = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    clearInterval(timerRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    analyserRef.current = null;
  }, []);

  const forgetPreview = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = "";
    setPreviewUrl("");
  }, []);

  // Leaving the page: stop recording and free the microphone
  useEffect(
    () => () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        try {
          recorder.stop();
        } catch {
          // already stopped
        }
      }
      releaseMicrophone();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [releaseMicrophone]
  );

  // A warning before a tab with a running recording is closed
  useEffect(() => {
    if (!active) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);

  const finish = useCallback(() => {
    const type = mimeRef.current || "audio/webm";
    const blob = new Blob(chunksRef.current, { type });
    chunksRef.current = [];
    const duration = elapsedNow();
    releaseMicrophone();

    if (blob.size === 0) {
      changeStatus("idle");
      setError("Nothing was recorded. Please try again.");
      return;
    }
    if (blob.size > 100 * 1024 * 1024) {
      changeStatus("idle");
      setError("This recording is larger than 100 MB. Please record a shorter meeting.");
      return;
    }

    const cleanType = type.split(";")[0];
    const file = new File([blob], fileNameFor(type), { type: cleanType, lastModified: Date.now() });
    const url = URL.createObjectURL(blob);
    urlRef.current = url;
    setPreviewUrl(url);
    setElapsed(duration);
    changeStatus("done");
    setAnnounce(`Recording stopped. ${clock(duration)} recorded.`);
    if (onFile) onFile(file, duration);
  }, [onFile, releaseMicrophone, changeStatus]);

  // ---- the buttons ----
  const start = async () => {
    setError("");
    setSilent(false);
    silentRef.current = false;

    if (!window.isSecureContext) {
      setError("Recording needs a secure page (https). The live website is secure. On your own computer, open http://localhost.");
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser cannot record audio. Please use a recent Chrome, Edge, Firefox or Safari.");
      return;
    }

    changeStatus("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;

      const mime = pickMime();
      mimeRef.current = mime;
      const recorder = new MediaRecorder(stream, {
        ...(mime ? { mimeType: mime } : {}),
        audioBitsPerSecond: BIT_RATE,
      });
      if (!mimeRef.current) mimeRef.current = recorder.mimeType || "audio/webm";
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = finish;
      recorder.onerror = () => {
        releaseMicrophone();
        changeStatus("idle");
        setError("The recording stopped because of a problem. Please try again.");
      };
      recorderRef.current = recorder;

      // The waveform listens to the same microphone
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        const audioContext = new AudioContextClass();
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 1024;
        audioContext.createMediaStreamSource(stream).connect(analyser);
        audioContextRef.current = audioContext;
        analyserRef.current = analyser;
      }

      levelsRef.current = [];
      peakRef.current = 0;
      lastSampleRef.current = 0;
      accumulatedRef.current = 0;
      stretchStartRef.current = performance.now();
      recorder.start(1000); // hand over a piece every second, so nothing is lost
      changeStatus("recording");
      setElapsed(0);
      setAnnounce("Recording started");

      frameRef.current = requestAnimationFrame(loop);
      timerRef.current = setInterval(() => {
        const now = elapsedNow();
        setElapsed(now);
        if (!silentRef.current && now > SILENT_AFTER_MS && peakRef.current < SILENT_LEVEL) {
          silentRef.current = true;
          setSilent(true);
        } else if (silentRef.current && peakRef.current >= SILENT_LEVEL) {
          silentRef.current = false;
          setSilent(false);
        }
        if (now >= MAX_MS) stop();
      }, 250);
    } catch (err) {
      releaseMicrophone();
      changeStatus("idle");
      setError(explainError(err));
    }
  };

  const stop = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    // time of the stretch that is ending is counted before the state changes
    accumulatedRef.current = elapsedNow();
    statusRef.current = "stopping";
    recorder.stop();
  };

  const pause = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    accumulatedRef.current = elapsedNow();
    recorder.pause();
    changeStatus("paused");
    setAnnounce("Recording paused");
  };

  const resume = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "paused") return;
    stretchStartRef.current = performance.now();
    recorder.resume();
    changeStatus("recording");
    setAnnounce("Recording resumed");
    frameRef.current = requestAnimationFrame(loop);
  };

  const again = () => {
    forgetPreview();
    levelsRef.current = [];
    setElapsed(0);
    changeStatus("idle");
    setAnnounce("");
    if (onFile) onFile(null, 0);
    requestAnimationFrame(draw);
  };

  const pill =
    status === "recording"
      ? { text: "Recording", style: "bg-red-500/15 text-red-600 dark:text-red-300", dot: "bg-red-500" }
      : status === "paused"
      ? { text: "Paused", style: "bg-amber-500/15 text-amber-700 dark:text-amber-300", dot: "bg-amber-500" }
      : status === "done"
      ? { text: "Recorded", style: "bg-teal-500/15 text-teal-700 dark:text-teal-300", dot: "bg-teal-500" }
      : { text: status === "starting" ? "Starting..." : "Ready", style: "bg-surface text-muted", dot: "bg-slate-400" };

  return (
    <div
      role="group"
      aria-label="Voice recorder"
      className="rounded-2xl border border-line bg-surface-2 p-5 sm:p-6"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <span
          className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${pill.style}`}
        >
          <span className="relative flex h-2 w-2">
            {status === "recording" && (
              <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-70 motion-safe:animate-ping" />
            )}
            <span className={`relative inline-flex h-2 w-2 rounded-full ${pill.dot}`} />
          </span>
          {pill.text}
        </span>
        <span
          role="timer"
          aria-live="off"
          className="font-display text-2xl font-bold tabular-nums tracking-tight"
        >
          {clock(elapsed)}
        </span>
      </div>

      <div className="relative overflow-hidden rounded-xl border border-line bg-surface">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Live sound level of your microphone"
          className="block h-24 w-full"
        />
      </div>

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {(status === "idle" || status === "starting") && (
          <Button
            type="button"
            onClick={start}
            disabled={disabled || status === "starting"}
            className="px-5 py-3"
            data-testid="start-recording"
          >
            <Mic size={18} /> {status === "starting" ? "Waiting for the microphone..." : "Start recording"}
          </Button>
        )}

        {active && (
          <>
            {status === "recording" ? (
              <Button type="button" variant="secondary" onClick={pause} data-testid="pause-recording">
                <Pause size={16} /> Pause
              </Button>
            ) : (
              <Button type="button" variant="secondary" onClick={resume} data-testid="resume-recording">
                <Play size={16} /> Resume
              </Button>
            )}
            <Button type="button" variant="dangerSolid" onClick={stop} className="px-5" data-testid="stop-recording">
              <Square size={15} /> Stop
            </Button>
          </>
        )}

        {status === "done" && (
          <Button type="button" variant="secondary" onClick={again} disabled={disabled} data-testid="record-again">
            <RotateCcw size={15} /> Record again
          </Button>
        )}

        {(status === "idle" || status === "starting") && (
          <p className="text-xs text-muted">Your browser will ask to use the microphone. Up to 2 hours.</p>
        )}
      </div>

      <AnimatePresence>
        {status === "done" && previewUrl && (
          <motion.div
            key="preview"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="mt-4"
          >
            <p className="mb-1.5 text-sm font-semibold">Listen before you upload</p>
            <audio controls src={previewUrl} className="w-full" data-testid="preview-audio" />
          </motion.div>
        )}
      </AnimatePresence>

      {silent && active && (
        <p className="mt-4 flex gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          <Info size={16} className="mt-0.5 shrink-0" />
          We cannot hear anything yet. Check that the right microphone is selected and not muted.
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="mt-4 flex gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          <Info size={16} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}

export default Recorder;
