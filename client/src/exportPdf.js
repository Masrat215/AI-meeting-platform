import { formatDate, formatDuration, formatTime } from "./utils";
import { splitSentences } from "./sentences";
import { speakerDisplayName } from "./speakers";
import { languageName } from "./languages";

// Makes text safe to put inside HTML
const escapeHtml = (text) =>
  String(text ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]
  );

const STYLES = `
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    margin: 0;
    color: #0f172a;
    font: 11pt/1.55 "Segoe UI", "Noto Sans", "Noto Sans Kannada", "Noto Sans Devanagari", Arial, sans-serif;
  }
  .top { display: flex; justify-content: space-between; align-items: center;
    border-bottom: 2px solid #0d9488; padding-bottom: 8px; margin-bottom: 18px; }
  .brand { font-weight: 800; font-size: 13pt; color: #0d9488; letter-spacing: .02em; }
  .kind { font-size: 9pt; text-transform: uppercase; letter-spacing: .12em; color: #64748b; font-weight: 600; }
  h1 { font-size: 21pt; line-height: 1.2; margin: 0 0 6px; overflow-wrap: anywhere; }
  .meta { color: #475569; font-size: 10pt; margin-bottom: 4px; }
  .meta span + span::before { content: "\\00B7"; margin: 0 8px; color: #94a3b8; }
  h2 { font-size: 12.5pt; margin: 22px 0 8px; padding-left: 9px; border-left: 4px solid #1d4ed8; break-after: avoid; }
  h2.teal { border-color: #0d9488; }
  h2.violet { border-color: #7c3aed; }
  ul.summary { margin: 0; padding-left: 20px; }
  ul.summary li { margin-bottom: 5px; }
  ul.summary li:first-child { font-weight: 600; font-size: 12pt; }
  .progress { color: #475569; font-size: 10pt; margin: 0 0 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 10.5pt; }
  th { text-align: left; background: #f1f5f9; color: #334155; font-size: 9pt; text-transform: uppercase; letter-spacing: .06em; }
  th, td { border: 1px solid #e2e8f0; padding: 6px 9px; vertical-align: top; }
  tr { break-inside: avoid; }
  .pill { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 9pt; font-weight: 600; white-space: nowrap; }
  .pill.done { background: #ccfbf1; color: #0f766e; }
  .pill.open { background: #fef3c7; color: #92400e; }
  .empty { color: #64748b; font-style: italic; }
  .line { break-inside: avoid; margin: 0 0 9px; }
  .who { font-weight: 700; font-size: 10pt; }
  .time { color: #64748b; font-size: 9pt; margin-left: 8px; }
  .line p { margin: 1px 0 0; }
  .plain { white-space: pre-wrap; line-height: 1.5; margin: 0; }
  .foot { margin-top: 26px; padding-top: 8px; border-top: 1px solid #e2e8f0; color: #64748b; font-size: 9pt; }
`;

// The whole printable page as one HTML text (also used by the tests)
export function buildPrintHtml({
  meeting,
  summary,
  translatedTo = "",
  segments = [],
  fullText = "",
  speakers = [],
  durationMs = 0,
  now = new Date(),
}) {
  const sentences = splitSentences(summary?.summaryText);
  const items = summary?.actionItems || [];
  const doneCount = items.filter((item) => item.completed).length;

  const summaryHtml = sentences.length
    ? `<ul class="summary">${sentences.map((s) => `<li dir="auto">${escapeHtml(s)}</li>`).join("")}</ul>`
    : `<p class="empty">No summary is available.</p>`;

  const actionsHtml = items.length
    ? `<p class="progress">${doneCount} of ${items.length} completed</p>
       <table>
         <thead><tr><th>Task</th><th>Owner</th><th>Due</th><th>Status</th></tr></thead>
         <tbody>${items
           .map(
             (item) => `<tr>
               <td dir="auto">${escapeHtml(item.task)}</td>
               <td>${escapeHtml(item.assignee)}</td>
               <td>${escapeHtml(item.deadline)}</td>
               <td><span class="pill ${item.completed ? "done" : "open"}">${item.completed ? "Done" : "Open"}</span></td>
             </tr>`
           )
           .join("")}</tbody>
       </table>`
    : `<p class="empty">No action items were found in this meeting.</p>`;

  const transcriptHtml = segments.length
    ? segments
        .map(
          (segment) => `<div class="line">
            <span class="who">${escapeHtml(speakerDisplayName(segment.speaker, speakers))}</span>
            <span class="time">${escapeHtml(formatTime(segment.start || 0))}</span>
            <p dir="auto">${escapeHtml(segment.text)}</p>
          </div>`
        )
        .join("")
    : fullText && fullText.trim()
    ? `<p class="plain" dir="auto">${escapeHtml(fullText)}</p>` // some languages have no speaker labels
    : `<p class="empty">No transcript is available.</p>`;

  const spoken =
    meeting.detectedLanguage || (meeting.language && meeting.language !== "auto" ? meeting.language : "");

  const meta = [
    `<span>${escapeHtml(formatDate(meeting.createdAt))}</span>`,
    durationMs > 0 ? `<span>${escapeHtml(formatDuration(durationMs))}</span>` : "",
    spoken ? `<span>${escapeHtml(languageName(spoken))}</span>` : "",
    translatedTo ? `<span>Summary translated to ${escapeHtml(translatedTo)}</span>` : "",
    segments.length
      ? `<span>${new Set(segments.map((segment) => segment.speaker)).size} speakers</span>`
      : "",
  ].join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(meeting.title)}</title>
  <style>${STYLES}</style>
</head>
<body>
  <div class="top"><span class="brand">ScribWave</span><span class="kind">Meeting report</span></div>
  <h1>${escapeHtml(meeting.title)}</h1>
  <div class="meta">${meta}</div>

  <h2>Summary</h2>
  ${summaryHtml}

  <h2 class="teal">Action items</h2>
  ${actionsHtml}

  <h2 class="violet">Transcript</h2>
  ${transcriptHtml}

  <div class="foot">Generated by ScribWave on ${escapeHtml(formatDate(now.toISOString()))}</div>
</body>
</html>`;
}

// Prints the page from a hidden frame. The person picks "Save as PDF" in the print window.
// Because it is the browser that prints, every language and font works.
export function exportMeetingPdf(data) {
  const html = buildPrintHtml(data);
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";

  // The browser suggests the page title as the name of the PDF file
  const previousTitle = document.title;
  let finished = false;
  const cleanup = () => {
    if (finished) return;
    finished = true;
    document.title = previousTitle;
    frame.remove();
  };

  frame.onload = () => {
    const printWindow = frame.contentWindow;
    if (!printWindow) {
      cleanup();
      return;
    }
    printWindow.onafterprint = cleanup;
    document.title = data.meeting.title;
    setTimeout(() => {
      try {
        printWindow.focus();
        printWindow.print();
      } catch {
        cleanup();
      }
    }, 300);
    setTimeout(cleanup, 5 * 60 * 1000); // safety: never leave the frame behind
  };

  frame.srcdoc = html;
  document.body.appendChild(frame);
}
