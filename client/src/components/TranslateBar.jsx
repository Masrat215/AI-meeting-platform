import { useState } from "react";
import { toast } from "sonner";
import { Languages } from "lucide-react";
import api from "../api";
import Button from "./ui/Button";
import LanguagePicker from "./LanguagePicker";

// The row above the summary: switch between the original and translated versions,
// or translate into a new language.
//   translations: { kn: { languageName, summaryText, actionItems }, ... }
//   active:       the language shown now ("" means the original)
function TranslateBar({ meetingId, translations, active, onSelect, onAdd }) {
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const translated = Object.keys(translations);

  const translate = async () => {
    if (!choice || busy) return;

    // Already translated: just show it
    if (translations[choice]) {
      onSelect(choice);
      setChoice("");
      return;
    }

    setBusy(true);
    try {
      const response = await api.post(`/api/meetings/${meetingId}/translate`, { language: choice });
      onAdd(response.data);
      onSelect(response.data.language);
      setChoice("");
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not translate right now. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const tab = (selected) =>
    `rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
      selected ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"
    }`;

  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-2 p-1" role="group" aria-label="Language of the summary">
          <button type="button" aria-pressed={active === ""} onClick={() => onSelect("")} className={tab(active === "")}>
            Original
          </button>
          {translated.map((code) => (
            <button
              key={code}
              type="button"
              aria-pressed={active === code}
              onClick={() => onSelect(code)}
              className={tab(active === code)}
            >
              {translations[code].languageName}
            </button>
          ))}
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
          <div className="min-w-0 flex-1 sm:w-52 sm:flex-none">
            <LanguagePicker
              kind="translate"
              label="Translate the summary into"
              value={choice}
              onChange={setChoice}
              disabled={busy}
              compact
            />
          </div>
          <Button type="button" variant="secondary" onClick={translate} disabled={!choice || busy} className="shrink-0">
            <Languages size={15} /> {busy ? "Translating..." : "Translate"}
          </Button>
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {busy ? "Translating, please wait." : ""}
      </p>
      {busy && (
        <p className="mt-2 text-xs text-muted">Translating the summary and action items. This takes a few seconds.</p>
      )}
      {active && !busy && (
        <p className="mt-2 text-xs text-muted">
          Translated by AI. Check anything important against the original.
        </p>
      )}
    </div>
  );
}

export default TranslateBar;
