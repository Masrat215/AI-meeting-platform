// Splits a paragraph into sentences. It knows the full stops of many scripts:
//   .  !  ?        English, Kannada, Tamil and others
//   ।  ॥           Hindi, Marathi, Nepali, Bengali
//   ۔  ؟           Urdu, Arabic, Persian
//   。 ！ ？        Chinese and Japanese
// A dot between digits (like 5.5 lakh) or inside a word (like e.g.) does not end a sentence.
export const splitSentences = (text) => {
  const value = String(text || "");
  const parts = value.match(/[^]*?(?:[।॥۔؟。！？]+[”’"')\]]*|[.!?]+[”’"')\]]*(?=\s|$))|[^]+$/gu) || [];
  return parts.map((part) => part.trim()).filter(Boolean);
};
