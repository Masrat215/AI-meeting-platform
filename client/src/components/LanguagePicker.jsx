import { useId } from "react";
import { Globe } from "lucide-react";
import { LANGUAGES, getLanguage } from "../languages";

// A labelled list of languages:
//   kind="spoken"    -> the language spoken in the recording (first choice: Auto-detect)
//   kind="summary"   -> the language of the written summary (first choice: Same as the meeting)
//   kind="translate" -> the language to translate a summary into (first choice: Choose a language)
// "beta" only means that the speech-to-text is less accurate, so it is shown for "spoken" only.
const FIRST_CHOICE = {
  spoken: { value: "auto", label: "Auto-detect (recommended)" },
  summary: { value: "same", label: "Same language as the meeting" },
  translate: { value: "", label: "Translate to..." },
};

const optionText = (language, showBeta) =>
  `${language.name}${language.native && language.native !== language.name ? ` · ${language.native}` : ""}${
    showBeta && language.accuracy === "low" ? " (beta)" : ""
  }`;

const indian = LANGUAGES.filter((language) => language.group === "in");
const world = LANGUAGES.filter((language) => language.group === "w");

function LanguagePicker({ kind = "spoken", label, value, onChange, disabled = false, help, compact = false }) {
  const id = useId();
  const first = FIRST_CHOICE[kind];
  const chosen = getLanguage(value);

  // A short note for languages where the result may be less accurate
  const note =
    kind === "spoken" && chosen && (chosen.accuracy === "low" || chosen.accuracy === "moderate")
      ? chosen.accuracy === "low"
        ? `${chosen.name} is in beta: the transcript may have mistakes. Speak clearly and keep background noise low.`
        : `${chosen.name} works, but accuracy can vary. Clear audio helps a lot.`
      : "";

  return (
    <div>
      <label
        htmlFor={id}
        className={compact ? "sr-only" : "mb-1.5 flex items-center gap-1.5 text-sm font-semibold"}
      >
        <Globe size={15} className="text-muted" aria-hidden="true" /> {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={`w-full rounded-xl border border-line bg-surface text-sm ${compact ? "px-3 py-2" : "px-3 py-2.5"} text-ink transition focus:border-brand-text focus:outline-none focus:ring-2 focus:ring-brand-text/20 disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <option value={first.value}>{first.label}</option>
        <optgroup label="Indian languages">
          {indian.map((language) => (
            <option key={language.code} value={language.code}>
              {optionText(language, kind === "spoken")}
            </option>
          ))}
        </optgroup>
        <optgroup label="English and world languages">
          {world.map((language) => (
            <option key={language.code} value={language.code}>
              {optionText(language, kind === "spoken")}
            </option>
          ))}
        </optgroup>
      </select>
      {note ? (
        <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">{note}</p>
      ) : help ? (
        <p className="mt-1.5 text-xs text-muted">{help}</p>
      ) : null}
    </div>
  );
}

export default LanguagePicker;
