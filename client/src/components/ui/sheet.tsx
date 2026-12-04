import type { ReactNode } from "react";
import { Drawer } from "@base-ui/react/drawer";

import { cn } from "@/lib/utils";

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  /** Optional control shown opposite the title, e.g. a "Talk instead" shortcut. */
  headerAction?: ReactNode;
  children: ReactNode;
  /** Pinned below the scroll area, so the primary action is always visible. */
  footer?: ReactNode;
  /** Edge-to-edge sheet with the full viewport height and no drag handle. */
  fullScreen?: boolean;
  className?: string;
  scrollClassName?: string;
}

export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  headerAction,
  children,
  footer,
  fullScreen = false,
  className,
  scrollClassName,
}: SheetProps) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-50 bg-black/40 backdrop-blur-md transition-opacity" />
        <Drawer.Viewport className="fixed inset-0 z-50 pointer-events-none">
          <Drawer.Popup className="pointer-events-auto fixed inset-x-0 bottom-0 outline-none">
            <div
              className={cn(
                "flex max-h-[88dvh] flex-col rounded-t-4xl border-t border-border/60 bg-[linear-gradient(180deg,var(--card-top),var(--card))] shadow-[inset_0_1px_0_oklch(1_0_0/0.6),0_-24px_60px_-24px_oklch(0.2_0.02_170/0.45)] outline-none dark:shadow-[inset_0_1px_0_oklch(1_0_0/0.07),0_-24px_60px_-24px_oklch(0_0_0/0.8)]",
                fullScreen &&
                  "h-dvh max-h-dvh rounded-none border-0 pt-[max(0.5rem,env(safe-area-inset-top))] shadow-none dark:shadow-none",
                className
              )}
            >
              {/* Drag handle */}
              {!fullScreen ? (
                <div className="flex items-center justify-center pt-3 pb-1 shrink-0">
                  <div className="h-1.5 w-12 rounded-full bg-muted-foreground/25 shadow-[inset_0_1px_1px_oklch(0.2_0.02_170/0.18)]" />
                </div>
              ) : null}

              {/* Title/description (shown or sr-only) */}
              {title || description || headerAction ? (
                <div className="flex items-start justify-between gap-3 px-5 pt-2 pb-3 shrink-0">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    {title && (
                      <Drawer.Title className="text-lg font-bold tracking-tight">
                        {title}
                      </Drawer.Title>
                    )}
                    {description && (
                      <Drawer.Description className="text-sm text-muted-foreground">
                        {description}
                      </Drawer.Description>
                    )}
                  </div>
                  {headerAction ? (
                    <div className="shrink-0 pt-0.5">{headerAction}</div>
                  ) : null}
                </div>
              ) : (
                <Drawer.Title className="sr-only">Sheet</Drawer.Title>
              )}

              <div
                className={cn(
                  "flex-1 overflow-y-auto px-5",
                  footer ? "pb-4" : "pb-10",
                  scrollClassName
                )}
              >
                {children}
              </div>

              {footer ? (
                <div className="shrink-0 border-t border-border/60 bg-card/95 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[inset_0_1px_0_oklch(1_0_0/0.5)] dark:shadow-[inset_0_1px_0_oklch(1_0_0/0.05)]">
                  {footer}
                </div>
              ) : null}
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
