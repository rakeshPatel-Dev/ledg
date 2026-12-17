# AI-first transaction entry

**Goal.** Make Ledg AI the default way to record a transaction — text first,
voice opt-in, ChatGPT-style — while keeping the manual form as a non-default
fallback (and for editing).

**Status:** implemented (client + prompt). `GEMINI_API_KEY` is set in
`server/.env.local`, so the AI paths are live. Voice tests pass; the DB-backed
suite still needs CI.

## Decisions

1. **`+` button:** tap → AI chat; long-press → manual form. Manual is also
   reachable from an "Enter manually" action inside the AI sheet.
2. **Voice:** the AI sheet opens in **text mode**. The mic is a user tap
   ("Talk"), never automatic.
3. **Surface:** reuse the existing full-screen `VoiceSheet`. No new route, no
   server-side history.

## Diagnosis: "not smart" is a missing key

`isGeminiConfigured()` is false because `GEMINI_API_KEY` is blank in
`server/.env.local`. With no key, `domains/voice/service.ts` skips Gemini on
every turn and only runs the deterministic `rules.ts` parser. Live voice and
server TTS are off for the same reason. The pipeline is already built; it is
dormant.

## Existing pieces (reuse, don't rebuild)

- `lib/voice/use-voice-session.ts` + `components/voice/voice-sheet.tsx`:
  full-screen chat — bubbles, draft card, Save, Edit→prefilled manual form,
  text input, examples, mute.
- Four paths: `rules.ts` → Gemini text (`/voice/turn`) → Gemini audio
  (`/voice/audio`) → Gemini Live (WebSocket token via `/voice/live-token`).
- Server is stateless; the client owns the draft and short history.

## Plan

### Phase 0 — enable the model (ops, no code)

- `server/.env.local`: `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`,
  `GEMINI_LIVE_MODEL` (verify against Google's current list),
  `VOICE_LIVE=on`.
- Verify `POST /voice/turn { transcript: "samosa for 40 from wallet" }` returns
  `provider: "gemini"` and a ready draft.
- Add a dev-only `provider` signal so a silent rules fallback is diagnosable.

### Phase 1 — AI is the default "add"

- `components/layout/bottom-nav.tsx`: tap `+` → `openVoice()`, long-press →
  `openCreate()`. Swap aria labels and the FAB badge.
- Thread a preselected space through `openVoice(spaceId?)` →
  `VoiceProvider` → `VoiceSheet` → `useVoiceSession`.
- Point the other add entry points at AI: `pages/dashboard.tsx`,
  `pages/transactions.tsx`, `pages/spaces.tsx`, `pages/space-detail.tsx`.
- Dues page keeps its own due sheet.

### Phase 2 — voice opt-in (text-first)

- `VoiceSheet` + `useVoiceSession`: open with `listenMode="off"`; remove the
  auto-`beginListening` on open.
- Primary UI: text input + Send. A **Talk** button starts the existing
  live/speech/record pipeline.

### Phase 3 — ChatGPT-like polish

- Copy: "Ledg AI — what did you spend?"; placeholder
  "e.g. samosa for 40 from wallet". Keep example chips.
- Draft card: primary **Add transaction**, secondary **Edit** (manual form),
  **Cancel**. After save, "Add another" (already present).
- Add a visible **Enter manually** action.

### Phase 4 — smarter with the key on

- `domains/voice/prompt.ts`: reframe as a general Ledg assistant that records
  transactions; add ~4 few-shot examples with local phrasing (samosa, chai,
  pathao, khalti/esewa, "kharcha"). Same JSON contract.
- `domains/voice/rules.ts`: a few more categories/keywords as the offline floor.

## Out of scope

- Separate `/assistant` route, deep-linking, persisted chat history.
- Undo-from-chat.
- Making `paymentMethod` optional (the draft still asks for it — "same as now").

## Files

Client: `components/layout/bottom-nav.tsx`,
`components/voice/{voice-provider,voice-sheet}.tsx`,
`lib/voice/use-voice-session.ts`, `lib/transaction-form.tsx`,
`pages/{dashboard,transactions,spaces,space-detail}.tsx`,
`components/transactions/transaction-form.tsx`.

Server: `domains/voice/{prompt,rules,service}.ts`, env.

Tests: `domains/voice/service.test.ts` (+ key-missing → rules fallback).
