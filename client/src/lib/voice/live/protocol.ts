import { z } from "zod";

/**
 * Wire protocol for the Gemini Live API (v1beta, raw WebSocket).
 *
 * Google sends many event shapes and adds fields over time, so parsing is
 * deliberately permissive: unknown fields are ignored and only the events the
 * voice flow actually needs are typed.
 */

export const LIVE_WS_ENDPOINT =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

export const liveFunctionCallSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1),
  args: z.record(z.string(), z.unknown()).default({}),
});

export type LiveFunctionCall = z.infer<typeof liveFunctionCallSchema>;

const transcriptionSchema = z.object({
  text: z.string().optional(),
});

export const liveServerMessageSchema = z.object({
  setupComplete: z.unknown().optional(),
  serverContent: z
    .object({
      inputTranscription: transcriptionSchema.optional(),
      outputTranscription: transcriptionSchema.optional(),
      // Audio parts are intentionally not parsed: phase 1 ignores model audio
      // and keeps Edge TTS as the only voice.
      modelTurn: z.unknown().optional(),
      turnComplete: z.boolean().optional(),
      interrupted: z.boolean().optional(),
      goAway: z.unknown().optional(),
    })
    .optional(),
  toolCall: z
    .object({
      functionCalls: z.array(liveFunctionCallSchema).default([]),
    })
    .optional(),
  toolCallCancellation: z.object({ ids: z.array(z.string()).default([]) }).optional(),
  usageMetadata: z.unknown().optional(),
  goAway: z.unknown().optional(),
});

export type LiveServerMessage = z.infer<typeof liveServerMessageSchema>;

export function parseLiveServerMessage(raw: string): LiveServerMessage | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }

  const parsed = liveServerMessageSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/**
 * Joins streamed transcription fragments. The Live API has sent both deltas and
 * cumulative text across versions, so this handles a fragment that extends the
 * current text, a repeated fragment, and a partial word overlap at the seam.
 */
export function appendTranscript(current: string, fragment: string | undefined): string {
  const next = (fragment ?? "").trim();
  if (!next) return current;
  if (!current) return next;
  if (next === current || current.endsWith(next)) return current;
  if (next.startsWith(current)) return next;

  const max = Math.min(current.length, next.length);
  for (let index = max; index > 0; index -= 1) {
    if (current.slice(-index) === next.slice(0, index)) {
      return `${current}${next.slice(index)}`.replace(/\s+/g, " ").trim();
    }
  }

  return `${current} ${next}`.replace(/\s+/g, " ").trim();
}

export interface LiveSetupOptions {
  model: string;
  systemInstruction: string;
  tools: unknown[];
  vocabulary: string[];
}

/**
 * The setup shape that was verified against the configured key. A top-level
 * `responseModalities` field was rejected by the raw WebSocket API; it has to
 * live under `generationConfig`.
 */
export function buildLiveSetup({
  model,
  systemInstruction,
  tools,
  vocabulary,
}: LiveSetupOptions) {
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: { responseModalities: ["AUDIO"] },
      systemInstruction: { parts: [{ text: systemInstruction }] },
      tools,
      inputAudioTranscription: {
        customVocabulary: vocabulary.slice(0, 100),
      },
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: false,
          startOfSpeechSensitivity: "START_SENSITIVITY_HIGH",
          endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
          prefixPaddingMs: 300,
          // Close to the existing 1.1s quiet window, but evaluated on the raw
          // audio so a natural pause does not split the sentence.
          silenceDurationMs: 1100,
        },
      },
    },
  };
}
