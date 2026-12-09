import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Check, Copy, ExternalLink, Eye, EyeOff, Link2, Share2, X } from "lucide-react";
import api from "../api";
import Button from "./ui/Button";

// A small window to create, copy and switch off the public link of a meeting
function ShareDialog({ open, onClose, meetingId, token, onTokenChange }) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const panelRef = useRef(null);
  const linkRef = useRef(null);

  const link = token ? `${window.location.origin}/shared/${token}` : "";

  // Escape closes the window, Tab stays inside it, the page behind does not scroll
  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = setTimeout(() => {
      const first = panelRef.current?.querySelector("button[data-primary], input");
      first?.focus();
    }, 60);

    const handleKey = (event) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const items = panelRef.current.querySelectorAll(
        "button:not([disabled]), input, a[href]"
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
  }, [open, onClose]);

  const createLink = async () => {
    setBusy(true);
    try {
      const response = await api.post(`/api/meetings/${meetingId}/share`);
      onTokenChange(response.data.token);
      toast.success("Share link created");
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not create the share link.");
    } finally {
      setBusy(false);
    }
  };

  const stopSharing = async () => {
    setBusy(true);
    try {
      await api.delete(`/api/meetings/${meetingId}/share`);
      onTokenChange(null);
      toast.success("Sharing stopped. The old link no longer works.");
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not stop sharing.");
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Some browsers do not allow copying here, so select the text instead
      linkRef.current?.select();
      toast.info("Press Ctrl + C to copy the link");
    }
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-950/55"
            aria-hidden="true"
          />

          <motion.div
            key="panel"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Share this meeting"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ duration: 0.18 }}
            className="relative w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
          >
            <div className="h-1 bg-[linear-gradient(90deg,#0d9488,#22d3ee)]" />
            <div className="p-6">
              <div className="mb-5 flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-300">
                  <Share2 size={22} />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="m-0 text-xl leading-tight">Share this meeting</h2>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                    {token ? "Link is on" : "Link is off"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-surface-2 hover:text-ink"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-2 rounded-xl bg-surface-2 p-4 text-sm">
                <p className="flex items-start gap-2">
                  <Eye size={16} className="mt-0.5 shrink-0 text-teal-600 dark:text-teal-300" />
                  <span>
                    People with the link see the <strong>summary</strong> and the{" "}
                    <strong>action items</strong>.
                  </span>
                </p>
                <p className="flex items-start gap-2">
                  <EyeOff size={16} className="mt-0.5 shrink-0 text-muted" />
                  <span className="text-muted">
                    They cannot see the transcript, the recording or your account, and
                    they cannot change anything.
                  </span>
                </p>
              </div>

              {!token ? (
                <Button data-primary className="mt-5 w-full" onClick={createLink} disabled={busy}>
                  <Link2 size={16} /> {busy ? "Creating..." : "Create share link"}
                </Button>
              ) : (
                <div className="mt-5 space-y-4">
                  <div>
                    <label htmlFor="share-link" className="mb-1.5 block text-sm font-semibold">
                      Anyone with this link can view
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="share-link"
                        ref={linkRef}
                        readOnly
                        value={link}
                        onFocus={(event) => event.target.select()}
                        className="min-w-0 flex-1 rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-sm text-ink focus:border-wave focus:outline-none focus:ring-2 focus:ring-wave/30"
                      />
                      <Button data-primary onClick={copyLink} className="shrink-0">
                        {copied ? (
                          <>
                            <Check size={16} /> Copied
                          </>
                        ) : (
                          <>
                            <Copy size={16} /> Copy
                          </>
                        )}
                      </Button>
                    </div>
                  </div>

                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 hover:underline dark:text-teal-300"
                  >
                    <ExternalLink size={15} /> Open the page to see what others see
                  </a>

                  <div className="border-t border-line pt-4">
                    <Button variant="danger" onClick={stopSharing} disabled={busy} className="w-full">
                      {busy ? "Please wait..." : "Stop sharing"}
                    </Button>
                    <p className="mt-2 text-center text-xs text-muted">
                      The link stops working at once. You can create a new one later.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export default ShareDialog;
