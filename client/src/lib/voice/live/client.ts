import type { VoiceDraft, VoiceSpace } from "@ledg/shared";

import { getApi } from "@/lib/api";
import { MicrophoneError, openMicrophone } from "./mic";
import {
  LIVE_WS_ENDPOINT,
  appendTranscript,
  buildLiveSetup,
  parseLiveServerMessage,
  type LiveFunctionCall,
} from "./protocol";
import { buildSystemInstruction, buildVocabulary } from "./prompt";
import { LIVE_TOOL_DECLARATIONS } from "./tools";

const CONNECT_TIMEOUT_MS = 8_000;
const SETUP_TIMEOUT_MS = 8_000;
// Ten seconds of audio at 100ms per chunk. Anything older than the connection
// handshake is not worth sending.
const MAX_PENDING_CHUNKS = 100;

export interface LiveToolResponse {
  id?: string;
  name: string;
  response: Record<string, unknown>;
}

export interface LiveTurnInfo {
  input: string;
  output: string;
  toolHandled: boolean;
}

export interface LiveHandlers {
  /** Full input transcript heard so far in the current turn. */
  onInputTranscript: (text: string) => void;
  onToolCalls: (calls: LiveFunctionCall[]) => Promise<LiveToolResponse[]>;
  onTurnComplete: (info: LiveTurnInfo) => void;
  /** Fired only for an unexpected close, never after `stop()`. */
  onClose: (info: { reason: "closed" | "error" | "goaway"; detail?: string }) => void;
}

export interface LiveController {
  setMicEnabled: (enabled: boolean) => void;
  /** True when audio has been sent since the last pause. */
  hasAudio: () => boolean;
  /** Clears the current turn's transcript buffers. */
  resetTurn: () => void;
  stop: () => void;
}

export type LiveStartErrorKind = "unsupported" | "token" | "connect" | "setup" | "mic";

export class LiveStartError extends Error {
  kind: LiveStartErrorKind;

  constructor(kind: LiveStartErrorKind, message: string) {
    super(message);
    this.name = "LiveStartError";
    this.kind = kind;
  }
}

export interface StartLiveSessionOptions {
  spaces: VoiceSpace[];
  draft: VoiceDraft | null;
  today: string;
  handlers: LiveHandlers;
  signal?: AbortSignal;
}

async function readSocketMessage(data: unknown): Promise<string | null> {
  if (typeof data === "string") return data;
  if (data instanceof Blob) return data.text();
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  return null;
}

/**
 * Opens the token, the microphone, and the WebSocket in parallel, then waits
 * for the server to accept the setup. Resolves only when audio can flow, so the
 * caller can fall back to Web Speech without having shown a half-live UI.
 */
export async function startLiveSession({
  spaces,
  draft,
  today,
  handlers,
  signal,
}: StartLiveSessionOptions): Promise<LiveController> {
  const tokenAbort = new AbortController();
  const abortToken = () => tokenAbort.abort();
  signal?.addEventListener("abort", abortToken, { once: true });

  let abandoned = false;
  let microphone: Awaited<ReturnType<typeof openMicrophone>> | null = null;

  const pending: string[] = [];
  let socket: WebSocket | null = null;
  let ready = false;
  let stopped = false;
  let micEnabled = true;
  let sentAudio = false;
  let input = "";
  let output = "";
  let toolHandled = false;
  let queue = Promise.resolve();

  const sendAudio = (chunk: string) => {
    if (!socket || socket.readyState !== WebSocket.OPEN || !micEnabled) return;
    socket.send(
      JSON.stringify({
        realtimeInput: {
          audio: { data: chunk, mimeType: "audio/pcm;rate=16000" },
        },
      })
    );
    sentAudio = true;
  };

  function stopInternal() {
    if (stopped) return;
    stopped = true;
    ready = false;
    microphone?.stop();
    microphone = null;
    try {
      socket?.close(1000, "client stop");
    } catch {
      // Already closed.
    }
  }

  let resolveSetup: () => void = () => undefined;
  let rejectSetup: (error: Error) => void = () => undefined;
  const setupPromise = new Promise<void>((resolve, reject) => {
    resolveSetup = resolve;
    rejectSetup = reject;
  });

  let setupSettled = false;
  const failSetup = (kind: LiveStartErrorKind, detail: string) => {
    if (setupSettled) return;
    setupSettled = true;
    rejectSetup(new LiveStartError(kind, detail));
  };

  const onAbort = () => {
    stopInternal();
    failSetup("connect", "aborted");
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const tokenPromise = getApi()
      .voice.liveToken(tokenAbort.signal)
      .catch((error: unknown) => {
        throw new LiveStartError(
          "token",
          error instanceof Error ? error.message : "token request failed"
        );
      });

    const micPromise = openMicrophone((chunk) => {
      if (abandoned || stopped || !micEnabled) return;
      if (!ready || !socket || socket.readyState !== WebSocket.OPEN) {
        if (pending.length < MAX_PENDING_CHUNKS) pending.push(chunk);
        return;
      }
      sendAudio(chunk);
    }).then((controller) => {
      if (abandoned) {
        controller.stop();
        throw new LiveStartError("connect", "abandoned");
      }
      return controller;
    });

    const [token, controller] = await Promise.all([tokenPromise, micPromise]);
    microphone = controller;

    socket = new WebSocket(
      `${LIVE_WS_ENDPOINT}?access_token=${encodeURIComponent(token.token)}`
    );
    socket.binaryType = "arraybuffer";

    const setupTimer = window.setTimeout(
      () => failSetup("setup", "setup timed out"),
      SETUP_TIMEOUT_MS
    );

    const handleMessage = async (raw: string) => {
      const message = parseLiveServerMessage(raw);
      if (!message) return;

      if (message.setupComplete) {
        if (!setupSettled) {
          setupSettled = true;
          window.clearTimeout(setupTimer);
          resolveSetup();
        }
        return;
      }

      if (message.toolCall && message.toolCall.functionCalls.length > 0) {
        toolHandled = true;
        try {
          const responses = await handlers.onToolCalls(message.toolCall.functionCalls);
          if (socket?.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                toolResponse: {
                  functionResponses: responses.map((item) => ({
                    ...(item.id ? { id: item.id } : {}),
                    name: item.name,
                    response: { result: item.response },
                    // Must be a sibling of `response` and the declaration must
                    // be NON_BLOCKING. Verified: the model adds the result to
                    // context and produces no audio or follow-up turn.
                    scheduling: "SILENT",
                  })),
                },
              })
            );
          }
        } catch {
          // A handler failure must not wedge the socket. The hook has already
          // surfaced the error and the user can tap the mic to retry.
        }
        return;
      }

      if (message.serverContent) {
        const content = message.serverContent;

        if (content.inputTranscription?.text) {
          input = appendTranscript(input, content.inputTranscription.text);
          handlers.onInputTranscript(input);
        }

        if (content.outputTranscription?.text) {
          output = appendTranscript(output, content.outputTranscription.text);
        }

        if (content.goAway) {
          handlers.onClose({ reason: "goaway" });
          stopInternal();
          return;
        }

        if (content.turnComplete) {
          const info = { input, output, toolHandled };
          input = "";
          output = "";
          toolHandled = false;
          handlers.onTurnComplete(info);
        }
      }

      if (message.goAway) {
        handlers.onClose({ reason: "goaway" });
        stopInternal();
      }
    };

    socket.onmessage = (event) => {
      queue = queue
        .then(async () => {
          const raw = await readSocketMessage(event.data);
          if (raw) await handleMessage(raw);
        })
        .catch(() => undefined);
    };

    socket.onopen = () => {
      socket?.send(
        JSON.stringify(
          buildLiveSetup({
            model: token.model,
            systemInstruction: buildSystemInstruction(draft, spaces, today),
            tools: LIVE_TOOL_DECLARATIONS,
            vocabulary: buildVocabulary(spaces),
          })
        )
      );
    };

    socket.onerror = () => {
      // Browsers hide the reason. The close event that follows carries the
      // code, and the timeout covers a socket that never opens.
    };

    socket.onclose = (event) => {
      window.clearTimeout(setupTimer);
      if (!setupSettled) {
        failSetup("connect", `closed with ${event.code}`);
        return;
      }
      if (!stopped) {
        stopped = true;
        ready = false;
        microphone?.stop();
        microphone = null;
        handlers.onClose({
          reason: "closed",
          detail: event.reason || `code ${event.code}`,
        });
      }
    };

    const connectTimer = window.setTimeout(
      () => failSetup("connect", "connection timed out"),
      CONNECT_TIMEOUT_MS
    );

    try {
      await setupPromise;
    } finally {
      window.clearTimeout(connectTimer);
    }

    if (stopped) throw new LiveStartError("connect", "stopped");

    ready = true;
    for (const chunk of pending.splice(0)) sendAudio(chunk);
    microphone.setEnabled(micEnabled);

    return {
      setMicEnabled(enabled: boolean) {
        if (stopped) return;
        micEnabled = enabled;
        microphone?.setEnabled(enabled);

        // Tell the server to flush any cached audio when the stream pauses,
        // otherwise VAD can wait on a turn that will never continue.
        if (!enabled && sentAudio && socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
          sentAudio = false;
        }
      },
      resetTurn() {
        input = "";
        output = "";
        toolHandled = false;
      },
      hasAudio() {
        return sentAudio;
      },
      stop() {
        stopInternal();
      },
    };
  } catch (error) {
    abandoned = true;
    stopInternal();
    tokenAbort.abort();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abortToken);
    signal?.removeEventListener("abort", onAbort);
  }
}

export { MicrophoneError };
