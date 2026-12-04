import { type ReactNode } from "react";
import { CloudletProvider, Toaster } from "@cloudlet/toast";
import { MotionConfig } from "framer-motion";

import { TransactionFormProvider } from "@/lib/transaction-form";
import { MotionProvider, useMotion } from "@/lib/animation-provider";
import { VoiceProvider } from "@/components/voice/voice-provider";

import { ThemeProvider, useTheme } from "@/lib/theme-provider";
import { cloudlet } from "@/lib/toast";

function MotionBridge({ children }: { children: ReactNode }) {
  const { motion } = useMotion();
  const { theme } = useTheme();
  const reducedMotion =
    motion === "full" ? "never" : motion === "system" ? "user" : "always";

  return (
    <MotionConfig reducedMotion={reducedMotion}>
      {children}
      <Toaster
        position="bottom-center"
        offsets={{ obstruction: { bottom: 96 } }}
        theme={theme}
        reducedMotion={motion === "reduced"}
      />
    </MotionConfig>
  );
}

export default function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider defaultTheme="system">
      <MotionProvider defaultMotion="system">
        <CloudletProvider controller={cloudlet}>
          <MotionBridge>
            <TransactionFormProvider>
              <VoiceProvider>{children}</VoiceProvider>
            </TransactionFormProvider>
          </MotionBridge>
        </CloudletProvider>
      </MotionProvider>
    </ThemeProvider>
  );
}
