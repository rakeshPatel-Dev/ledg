import type {
  VoiceAudioTurnInput,
  VoiceAudioTurnResult,
  VoiceTurnInput,
  VoiceTurnResult,
} from "../../shared/index.js";
import { ServiceUnavailableError } from "../../common/errors/index.js";
import { logger } from "../../config/logger.js";
import { isGeminiConfigured, parseWithGemini, parseWithGeminiAudio } from "./gemini.js";
import { isBareSlotAnswer, parseWithRules } from "./rules.js";

/** Warn once per process so a missing key is visible without log spam. */
let warnedMissingKey = false;

/**
 * One voice turn: rules handle short answers, Gemini handles natural language.
 * Any Gemini failure falls back to the rule parser, so the feature never dies
 * because of a quota or a malformed completion.
 */
export async function handleVoiceTurn(input: VoiceTurnInput): Promise<VoiceTurnResult> {
  const rules = parseWithRules(input);

  // Only genuine slot answers ("cash", "yesterday", "50", "yes") stay on the
  // deterministic parser. Every real sentence goes to Gemini, so compound
  // phrasing ("20 samosa for 10 each on the day before yesterday") is
  // understood instead of guessed.
  if (isBareSlotAnswer(input.transcript)) {
    return rules;
  }

  if (isGeminiConfigured()) {
    const gemini = await parseWithGemini(input);
    if (gemini) return gemini;
  } else if (!warnedMissingKey) {
    warnedMissingKey = true;
    logger.warn(
      "Voice: GEMINI_API_KEY is not set — every turn uses the rules fallback only"
    );
  }

  return rules;
}

/**
 * Audio cannot be parsed by the deterministic rules, so this path has no
 * zero-cost fallback. It is only used when the browser's own recogniser is
 * unavailable, which keeps normal Chrome/Firefox turns on-device.
 */
export async function handleVoiceAudioTurn(
  input: VoiceAudioTurnInput
): Promise<VoiceAudioTurnResult> {
  if (!isGeminiConfigured()) {
    throw new ServiceUnavailableError(
      "Voice recording needs the AI provider. Type the transaction instead."
    );
  }

  const result = await parseWithGeminiAudio(input);
  if (!result) {
    throw new ServiceUnavailableError(
      "I couldn't process that recording. Try again, or type it instead."
    );
  }

  return result;
}
