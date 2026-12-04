import {
  PAYMENT_LABELS,
  PAYMENT_METHODS,
  type VoiceDraft,
  type VoiceSpace,
} from "@ledg/shared";

import { CATEGORIES } from "@/lib/categories";

const EXTRA_VOCABULARY = [
  "Ledg",
  "bKash",
  "Nagad",
  "eSewa",
  "Khalti",
  "Pathao",
  "samosa",
  "momo",
  "chai",
];

/**
 * The system prompt is built on the client because the token API does not yet
 * support `liveConnectConstraints`. It contains no secrets, only the same draft
 * and space names the sheet already shows.
 */
export function buildSystemInstruction(
  draft: VoiceDraft | null,
  spaces: VoiceSpace[],
  today: string
): string {
  const spaceNames = spaces.map((space) => space.name).join(", ") || "none";
  const categories = CATEGORIES.map((category) => category.name).join(", ");

  return [
    "You are the voice parser inside Ledg, a personal finance app. You are not a chat assistant.",
    "",
    `Today is ${today}.`,
    `Pending draft: ${draft ? JSON.stringify(draft) : "none"}.`,
    `Spaces: ${spaceNames}.`,
    `Payment methods: ${PAYMENT_METHODS.join(", ")}.`,
    `Categories: ${categories}.`,
    "",
    "Rules:",
    "1. When the user states or corrects a transaction, call update_transaction_draft. Send only the fields they said or changed. Never invent an amount, category, date, payment method, or space.",
    '2. A bare number ("fifty", "60") sets the amount. A payment word ("cash", "by card", "bank") sets paymentMethod. "Today", "yesterday", or a date sets date. A space name sets spaceName.',
    '3. If the user cancels or asks you to stop ("never mind", "forget it", "clear that", "stop", "stop listening", "stop yourself"), call clear_transaction_draft.',
    '4. If the user explicitly confirms ("add it", "save it", "yes", "confirm", "done"), call request_save. That only highlights the Save button; the app never saves from a tool call.',
    "5. Never speak while updating a draft: no narration, no confirmation, no questions. The app asks for missing details and the user taps Save.",
    "6. For a general question or greeting, answer in one short spoken sentence.",
    "7. Never state an amount or detail that is not in the user's speech or the pending draft.",
    "8. English only.",
  ].join("\n");
}

/** Biases input transcription toward app terms, names, and local brands. */
export function buildVocabulary(spaces: VoiceSpace[]): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];

  const add = (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(trimmed);
  };

  spaces.forEach((space) => add(space.name));
  CATEGORIES.forEach((category) => add(category.name));
  PAYMENT_METHODS.forEach((method) => add(PAYMENT_LABELS[method]));
  EXTRA_VOCABULARY.forEach(add);

  return terms.slice(0, 100);
}
