import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type TargetAndTransition,
} from "framer-motion";
import { AlertCircle, ArrowDownToLine, Check, RotateCcw, Volume2 } from "lucide-react";

import { cn } from "@/lib/utils";
import type { VoicePhase } from "@/lib/voice/use-voice-session";

export type VoiceOrbState = VoicePhase | "warning";

interface VoiceOrbProps {
  state: VoiceOrbState;
  onTap: () => void;
  compact?: boolean;
}

const LABELS: Record<VoiceOrbState, string> = {
  idle: "Start listening",
  connecting: "Connecting",
  listening: "Finish listening",
  thinking: "Thinking",
  speaking: "Speaking. Tap to interrupt.",
  review: "Tap the mic to correct",
  warning: "One more detail. Tap the mic to correct.",
  saving: "Saving the transaction",
  done: "Add another transaction",
  error: "Try listening again",
};

const ARC: Partial<
  Record<VoiceOrbState, { duration: number; length: number; opacity: number }>
> = {
  connecting: { duration: 1.8, length: 0.1, opacity: 0.7 },
  listening: { duration: 9, length: 0.16, opacity: 0.9 },
  thinking: { duration: 1.15, length: 0.09, opacity: 0.85 },
  speaking: { duration: 5.5, length: 0.14, opacity: 0.8 },
  saving: { duration: 0.85, length: 0.22, opacity: 0.95 },
};

const REED: Partial<Record<VoiceOrbState, number>> = {
  connecting: 7,
  listening: 20,
  thinking: 5,
  speaking: 13,
  saving: 2.6,
};

const BUSY = new Set<VoiceOrbState>(["connecting", "thinking", "saving"]);
const TICKS = 24;
const REEDS = 48;

/**
 * The outer ring is a ledger dial: 24 notches, with the lit set telling the
 * state at a glance. The coin itself is a minted seal, not a generic glow.
 */
function tickStyle(state: VoiceOrbState, index: number) {
  switch (state) {
    case "idle":
      return index === 0
        ? { className: "text-[var(--orb-tone)]", opacity: 0.9 }
        : { className: "text-foreground/12", opacity: 1 };
    case "connecting":
      return index % 8 === 0
        ? { className: "text-[var(--orb-tone)]", opacity: 0.65 }
        : { className: "text-foreground/12", opacity: 1 };
    case "listening":
      return index % 3 === 0
        ? { className: "text-[var(--orb-tone)]", opacity: 0.5 }
        : { className: "text-foreground/12", opacity: 1 };
    case "speaking":
      return index % 2 === 0
        ? { className: "text-[var(--orb-tone)]", opacity: 0.55 }
        : { className: "text-foreground/12", opacity: 1 };
    case "review":
    case "done":
      return { className: "text-[var(--orb-tone)]", opacity: 0.8 };
    case "warning":
      return index % 2 === 0
        ? { className: "text-[var(--orb-tone)]", opacity: 0.65 }
        : { className: "text-foreground/12", opacity: 1 };
    case "error":
      return index % 4 === 0
        ? { className: "text-transparent", opacity: 1 }
        : { className: "text-[var(--orb-tone)]", opacity: 0.5 };
    case "thinking":
    case "saving":
      return { className: "text-foreground/12", opacity: 1 };
  }
}

function RestBars({ compact }: { compact: boolean }) {
  const heights = compact ? [8, 14, 10] : [10, 18, 13];

  return (
    <span className="flex items-end gap-1.5" aria-hidden>
      {heights.map((height, index) => (
        <span
          key={index}
          className="w-1 rounded-full bg-current"
          style={{ height, opacity: index === 1 ? 0.95 : 0.68 }}
        />
      ))}
    </span>
  );
}

function AnimatedBars({
  compact,
  mode,
  reduced,
}: {
  compact: boolean;
  mode: "connect" | "listen" | "speak";
  reduced: boolean;
}) {
  const heights = compact ? [9, 16, 11] : [12, 22, 15];
  const durations =
    mode === "speak"
      ? [0.55, 0.42, 0.6]
      : mode === "connect"
        ? [1.1, 1.1, 1.1]
        : [0.85, 0.68, 0.95];

  return (
    <span className="flex items-center gap-1.5" aria-hidden>
      {heights.map((height, index) => (
        <motion.span
          key={index}
          className="w-1 rounded-full bg-current"
          style={{ height }}
          animate={
            reduced
              ? undefined
              : mode === "connect"
                ? { opacity: [0.35, 1, 0.35], scaleY: [0.7, 1, 0.7] }
                : { scaleY: [0.45, 1, 0.6] }
          }
          transition={{
            duration: durations[index],
            repeat: Infinity,
            ease: "easeInOut",
            delay: index * 0.09,
          }}
        />
      ))}
    </span>
  );
}

function OrbitGlyph({ compact, reduced }: { compact: boolean; reduced: boolean }) {
  const size = compact ? 30 : 38;

  return (
    <motion.span
      className="relative block"
      style={{ width: size, height: size }}
      animate={reduced ? undefined : { rotate: 360 }}
      transition={{ duration: 1.3, repeat: Infinity, ease: "linear" }}
      aria-hidden
    >
      <span className="absolute left-1/2 top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current opacity-40" />
      <span className="absolute inset-0 rounded-full border border-dashed border-current opacity-25" />
      {[0, 120, 240].map((angle) => (
        <span
          key={angle}
          className="absolute left-1/2 top-1/2 size-1.5 rounded-full bg-current"
          style={{
            transform: `translate(-50%, -50%) rotate(${angle}deg) translateY(-${size / 2 - 4}px)`,
          }}
        />
      ))}
    </motion.span>
  );
}

function OrbGlyph({
  state,
  compact,
  reduced,
}: {
  state: VoiceOrbState;
  compact: boolean;
  reduced: boolean;
}) {
  const iconClass = compact ? "size-6" : "size-8";

  switch (state) {
    case "idle":
      return <RestBars compact={compact} />;
    case "connecting":
      return <AnimatedBars compact={compact} mode="connect" reduced={reduced} />;
    case "listening":
      return <AnimatedBars compact={compact} mode="listen" reduced={reduced} />;
    case "thinking":
      return <OrbitGlyph compact={compact} reduced={reduced} />;
    case "speaking":
      return <Volume2 className={iconClass} strokeWidth={2.2} />;
    case "review":
      return (
        <span className="relative flex items-center justify-center">
          <span className="absolute size-[150%] rounded-full border border-dashed border-current opacity-40" />
          <Check className={iconClass} strokeWidth={2.8} />
        </span>
      );
    case "done":
      return (
        <span className="relative flex items-center justify-center">
          <span className="absolute size-[150%] rounded-full border border-current opacity-30" />
          <Check className={iconClass} strokeWidth={2.8} />
        </span>
      );
    case "warning":
      return <AlertCircle className={iconClass} strokeWidth={2.2} />;
    case "saving":
      return (
        <motion.span
          animate={reduced ? undefined : { y: [0, 2, 0] }}
          transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
        >
          <ArrowDownToLine className={iconClass} strokeWidth={2.2} />
        </motion.span>
      );
    case "error":
      return <RotateCcw className={iconClass} strokeWidth={2.2} />;
  }
}

export function VoiceOrb({ state, onTap, compact = false }: VoiceOrbProps) {
  const reduced = Boolean(useReducedMotion());
  const busy = BUSY.has(state);
  const arc = ARC[state];
  const reed = REED[state];
  const ripple =
    state === "listening"
      ? "listen"
      : state === "speaking"
        ? "speak"
        : state === "warning"
          ? "warn"
          : null;
  const rippleCount =
    ripple === "listen" ? 3 : ripple === "warn" ? 1 : ripple === "speak" ? 2 : 0;

  const coinAnimation: TargetAndTransition | undefined = reduced
    ? undefined
    : state === "idle"
      ? {
          scale: [1, 1.012, 1],
          transition: { duration: 4.5, repeat: Infinity, ease: "easeInOut" },
        }
      : state === "listening"
        ? {
            scale: [1, 1.02, 1],
            transition: { duration: 1.8, repeat: Infinity, ease: "easeInOut" },
          }
        : state === "speaking"
          ? {
              scale: [1, 1.018, 1],
              transition: { duration: 0.95, repeat: Infinity, ease: "easeInOut" },
            }
          : state === "warning"
            ? {
                scale: [1, 1.012, 1],
                transition: { duration: 2.6, repeat: Infinity, ease: "easeInOut" },
              }
            : state === "saving"
              ? {
                  scale: [1, 0.965, 1],
                  transition: { duration: 1.05, repeat: Infinity, ease: "easeInOut" },
                }
              : state === "error"
                ? {
                    x: [0, -3, 3, -2, 2, 0],
                    transition: { duration: 0.45, ease: "easeInOut" },
                  }
                : state === "review" || state === "done"
                  ? { scale: [1.055, 1], transition: { duration: 0.45, ease: "easeOut" } }
                  : { scale: 1 };

  return (
    <div
      className="voice-orb relative flex shrink-0 items-center justify-center"
      data-state={state}
      data-compact={compact ? "true" : "false"}
      style={{ width: "var(--orb-size)", height: "var(--orb-size)" }}
    >
      {!reduced && ripple ? (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
          aria-hidden
        >
          {Array.from({ length: rippleCount }).map((_, index) => (
            <motion.span
              key={`${state}-${index}`}
              className="absolute rounded-full border"
              style={{
                width: "var(--orb-coin)",
                height: "var(--orb-coin)",
                borderColor: "var(--orb-tone)",
              }}
              initial={{ scale: 0.98, opacity: ripple === "warn" ? 0.35 : 0.45 }}
              animate={{
                scale: ripple === "listen" ? 1.35 : ripple === "warn" ? 1.15 : 1.22,
                opacity: 0,
              }}
              transition={{
                duration: ripple === "listen" ? 2.8 : ripple === "warn" ? 2.4 : 1.5,
                repeat: Infinity,
                ease: "easeOut",
                delay: index * (ripple === "listen" ? 0.9 : ripple === "warn" ? 0 : 0.7),
              }}
            />
          ))}
        </div>
      ) : null}

      {!reduced && (state === "review" || state === "done") ? (
        <motion.span
          key={`${state}-flash`}
          className="pointer-events-none absolute rounded-full border-2"
          style={{
            width: "var(--orb-coin)",
            height: "var(--orb-coin)",
            borderColor: "var(--orb-tone)",
          }}
          initial={{ scale: 0.95, opacity: 0.5 }}
          animate={{ scale: 1.5, opacity: 0 }}
          transition={{ duration: 0.9, ease: "easeOut" }}
        />
      ) : null}

      <motion.svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute inset-0 size-full text-[var(--orb-tone)]"
        aria-hidden
        initial={false}
        animate={reed && !reduced ? { rotate: 360 } : { rotate: 0 }}
        transition={
          reed && !reduced
            ? { duration: reed, repeat: Infinity, ease: "linear" }
            : { duration: 0.3 }
        }
      >
        {Array.from({ length: REEDS }).map((_, index) => (
          <line
            key={index}
            x1="50"
            y1="34.8"
            x2="50"
            y2="37.8"
            transform={`rotate(${(index * 360) / REEDS} 50 50)`}
            stroke="currentColor"
            strokeWidth="1.05"
            strokeLinecap="round"
            opacity="0.22"
          />
        ))}
      </motion.svg>

      <svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute inset-0 size-full"
        aria-hidden
      >
        {Array.from({ length: TICKS }).map((_, index) => {
          const tick = tickStyle(state, index);
          return (
            <line
              key={index}
              x1="50"
              y1="42"
              x2="50"
              y2="45"
              transform={`rotate(${(index * 360) / TICKS} 50 50)`}
              stroke="currentColor"
              strokeWidth="1.15"
              strokeLinecap="round"
              className={tick.className}
              opacity={tick.opacity}
            />
          );
        })}
        {arc ? (
          <motion.circle
            cx="50"
            cy="50"
            r="46.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray={`${arc.length} ${1 - arc.length}`}
            className="text-[var(--orb-tone)]"
            initial={{ rotate: -90, opacity: 0 }}
            animate={{ rotate: reduced ? -90 : 270, opacity: arc.opacity }}
            transition={
              reduced
                ? { duration: 0.2 }
                : {
                    rotate: { duration: arc.duration, repeat: Infinity, ease: "linear" },
                    opacity: { duration: 0.2 },
                  }
            }
            style={{ transformOrigin: "50px 50px" }}
          />
        ) : null}
      </svg>

      <motion.button
        type="button"
        onClick={onTap}
        disabled={busy}
        whileTap={reduced ? undefined : { scale: 0.94 }}
        animate={coinAnimation}
        aria-label={LABELS[state]}
        style={{ width: "var(--orb-coin)", height: "var(--orb-coin)" }}
        className={cn(
          "relative z-10 flex items-center justify-center rounded-full border outline-none",
          "border-[color-mix(in_oklch,var(--orb-tone),black_22%)]",
          "bg-[radial-gradient(circle_at_32%_24%,var(--orb-tone-top),var(--orb-tone)_54%,var(--orb-tone-bottom))]",
          "shadow-[var(--orb-shadow)]",
          "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          busy ? "cursor-default" : "cursor-pointer"
        )}
      >
        <span className="absolute inset-[13%] rounded-full border border-white/10 bg-[radial-gradient(circle_at_50%_32%,color-mix(in_oklch,var(--orb-tone),black_6%),color-mix(in_oklch,var(--orb-tone),black_24%))] shadow-[inset_0_2px_8px_oklch(0_0_0/0.3),inset_0_-1px_0_oklch(1_0_0/0.12)]" />
        <span className="absolute inset-x-[20%] top-[7%] h-[30%] rounded-full bg-[linear-gradient(180deg,oklch(1_0_0/0.28),transparent)] blur-[0.5px]" />
        <span className="absolute left-1/2 top-[4%] h-[5%] w-[1.5%] -translate-x-1/2 rounded-full bg-[var(--orb-ink)] opacity-25" />
        <span className="relative z-10 flex items-center justify-center text-[var(--orb-ink)]">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={state}
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.7 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="flex items-center justify-center"
            >
              <OrbGlyph state={state} compact={compact} reduced={reduced} />
            </motion.span>
          </AnimatePresence>
        </span>
      </motion.button>
    </div>
  );
}
