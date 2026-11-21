/**
 * Microphone capture for the Live session.
 *
 * The Live API wants raw little-endian 16-bit PCM at 16 kHz. An AudioWorklet
 * keeps the capture off the main thread; this module downsamples if the device
 * ignores the requested context rate, batches ~100ms frames, and emits base64
 * so the socket message is a plain JSON string.
 */

const TARGET_RATE = 16_000;
const BATCH_SECONDS = 0.1;

const WORKLET_SOURCE = `
class LedgPcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) {
      this.port.postMessage(channel.slice(0));
    }
    return true;
  }
}
registerProcessor("ledg-pcm-capture", LedgPcmCapture);
`;

export type MicrophoneErrorCode =
  "not-allowed" | "audio-capture" | "unsupported" | "failed";

export class MicrophoneError extends Error {
  code: MicrophoneErrorCode;

  constructor(code: MicrophoneErrorCode) {
    super(code);
    this.name = "MicrophoneError";
    this.code = code;
  }
}

export interface MicrophoneController {
  /** Stops capture and releases the microphone. */
  stop: () => void;
  /** Drops frames while false without tearing down the audio graph. */
  setEnabled: (enabled: boolean) => void;
  readonly enabled: boolean;
}

export function isMicrophoneSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof AudioContext !== "undefined" &&
    "audioWorklet" in AudioContext.prototype
  );
}

let workletUrl: string | null = null;

function getWorkletUrl(): string {
  if (!workletUrl) {
    workletUrl = URL.createObjectURL(
      new Blob([WORKLET_SOURCE], { type: "application/javascript" })
    );
  }
  return workletUrl;
}

function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to || input.length === 0) return input;

  const ratio = from / to;
  const length = Math.floor(input.length / ratio);
  const output = new Float32Array(length);

  for (let index = 0; index < length; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const fraction = position - left;
    const a = input[left] ?? 0;
    const b = input[left + 1] ?? a;
    output[index] = a + (b - a) * fraction;
  }

  return output;
}

function toPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return pcm;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function mapMicrophoneError(error: unknown): MicrophoneErrorCode {
  if (error instanceof DOMException) {
    switch (error.name) {
      case "NotAllowedError":
      case "SecurityError":
        return "not-allowed";
      case "NotFoundError":
      case "DevicesNotFoundError":
      case "NotReadableError":
      case "TrackStartError":
        return "audio-capture";
      default:
        return "failed";
    }
  }
  return "failed";
}

/**
 * Opens the microphone and starts emitting base64 PCM chunks. The caller owns
 * the controller and must call `stop()` on close.
 */
export async function openMicrophone(
  onChunk: (base64: string) => void
): Promise<MicrophoneController> {
  if (!isMicrophoneSupported()) {
    throw new MicrophoneError("unsupported");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (error) {
    throw new MicrophoneError(mapMicrophoneError(error));
  }

  let context: AudioContext;
  try {
    try {
      context = new AudioContext({ sampleRate: TARGET_RATE });
    } catch {
      // Some browsers reject an explicit rate. Capture at the device rate and
      // downsample below instead.
      context = new AudioContext();
    }
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    throw new MicrophoneError("failed");
  }

  const source = context.createMediaStreamSource(stream);

  let node: AudioWorkletNode;
  try {
    await context.audioWorklet.addModule(getWorkletUrl());
    node = new AudioWorkletNode(context, "ledg-pcm-capture");
  } catch {
    source.disconnect();
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
    throw new MicrophoneError("failed");
  }

  source.connect(node);
  // A worklet with no destination can be suspended by some engines.
  node.connect(context.destination);

  let enabled = true;
  let stopped = false;
  let buffer = new Float32Array(0);
  const batchSize = Math.max(1, Math.floor(context.sampleRate * BATCH_SECONDS));

  const flush = () => {
    if (!enabled || buffer.length === 0) {
      buffer = new Float32Array(0);
      return;
    }

    const resampled = resample(buffer, context.sampleRate, TARGET_RATE);
    buffer = new Float32Array(0);
    if (resampled.length === 0) return;

    onChunk(toBase64(new Uint8Array(toPcm16(resampled).buffer)));
  };

  node.port.onmessage = (event: MessageEvent<Float32Array>) => {
    if (stopped || !enabled) return;

    const frame = event.data;
    if (!(frame instanceof Float32Array) || frame.length === 0) return;

    const merged = new Float32Array(buffer.length + frame.length);
    merged.set(buffer);
    merged.set(frame, buffer.length);
    buffer = merged;

    if (buffer.length >= batchSize) flush();
  };

  try {
    await context.resume();
  } catch {
    // Capture still works on browsers that resume on the first user gesture.
  }

  return {
    get enabled() {
      return enabled;
    },
    setEnabled(next: boolean) {
      enabled = next;
      // Do not keep stale audio for the next turn.
      if (!next) buffer = new Float32Array(0);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      enabled = false;
      buffer = new Float32Array(0);
      node.port.onmessage = null;
      try {
        source.disconnect();
        node.disconnect();
      } catch {
        // Already disconnected.
      }
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => undefined);
    },
  };
}
