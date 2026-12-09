import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { motion } from "motion/react";
import {
  ArrowRight,
  CalendarClock,
  Check,
  Clock,
  Info,
  ListChecks,
  Sparkles,
  User,
} from "lucide-react";
import api from "../api";
import Logo from "../components/Logo";
import ProgressBar from "../components/ProgressBar";
import SectionHeader from "../components/SectionHeader";
import Skeleton from "../components/ui/Skeleton";
import { formatDate, formatDuration } from "../utils";
import { splitSentences } from "../sentences";

// The page that anyone with a share link can open. No login, read only.
function SharedMeeting() {
  const { token } = useParams();
  const [meeting, setMeeting] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .get(`/api/shared/${token}`)
      .then((response) => {
        if (!cancelled) setMeeting(response.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err.response?.data?.error ||
              "This page could not be loaded. Please check the link and try again."
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Tab title, and ask search engines not to list this private page
  useEffect(() => {
    if (meeting) document.title = `${meeting.title} · ScribWave`;
  }, [meeting]);

  useEffect(() => {
    const tag = document.createElement("meta");
    tag.name = "robots";
    tag.content = "noindex, nofollow";
    document.head.appendChild(tag);
    return () => tag.remove();
  }, []);

  const sentences = splitSentences(meeting?.summaryText);
  const items = meeting?.actionItems || [];
  const doneCount = items.filter((item) => item.completed).length;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/" aria-label="ScribWave home">
            <Logo size={32} />
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-500/15 px-3 py-1 text-xs font-semibold text-teal-700 dark:text-teal-300">
            <span className="h-2 w-2 rounded-full bg-teal-500" /> Shared · read only
          </span>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        {error && (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
              <Info size={24} />
            </div>
            <h1 className="text-2xl">This link is not available</h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted">{error}</p>
            <Link
              to="/"
              className="mt-6 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
              style={{ backgroundColor: "var(--color-brand, #1e3a8a)" }}
            >
              Go to ScribWave <ArrowRight size={16} />
            </Link>
          </div>
        )}

        {!error && !meeting && (
          <div className="space-y-4">
            <Skeleton className="h-9 w-2/3" />
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-48 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        )}

        {meeting && (
          <>
            <div>
              <h1 className="break-words text-3xl">{meeting.title}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <CalendarClock size={15} /> {formatDate(meeting.createdAt)}
                </span>
                {meeting.durationMs > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={15} /> {formatDuration(meeting.durationMs)}
                  </span>
                )}
              </div>
            </div>

            <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
              <div className="h-1 bg-[linear-gradient(90deg,#1d4ed8,#22d3ee)]" />
              <div className="p-6">
                <SectionHeader
                  icon={Sparkles}
                  title="Summary"
                  subtitle="What was discussed"
                  tone="blue"
                />
                {sentences.length === 0 ? (
                  <p className="text-sm text-muted">No summary is available.</p>
                ) : (
                  <ul className="space-y-3">
                    {sentences.map((sentence, index) => (
                      <motion.li
                        key={index}
                        initial={{ opacity: 0, x: -12 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: index * 0.07 }}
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
                )}
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
              <div className="h-1 bg-[linear-gradient(90deg,#0d9488,#22d3ee)]" />
              <div className="p-6">
                <SectionHeader
                  icon={ListChecks}
                  title="Action items"
                  subtitle="What needs to be done"
                  tone="teal"
                  count={items.length}
                />
                {items.length === 0 ? (
                  <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-sm text-muted">
                    No action items were found in this meeting.
                  </p>
                ) : (
                  <>
                    <ProgressBar done={doneCount} total={items.length} />
                    <ul className="space-y-3">
                      {items.map((item, index) => (
                        <li
                          key={index}
                          className="flex items-start gap-3 rounded-xl border border-line bg-surface-2 p-4"
                        >
                          <span
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                              item.completed
                                ? "border-teal-500 bg-teal-500 text-white"
                                : "border-line bg-surface"
                            }`}
                            aria-label={item.completed ? "Done" : "Not done yet"}
                          >
                            {item.completed && <Check size={14} />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p
                              dir="auto"
                              className={`font-medium ${
                                item.completed ? "text-muted line-through" : ""
                              }`}
                            >
                              {item.task}
                            </p>
                            <div className="mt-2 flex flex-wrap gap-2 text-xs">
                              {item.assignee && item.assignee !== "Unassigned" && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2.5 py-1 font-medium text-blue-700 dark:text-blue-300">
                                  <User size={12} /> {item.assignee}
                                </span>
                              )}
                              {item.deadline && item.deadline !== "Not specified" && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-700 dark:text-amber-300">
                                  <CalendarClock size={12} /> {item.deadline}
                                </span>
                              )}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </section>

            <div
              className="relative overflow-hidden rounded-2xl p-6 text-white"
              style={{ background: "linear-gradient(135deg, #1e3a8a 0%, #0d9488 100%)" }}
            >
              <div className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-white/10" />
              <div className="relative flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-lg font-bold" style={{ color: "#fff" }}>
                    Turn your own meetings into notes like this
                  </p>
                  <p className="mt-0.5 text-sm" style={{ color: "rgba(255,255,255,0.85)" }}>
                    ScribWave writes the summary and finds the action items for you.
                  </p>
                </div>
                <Link
                  to="/"
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 transition hover:bg-slate-100"
                >
                  Try ScribWave <ArrowRight size={16} />
                </Link>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

export default SharedMeeting;
