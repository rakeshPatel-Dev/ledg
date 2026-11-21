/**
 * Chrome's Web Speech sometimes returns a homophone for a bare confirmation.
 * "Add it" becomes "edit it" and "save" becomes "safe", which the rules parser
 * then treats as a different command.
 *
 * Only rewrite a short, standalone command. A word inside a longer sentence is
 * left alone: "bought a safe for 500" is a note, not a save.
 */

const BARE_COMMANDS: Array<[RegExp, string]> = [
  [/^(edit it|edit that)( please)?$/i, "add it"],
  [/^(safe it|safe that)( please)?$/i, "save it"],
  [/^safe( please)?$/i, "save"],
];

const COMMAND_PREFIX = /^(yes|yeah|yep|yup|ok|okay|sure|please|confirm)[,\s]+/i;

export function normalizeVoiceCommand(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (!trimmed) return trimmed;

  const prefixed = COMMAND_PREFIX.exec(trimmed);
  const command = prefixed ? trimmed.slice(prefixed[0].length).trim() : trimmed;

  for (const [pattern, replacement] of BARE_COMMANDS) {
    if (pattern.test(command)) return replacement;
  }

  return trimmed;
}
