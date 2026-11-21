import {
  PAYMENT_METHODS,
  missingVoiceSlots,
  voiceDraftSchema,
  type PaymentMethod,
  type VoiceDraft,
  type VoiceSpace,
} from "@ledg/shared";

import { formatCurrency } from "@/lib/format";

/**
 * The model's only powers are draft updates and a save request. There are no
 * write tools here on purpose: the user is the only actor that can create,
 * update, or delete data.
 */

const MAX_AMOUNT = 10_000_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const LIVE_TOOL_DECLARATIONS = [
  {
    functionDeclarations: [
      {
        name: "update_transaction_draft",
        // NON_BLOCKING lets the SILENT scheduling below actually apply: the
        // model records the result without generating a spoken turn.
        behavior: "NON_BLOCKING",
        description:
          "Record what the user said about the pending transaction. Call this whenever the user states or corrects a transaction. Send only the fields that changed.",
        parameters: {
          type: "object",
          properties: {
            type: {
              type: "string",
              enum: ["expense", "income"],
              description: "expense unless the user clearly received money",
            },
            amount: {
              type: "number",
              description: "Positive amount in the user's currency",
            },
            category: {
              type: "string",
              description: "One of the app's category names, e.g. Food, Groceries",
            },
            note: {
              type: "string",
              description: "Short description of what it was for",
            },
            date: {
              type: "string",
              description: "YYYY-MM-DD. Omit for today.",
            },
            paymentMethod: {
              type: "string",
              enum: [...PAYMENT_METHODS],
            },
            spaceName: {
              type: "string",
              description: "Exact name of one of the user's spaces",
            },
            clear: {
              type: "array",
              items: { type: "string" },
              description:
                "Field names to unset, for example paymentMethod when the user removes it",
            },
          },
        },
      },
      {
        name: "clear_transaction_draft",
        behavior: "NON_BLOCKING",
        description:
          "Discard the pending draft. Call when the user cancels or says never mind.",
        parameters: { type: "object", properties: {} },
      },
      {
        name: "request_save",
        behavior: "NON_BLOCKING",
        description:
          "Call only when the user explicitly confirms the pending draft with words like add it, save it, yes, or confirm. This highlights the Save button; it never saves by itself.",
        parameters: { type: "object", properties: {} },
      },
    ],
  },
];

export type LiveToolName =
  "update_transaction_draft" | "clear_transaction_draft" | "request_save";

export interface LiveToolContext {
  draft: VoiceDraft | null;
  spaces: VoiceSpace[];
  today: string;
}

export type LiveToolOutcome =
  | {
      ok: true;
      action: "draft" | "clear" | "save";
      draft: VoiceDraft | null;
      changed: boolean;
    }
  | { ok: false; error: string };

function emptyDraft(today: string): VoiceDraft {
  return {
    type: "expense",
    amount: null,
    category: null,
    note: "",
    date: today,
    paymentMethod: null,
    spaceId: null,
  };
}

function isPaymentMethod(value: unknown): value is PaymentMethod {
  return (
    typeof value === "string" && (PAYMENT_METHODS as readonly string[]).includes(value)
  );
}

function validDate(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00`);
  return !Number.isNaN(date.getTime());
}

function resolveSpace(value: unknown, spaces: VoiceSpace[]): VoiceSpace | null {
  if (typeof value !== "string") return null;
  const needle = value.trim().toLowerCase();
  if (!needle) return null;
  return spaces.find((space) => space.name.trim().toLowerCase() === needle) ?? null;
}

function applyClear(next: VoiceDraft, fields: unknown): VoiceDraft {
  if (!Array.isArray(fields)) return next;

  const cleared = { ...next };
  for (const field of fields) {
    switch (field) {
      case "amount":
        cleared.amount = null;
        break;
      case "category":
        cleared.category = null;
        break;
      case "note":
        cleared.note = "";
        break;
      case "date":
        cleared.date = null;
        break;
      case "paymentMethod":
        cleared.paymentMethod = null;
        break;
      case "space":
      case "spaceId":
      case "spaceName":
        cleared.spaceId = null;
        break;
      default:
        break;
    }
  }
  return cleared;
}

/**
 * Applies one tool call to the draft. Field-wise merge means a model that only
 * mentions the correction cannot erase data the user already provided.
 */
export function dispatchLiveTool(
  name: string,
  args: Record<string, unknown>,
  context: LiveToolContext
): LiveToolOutcome {
  if (name === "clear_transaction_draft") {
    return {
      ok: true,
      action: "clear",
      draft: null,
      changed: context.draft != null,
    };
  }

  if (name === "request_save") {
    return {
      ok: true,
      action: "save",
      draft: context.draft,
      changed: false,
    };
  }

  if (name !== "update_transaction_draft") {
    return { ok: false, error: `Unknown tool: ${name}` };
  }

  const base = context.draft ?? emptyDraft(context.today);
  let next: VoiceDraft = { ...base };

  if (args.type !== undefined) {
    if (args.type !== "expense" && args.type !== "income") {
      return { ok: false, error: "type must be expense or income" };
    }
    next.type = args.type;
  }

  if (args.amount !== undefined) {
    const amount = args.amount;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
      return { ok: false, error: "amount must be a positive number" };
    }
    if (amount > MAX_AMOUNT) {
      return { ok: false, error: `amount must be at most ${MAX_AMOUNT}` };
    }
    next.amount = Math.round(amount * 100) / 100;
  }

  if (args.category !== undefined) {
    if (typeof args.category !== "string") {
      return { ok: false, error: "category must be a string" };
    }
    const category = args.category.trim().slice(0, 100);
    if (category) next.category = category;
  }

  if (args.note !== undefined) {
    if (typeof args.note !== "string") {
      return { ok: false, error: "note must be a string" };
    }
    const note = args.note.trim().slice(0, 500);
    if (note) next.note = note;
  }

  if (args.date !== undefined) {
    // An unusable date is ignored rather than guessed; the card keeps the
    // previous date and the user can correct it.
    if (typeof args.date === "string" && validDate(args.date)) {
      next.date = args.date;
    }
  }

  if (args.paymentMethod !== undefined) {
    if (!isPaymentMethod(args.paymentMethod)) {
      return {
        ok: false,
        error: "paymentMethod must be cash, card, bank_transfer, or wallet",
      };
    }
    next.paymentMethod = args.paymentMethod;
  }

  if (args.spaceName !== undefined) {
    const space = resolveSpace(args.spaceName, context.spaces);
    if (!space) {
      const known = context.spaces.map((item) => item.name).join(", ") || "none";
      return { ok: false, error: `Unknown space. Known spaces: ${known}` };
    }
    next.spaceId = space.id;
  }

  next = applyClear(next, args.clear);

  const parsed = voiceDraftSchema.safeParse(next);
  if (!parsed.success) {
    return { ok: false, error: "The draft failed validation" };
  }

  return {
    ok: true,
    action: "draft",
    draft: parsed.data,
    changed: JSON.stringify(parsed.data) !== JSON.stringify(base),
  };
}

export function missingSlotQuestion(draft: VoiceDraft): string | null {
  const missing = missingVoiceSlots(draft);
  if (missing.includes("amount")) return "How much was it?";
  if (missing.includes("paymentMethod")) return "Was that cash, card, or wallet?";
  return null;
}

/** A short user-facing line when the transcription is empty but a tool ran. */
export function draftSummary(draft: VoiceDraft): string {
  const parts: string[] = [];
  if (draft.amount != null) parts.push(formatCurrency(draft.amount));
  if (draft.note) parts.push(draft.note);
  else if (draft.category) parts.push(draft.category);
  if (draft.paymentMethod) parts.push(draft.paymentMethod.replace("_", " "));
  return parts.join(" · ") || "Transaction draft";
}

export function buildToolResult(
  outcome: LiveToolOutcome,
  draft: VoiceDraft | null
): Record<string, unknown> {
  if ("error" in outcome) {
    return {
      ok: false,
      error: outcome.error,
      draft,
      missing: draft ? missingVoiceSlots(draft) : [],
      ready: false,
    };
  }

  return {
    ok: true,
    draft: outcome.draft,
    missing: outcome.draft ? missingVoiceSlots(outcome.draft) : [],
    ready: outcome.draft != null && missingVoiceSlots(outcome.draft).length === 0,
  };
}
