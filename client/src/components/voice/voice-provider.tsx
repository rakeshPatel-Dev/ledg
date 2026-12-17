import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { VoiceDraft } from "@ledg/shared";

import { useTransactionForm } from "@/lib/transaction-form";

import { VoiceSheet } from "./voice-sheet";

interface VoiceContextValue {
  open: boolean;
  openVoice: (spaceId?: string) => void;
  closeVoice: () => void;
}

const VoiceContext = createContext<VoiceContextValue | undefined>(undefined);

export function VoiceProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // The space the sheet should default to when opened from a space page.
  const [preselectedSpaceId, setPreselectedSpaceId] = useState<string | undefined>();
  const { openWithDraft, openCreate } = useTransactionForm();

  const openVoice = useCallback((spaceId?: string) => {
    setPreselectedSpaceId(spaceId);
    setOpen(true);
  }, []);
  const closeVoice = useCallback(() => setOpen(false), []);

  const handleEditDraft = useCallback(
    (draft: VoiceDraft) => {
      setOpen(false);
      // Let the voice sheet finish closing before the form sheet opens, so the
      // two drawers don't fight over focus and the backdrop.
      window.setTimeout(() => openWithDraft(draft), 180);
    },
    [openWithDraft]
  );

  // "Enter manually" from the AI sheet: open the form, prefilled with whatever
  // the assistant already worked out (if anything).
  const handleManualEntry = useCallback(
    (draft?: VoiceDraft | null) => {
      setOpen(false);
      const spaceId = preselectedSpaceId;
      window.setTimeout(() => {
        if (draft) {
          openWithDraft(draft.spaceId || !spaceId ? draft : { ...draft, spaceId });
        } else {
          openCreate(spaceId, Boolean(spaceId));
        }
      }, 180);
    },
    [openCreate, openWithDraft, preselectedSpaceId]
  );

  const value = useMemo(
    () => ({ open, openVoice, closeVoice }),
    [open, openVoice, closeVoice]
  );

  return (
    <VoiceContext.Provider value={value}>
      {children}
      <VoiceSheet
        open={open}
        preselectedSpaceId={preselectedSpaceId}
        onClose={closeVoice}
        onEditDraft={handleEditDraft}
        onManualEntry={handleManualEntry}
      />
    </VoiceContext.Provider>
  );
}

export function useVoice(): VoiceContextValue {
  const context = useContext(VoiceContext);
  if (!context) {
    throw new Error("useVoice must be used within VoiceProvider");
  }
  return context;
}
