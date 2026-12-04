import { createRoot } from "react-dom/client";

import { VoiceOrb, type VoiceOrbState } from "@/components/voice/voice-orb";
import "@/global.css";

const STATES: VoiceOrbState[] = [
  "idle",
  "connecting",
  "listening",
  "thinking",
  "speaking",
  "review",
  "warning",
  "saving",
  "done",
  "error",
];

function Grid({ compact = false, dark = false }: { compact?: boolean; dark?: boolean }) {
  return (
    <section className={dark ? "dark" : undefined}>
      <div className="bg-background px-6 py-8 text-foreground">
        <h2 className="mb-5 text-sm font-semibold">
          {dark ? "Dark" : "Light"} · {compact ? "Compact" : "Full"}
        </h2>
        <div className="flex flex-wrap gap-x-8 gap-y-6">
          {STATES.map((state) => (
            <div key={state} className="flex flex-col items-center gap-2">
              <VoiceOrb state={state} onTap={() => {}} compact={compact} />
              <span className="text-xs font-medium text-muted-foreground">{state}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <main className="min-h-dvh bg-background">
    <Grid />
    <Grid compact />
    <Grid dark />
    <Grid dark compact />
  </main>
);
