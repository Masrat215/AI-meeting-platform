import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  CalendarClock,
  Check,
  Copy,
  ListChecks,
  RotateCw,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import api from "../api";

const MAX_LENGTH = 500;

const SUGGESTIONS = [
  { icon: Sparkles, text: "What were the key decisions?" },
  { icon: Users, text: "Who is responsible for what?" },
  { icon: CalendarClock, text: "What are the next steps and deadlines?" },
  { icon: ListChecks, text: "Summarize this meeting in 3 bullet points" },
];

// This assistant keeps its own colours in light and dark mode,
// so it never looks like the other sections of the page.
const HEADER_GRADIENT = "linear-gradient(135deg, #312e81 0%, #6d28d9 55%, #0891b2 100%)";
const BUBBLE_GRADIENT = "linear-gradient(135deg, #4f46e5, #7c3aed)";
const AVATAR_GRADIENT = "linear-gradient(135deg, #7c3aed, #06b6d4)";

let nextId = 1;

function Avatar({ size = 32 }) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full text-white shadow-sm"
      style={{ width: size, height: size, background: AVATAR_GRADIENT }}
    >
      <Sparkles size={Math.round(size / 2)} />
    </div>
  );
}

// Three bouncing dots while the AI is thinking
function TypingDots() {
  return (
    <div className="flex items-center gap-1" aria-hidden="true">
      {[0, 1, 2].map((dot) => (
        <motion.span
          key={dot}
          className="h-2 w-2 rounded-full bg-violet-500"
          animate={{ y: [0, -5, 0], opacity: [0.4, 1, 0.4] }}
          transition={{ duration: 0.9, repeat: Infinity, delay: dot * 0.15 }}
        />
      ))}
    </div>
  );
}

function MeetingChat({ meetingId, title }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const bodyRef = useRef(null);
  const panelRef = useRef(null);
  const inputRef = useRef(null);
  const launcherRef = useRef(null);

  const closePanel = () => {
    setOpen(false);
    // Give the focus back to the button that opened the panel
    setTimeout(() => launcherRef.current?.focus(), 0);
  };

  // While the panel is open: Escape closes it, Tab stays inside it,
  // and the page behind it does not scroll.
  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 50);

    const handleKey = (event) => {
      if (event.key === "Escape") {
        closePanel();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const items = panelRef.current.querySelectorAll(
        "button:not([disabled]), textarea:not([disabled])"
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKey);
    return () => {
      clearTimeout(focusTimer);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  // Keep the newest message in view
  useEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTo({ top: body.scrollHeight, behavior: "smooth" });
  }, [messages, loading, open]);

  // After a few seconds, tell the person that long meetings take longer
  useEffect(() => {
    if (!loading) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [loading]);

  const resetHeight = () => {
    if (inputRef.current) inputRef.current.style.height = "auto";
  };

  // "base" is the conversation so far (a retry starts from before the failed question)
  const ask = async (raw, base = messages) => {
    const question = raw.trim();
    if (!question || loading) return;

    // The AI sees the last few messages, so follow-up questions make sense
    const history = base
      .filter((message) => !message.error)
      .slice(-6)
      .map((message) => ({ role: message.role, text: message.text }));

    setMessages([...base, { id: nextId++, role: "user", text: question }]);
    setInput("");
    resetHeight();
    setLoading(true);

    try {
      const response = await api.post(
        `/api/meetings/${meetingId}/chat`,
        { question, history },
        { timeout: 130000 }
      );
      setMessages((current) => [
        ...current,
        { id: nextId++, role: "ai", text: response.data.answer },
      ]);
    } catch (err) {
      const timedOut = err.code === "ECONNABORTED";
      setMessages((current) => [
        ...current,
        {
          id: nextId++,
          role: "ai",
          error: true,
          retryQuestion: question,
          text: timedOut
            ? "This is taking too long. Please try again."
            : err.response?.data?.error || "Could not get an answer. Please try again.",
        },
      ]);
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  };

  // Ask the same question again, without keeping the failed attempt
  const retry = (message) => {
    const index = messages.findIndex((item) => item.id === message.id);
    if (index < 1 || loading) return;
    ask(message.retryQuestion, messages.slice(0, index - 1));
  };

  const copyAnswer = async (message) => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopiedId(message.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // copying is not possible in this browser, so do nothing
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    ask(input);
  };

  // Enter sends, Shift + Enter adds a new line
  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      ask(input);
    }
  };

  const handleChange = (event) => {
    setInput(event.target.value);
    event.target.style.height = "auto";
    event.target.style.height = `${Math.min(event.target.scrollHeight, 128)}px`;
  };

  const hasMessages = messages.length > 0;

  // The button and the panel are placed straight on the page (not inside the
  // meeting layout), so they float above everything else.
  return createPortal(
    <>
      {!open && (
        <motion.button
          ref={launcherRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Ask AI about this meeting"
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.96 }}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full px-5 py-3.5 text-sm font-bold text-white"
          style={{
            background: HEADER_GRADIENT,
            boxShadow: "0 14px 32px -10px rgba(109, 40, 217, 0.7)",
          }}
        >
          <Sparkles size={18} />
          Ask AI
          {hasMessages && (
            <span className="rounded-full bg-white/25 px-2 py-0.5 text-xs">
              {messages.length}
            </span>
          )}
        </motion.button>
      )}

      <AnimatePresence>
        {open && (
          <>
            <motion.div
              key="backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closePanel}
              className="fixed inset-0 z-50 bg-slate-950/50"
              aria-hidden="true"
            />

            <motion.aside
              key="panel"
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="Ask this meeting"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "tween", duration: 0.25 }}
              className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-surface shadow-2xl sm:w-[27rem]"
            >
              {/* Header */}
              <div
                className="relative shrink-0 overflow-hidden px-5 py-4 text-white"
                style={{ background: HEADER_GRADIENT }}
              >
                <div className="pointer-events-none absolute -right-8 -top-12 h-36 w-36 rounded-full bg-white/10" />
                <div className="pointer-events-none absolute -bottom-12 left-1/3 h-28 w-28 rounded-full bg-cyan-300/20 blur-2xl" />

                <div className="relative flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/30">
                    <Sparkles size={22} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2
                      className="text-lg font-bold leading-tight"
                      style={{ color: "#fff", margin: 0 }}
                    >
                      Ask this meeting
                    </h2>
                    <p
                      className="truncate text-xs"
                      style={{ color: "rgba(255,255,255,0.85)" }}
                    >
                      {title || "Answers come only from the transcript"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closePanel}
                    aria-label="Close"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white transition hover:bg-white/25"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Conversation */}
              <div
                ref={bodyRef}
                role="log"
                aria-live="polite"
                aria-label="Conversation about this meeting"
                className="flex-1 space-y-4 overflow-y-auto bg-surface-2/60 p-5"
              >
                {!hasMessages && !loading && (
                  <div>
                    <p className="text-sm text-muted">
                      I have read the whole transcript. Ask me anything about this
                      meeting.
                    </p>
                    <p className="mb-3 mt-5 text-sm font-semibold text-ink">Try asking</p>
                    <div className="space-y-3">
                      {SUGGESTIONS.map(({ icon: Icon, text }) => (
                        <button
                          key={text}
                          type="button"
                          onClick={() => ask(text)}
                          className="flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-violet-400 hover:shadow-md"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300">
                            <Icon size={18} />
                          </span>
                          <span className="text-sm font-medium text-ink">{text}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <AnimatePresence initial={false}>
                  {messages.map((message) => (
                    <motion.div
                      key={message.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={`flex items-start gap-2.5 ${
                        message.role === "user" ? "justify-end" : ""
                      }`}
                    >
                      {message.role === "ai" && <Avatar />}

                      {message.role === "user" ? (
                        <div
                          className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm"
                          style={{ background: BUBBLE_GRADIENT }}
                        >
                          {message.text}
                        </div>
                      ) : (
                        <div className="min-w-0 max-w-[85%]">
                          <div
                            className={`whitespace-pre-wrap break-words rounded-2xl rounded-tl-sm border px-4 py-3 text-sm leading-relaxed shadow-sm ${
                              message.error
                                ? "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300"
                                : "border-line bg-surface text-ink"
                            }`}
                          >
                            {message.text}
                          </div>
                          {message.error && message.retryQuestion && (
                            <button
                              type="button"
                              onClick={() => retry(message)}
                              disabled={loading}
                              className="mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-violet-600 hover:underline disabled:opacity-50 dark:text-violet-300"
                            >
                              <RotateCw size={12} /> Try again
                            </button>
                          )}
                          {!message.error && (
                            <button
                              type="button"
                              onClick={() => copyAnswer(message)}
                              className="mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted hover:text-ink"
                            >
                              {copiedId === message.id ? (
                                <>
                                  <Check size={12} /> Copied
                                </>
                              ) : (
                                <>
                                  <Copy size={12} /> Copy
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </motion.div>
                  ))}
                </AnimatePresence>

                {loading && (
                  <div className="flex items-start gap-2.5">
                    <Avatar />
                    <div className="rounded-2xl rounded-tl-sm border border-line bg-surface px-4 py-3 shadow-sm">
                      <div className="flex items-center gap-3">
                        <TypingDots />
                        <span className="text-sm text-muted">
                          {slow
                            ? "Still working. This can take a little longer..."
                            : "Reading the transcript..."}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Question box */}
              <div className="shrink-0 border-t border-line bg-surface p-4">
                <form
                  onSubmit={handleSubmit}
                  className="flex items-end gap-2 rounded-2xl border border-line bg-surface-2 p-2 transition focus-within:border-violet-400 focus-within:ring-2 focus-within:ring-violet-500/20"
                >
                  <textarea
                    ref={inputRef}
                    value={input}
                    onChange={handleChange}
                    onKeyDown={handleKeyDown}
                    rows={1}
                    maxLength={MAX_LENGTH}
                    disabled={loading}
                    aria-label="Your question"
                    placeholder="Ask a question..."
                    className="max-h-32 min-h-[40px] flex-1 resize-none bg-transparent px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={loading || !input.trim()}
                    aria-label="Send question"
                    style={{ background: BUBBLE_GRADIENT }}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Send size={16} />
                  </button>
                </form>

                <div className="mt-2 flex items-center justify-between gap-3 text-xs text-muted">
                  <span>AI can make mistakes. Check important details.</span>
                  {hasMessages && (
                    <button
                      type="button"
                      onClick={() => setMessages([])}
                      disabled={loading}
                      className="inline-flex shrink-0 items-center gap-1 font-medium hover:text-ink disabled:opacity-50"
                    >
                      <Trash2 size={12} /> Clear
                    </button>
                  )}
                </div>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>,
    document.body
  );
}

export default MeetingChat;
