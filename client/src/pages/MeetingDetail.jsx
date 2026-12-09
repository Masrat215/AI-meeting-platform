import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { motion } from "motion/react";
import { toast } from "sonner";
import {
  ArrowLeft,
  CalendarClock,
  Clock,
  FileAudio,
  FileDown,
  Globe,
  Info,
  ListChecks,
  MessageSquare,
  Mic,
  RotateCcw,
  Share2,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import api from "../api";
import Button from "../components/ui/Button";
import Skeleton from "../components/ui/Skeleton";
import ConfirmDialog from "../components/ConfirmDialog";
import ActionItemCard from "../components/ActionItemCard";
import MeetingChat from "../components/MeetingChat";
import PipelineStepper from "../components/PipelineStepper";
import ProgressBar from "../components/ProgressBar";
import ShareDialog from "../components/ShareDialog";
import SectionHeader from "../components/SectionHeader";
import SpeakerChips from "../components/SpeakerChips";
import StatusBadge from "../components/StatusBadge";
import TalkTime from "../components/TalkTime";
import TranslateBar from "../components/TranslateBar";
import {
  formatDate,
  formatDuration,
  formatTime,
  initialsOf,
  isFinished,
} from "../utils";
import { splitSentences } from "../sentences";
import { speakerColor, speakerDisplayName } from "../speakers";
import { exportMeetingPdf } from "../exportPdf";
import { languageName } from "../languages";

const STUCK_AFTER_MS = 10 * 60 * 1000;
const PREVIEW_COUNT = 10;

function MeetingDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [translations, setTranslations] = useState({}); // saved translations, by language code
  const [viewLanguage, setViewLanguage] = useState(""); // "" means the original
  const pendingActions = useRef(new Set());

  const loadMeeting = async () => {
    try {
      const response = await api.get(`/api/meetings/${id}`);
      setData(response.data);
      setError("");
    } catch (err) {
      setError(err.response?.data?.error || "Could not load this meeting.");
    }
  };

  useEffect(() => {
    loadMeeting();
  }, [id]);

  // Show the meeting title on the browser tab
  useEffect(() => {
    if (data?.meeting?.title) document.title = `${data.meeting.title} · ScribWave`;
  }, [data?.meeting?.title]);

  // Translations that were made earlier are saved on the server
  const isDone = data?.meeting?.status === "done";
  useEffect(() => {
    setTranslations({});
    setViewLanguage("");
    if (!isDone) return undefined;

    let cancelled = false;
    api
      .get(`/api/meetings/${id}/translations`)
      .then((response) => {
        if (cancelled) return;
        const saved = {};
        (response.data.translations || []).forEach((item) => {
          saved[item.language] = item;
        });
        setTranslations(saved);
      })
      .catch(() => {}); // not important: the person can translate again
    return () => {
      cancelled = true;
    };
  }, [id, isDone]);

  // While it is still processing, check again every 3 seconds
  useEffect(() => {
    if (!data || isFinished(data.meeting.status)) return;

    const timer = setInterval(loadMeeting, 3000);
    return () => clearInterval(timer);
  }, [data]);

  const handleRetry = async () => {
    try {
      setBusy(true);
      await api.post(`/api/meetings/${id}/retry`);
      toast.success("Retry started");
      await loadMeeting();
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not retry this meeting.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    try {
      setBusy(true);
      await api.delete(`/api/meetings/${id}`);
      toast.success("Meeting deleted");
      navigate("/app");
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not delete this meeting.");
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  const saveSpeakerName = async (label, name) => {
    try {
      const response = await api.patch(`/api/meetings/${id}/speakers`, {
        label,
        name,
      });
      setData((current) => ({ ...current, summary: response.data.summary }));
      toast.success(name ? "Speaker name saved" : "Speaker name removed");
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not save the name");
    }
  };

  // Tick or untick an action item. The change shows at once and is undone
  // if the server cannot save it.
  const toggleAction = async (item) => {
    if (!item._id || pendingActions.current.has(item._id)) return;
    pendingActions.current.add(item._id);

    const next = !item.completed;
    const setCompleted = (value) =>
      setData((current) => ({
        ...current,
        summary: {
          ...current.summary,
          actionItems: current.summary.actionItems.map((entry) =>
            entry._id === item._id ? { ...entry, completed: value } : entry
          ),
        },
      }));

    setCompleted(next);
    try {
      await api.patch(`/api/meetings/${id}/actions/${item._id}`, {
        completed: next,
      });
    } catch (err) {
      setCompleted(!next);
      toast.error(err.response?.data?.error || "Could not update this task.");
    } finally {
      pendingActions.current.delete(item._id);
    }
  };

  if (!data) {
    if (error) {
      return (
        <div className="space-y-4">
          <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
          <Link
            to="/app"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
          >
            <ArrowLeft size={16} /> Back to dashboard
          </Link>
        </div>
      );
    }
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const { meeting, transcript, summary } = data;
  const speakers = summary?.speakers || [];
  const segments = transcript?.speakerSegments || [];
  // Older meetings have no saved length, so use the end of the last spoken part
  const durationMs =
    meeting.durationMs ||
    segments.reduce((max, segment) => Math.max(max, segment.end || 0), 0);
  const labels = [...new Set(segments.map((segment) => segment.speaker))].sort();

  // The translated version is used only when it lines up with the action items
  const originalItems = summary?.actionItems || [];
  const activeTranslation = viewLanguage ? translations[viewLanguage] : null;
  const showTranslation =
    Boolean(activeTranslation) && activeTranslation.actionItems.length === originalItems.length;
  const shownSummaryText = showTranslation ? activeTranslation.summaryText : summary?.summaryText;
  const shownItems = originalItems.map((item, index) =>
    showTranslation
      ? {
          ...item,
          task: activeTranslation.actionItems[index].task,
          deadline: activeTranslation.actionItems[index].deadline,
        }
      : item
  );
  const sentences = splitSentences(shownSummaryText);
  const doneCount = (summary?.actionItems || []).filter(
    (item) => item.completed
  ).length;
  const working = !isFinished(meeting.status);
  const stuck =
    working && Date.now() - new Date(meeting.updatedAt).getTime() > STUCK_AFTER_MS;
  const visibleSegments = showAll ? segments : segments.slice(0, PREVIEW_COUNT);
  const isShared = Boolean(meeting.shareToken);
  // The language that was spoken: found by AssemblyAI, or the one chosen on the upload page
  const spokenLanguage =
    meeting.detectedLanguage || (meeting.language && meeting.language !== "auto" ? meeting.language : "");

  // The share window tells us the new link (or null when sharing was stopped)
  const handleShareChange = (token) => {
    setData((current) => ({
      ...current,
      meeting: { ...current.meeting, shareToken: token || undefined },
    }));
  };

  const handleExportPdf = () => {
    try {
      exportMeetingPdf({
        meeting,
        summary: showTranslation
          ? { ...summary, summaryText: shownSummaryText, actionItems: shownItems }
          : summary,
        translatedTo: showTranslation ? activeTranslation.languageName : "",
        segments,
        fullText: transcript?.fullText,
        speakers,
        durationMs,
      });
      toast.info('In the print window, choose "Save as PDF".');
    } catch {
      toast.error("Could not make the PDF. Please try again.");
    }
  };

  return (
    <div className="space-y-6">
      <Link
        to="/app"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
      >
        <ArrowLeft size={16} /> Back to dashboard
      </Link>

      {/* Title and actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-3xl">{meeting.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock size={15} /> {formatDate(meeting.createdAt)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              {meeting.source === "recording" ? <Mic size={15} /> : <FileAudio size={15} />}{" "}
              {meeting.originalFileName}
            </span>
            {spokenLanguage && (
              <span className="inline-flex items-center gap-1.5">
                <Globe size={15} /> {languageName(spokenLanguage)}
              </span>
            )}
            {durationMs > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <Clock size={15} /> {formatDuration(durationMs)}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={meeting.status} />
          {meeting.status === "failed" && (
            <Button onClick={handleRetry} disabled={busy}>
              <RotateCcw size={15} /> Retry
            </Button>
          )}
          {meeting.status === "done" && (
            <>
              <Button variant="secondary" onClick={handleExportPdf}>
                <FileDown size={15} /> Export PDF
              </Button>
              <Button
                variant={isShared ? "primary" : "secondary"}
                style={isShared ? { backgroundColor: "#0d9488" } : undefined}
                onClick={() => setShareOpen(true)}
              >
                <Share2 size={15} /> {isShared ? "Shared" : "Share"}
              </Button>
            </>
          )}
          <Button
            variant="danger"
            onClick={() => setConfirmDelete(true)}
            disabled={busy}
          >
            <Trash2 size={15} /> Delete
          </Button>
        </div>
      </div>

      {/* Problems */}
      {meeting.status === "failed" && (
        <div className="flex gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
          <Info size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Something went wrong</p>
            <p className="mt-0.5">
              {meeting.errorMessage || "This meeting could not be processed."}
            </p>
          </div>
        </div>
      )}

      {stuck && (
        <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <Info size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">This is taking longer than expected</p>
            <p className="mt-0.5">
              The server may have restarted while working on it. You can delete this
              meeting and upload the recording again.
            </p>
          </div>
        </div>
      )}

      {/* Progress */}
      {working && (
        <section className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <h2 className="mb-5 text-lg">Processing your recording</h2>
          <PipelineStepper status={meeting.status} />
          <p className="mt-5 text-sm text-muted">
            This page updates by itself. It usually takes a minute or two.
          </p>
        </section>
      )}

      {/* Summary */}
      {summary && (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
          <div className="h-1 bg-[linear-gradient(90deg,#1d4ed8,#22d3ee)]" />
          <div className="p-6">
            <SectionHeader
              icon={Sparkles}
              title="Summary"
              subtitle="What was discussed"
              tone="blue"
            />
            {meeting.status === "done" && (
              <TranslateBar
                meetingId={meeting._id}
                translations={translations}
                active={showTranslation ? viewLanguage : ""}
                onSelect={setViewLanguage}
                onAdd={(item) => setTranslations((current) => ({ ...current, [item.language]: item }))}
              />
            )}
            <ul className="space-y-3" lang={showTranslation ? viewLanguage : undefined}>
              {sentences.map((sentence, index) => (
                <motion.li
                  key={index}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: index * 0.08 }}
                  className="flex gap-3"
                >
                  <span className="mt-2.5 h-2 w-2 shrink-0 rounded-full bg-wave" />
                  <p
                    dir="auto"
                    className={
                      index === 0
                        ? "text-lg font-semibold leading-snug"
                        : "leading-relaxed text-ink/90"
                    }
                  >
                    {sentence}
                  </p>
                </motion.li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Action items */}
      {summary && (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
          <div className="h-1 bg-[linear-gradient(90deg,#0d9488,#22d3ee)]" />
          <div className="p-6">
            <SectionHeader
              icon={ListChecks}
              title="Action items"
              subtitle="What needs to be done"
              tone="teal"
              count={summary.actionItems.length}
            />
            {summary.actionItems.length === 0 ? (
              <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-sm text-muted">
                No action items were found in this meeting.
              </p>
            ) : (
              <>
                <ProgressBar done={doneCount} total={summary.actionItems.length} />
                <ul className="space-y-3">
                  {shownItems.map((item, index) => (
                    <ActionItemCard
                      key={item._id || index}
                      item={item}
                      index={index}
                      onToggle={() => toggleAction(item)}
                    />
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>
      )}

      {/* Talk time */}
      {segments.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
          <div className="h-1 bg-[linear-gradient(90deg,#2563eb,#22d3ee)]" />
          <div className="p-6">
            <SectionHeader
              icon={Users}
              title="Talk time"
              subtitle="Who spoke how much"
              tone="blue"
            />
            <TalkTime segments={segments} speakers={speakers} />
          </div>
        </section>
      )}

      {/* Transcript */}
      {transcript && (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
          <div className="h-1 bg-[linear-gradient(90deg,#7c3aed,#22d3ee)]" />
          <div className="p-6">
            <SectionHeader
              icon={MessageSquare}
              title="Transcript"
              subtitle="Who said what"
              tone="violet"
              count={segments.length || undefined}
            />

            {labels.length > 0 && (
              <div className="mb-6">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
                  Speakers
                </p>
                <SpeakerChips
                  labels={labels}
                  speakers={speakers}
                  canEdit={Boolean(summary)}
                  onSave={saveSpeakerName}
                />
                {summary && (
                  <p className="mt-2 text-xs text-muted">
                    Click the pencil to give a speaker their real name.
                  </p>
                )}
              </div>
            )}

            {segments.length > 0 ? (
              <div className="space-y-4">
                {visibleSegments.map((segment, index) => {
                  const color = speakerColor(segment.speaker);
                  const known = speakers.find(
                    (speaker) => speaker.label === segment.speaker
                  )?.name;

                  return (
                    <motion.div
                      key={segment._id || index}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: Math.min(index, 8) * 0.04 }}
                      className="flex gap-3"
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${color.dot}`}
                      >
                        {known ? initialsOf(known) : segment.speaker}
                      </div>
                      <div
                        className={`min-w-0 flex-1 rounded-2xl rounded-tl-sm px-4 py-3 ${color.bubble}`}
                      >
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-bold">
                            {speakerDisplayName(segment.speaker, speakers)}
                          </span>
                          <span className="text-muted">{formatTime(segment.start)}</span>
                        </div>
                        <p dir="auto" className="mt-1 text-sm leading-relaxed">
                          {segment.text}
                        </p>
                      </div>
                    </motion.div>
                  );
                })}

                {segments.length > PREVIEW_COUNT && (
                  <div className="pt-2 text-center">
                    <Button variant="secondary" onClick={() => setShowAll((open) => !open)}>
                      {showAll
                        ? "Show less"
                        : `Show the full transcript (${segments.length - PREVIEW_COUNT} more)`}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-sm text-muted">
                <span dir="auto">{transcript.fullText || "No speech was detected."}</span>
              </p>
            )}
          </div>
        </section>
      )}

      {/* Ask AI: a floating button that opens a side panel */}
      {summary && meeting.status === "done" && transcript?.fullText?.trim() && (
        <MeetingChat key={meeting._id} meetingId={meeting._id} title={meeting.title} />
      )}

      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        meetingId={meeting._id}
        token={meeting.shareToken || null}
        onTokenChange={handleShareChange}
      />

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this meeting?"
        message="The transcript, summary and action items will be removed. This cannot be undone."
        confirmLabel="Delete"
        danger
        busy={busy}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}

export default MeetingDetail;
