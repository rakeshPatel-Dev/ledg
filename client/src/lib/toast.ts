import { createCloudlet } from "@cloudlet/toast";

/** One controller per browser session; the Toaster in app providers renders it. */
export const cloudlet = createCloudlet();

interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastOptions {
  description?: string;
  duration?: number;
  action?: ToastAction;
  /** Sonner's secondary button. Cloudlet has one action, so it is ignored. */
  cancel?: { label: string; onClick?: () => void };
}

export type ToastKind = "info" | "success" | "error";

export function toToastSpec(kind: ToastKind, message: string, options?: ToastOptions) {
  return {
    title: message,
    kind,
    // An auto-opened Island pauses the timer for action toasts, so the
    // whole stack can wait indefinitely. Keep it collapsed instead.
    attention: "stack" as const,
    duration:
      options?.duration ?? (options?.action ? 5000 : kind === "error" ? 4000 : 2500),
    ...(options?.description
      ? { description: { kind: "text" as const, text: options.description } }
      : {}),
    ...(options?.action
      ? {
          action: {
            kind: "command" as const,
            label: options.action.label,
            run: options.action.onClick,
          },
        }
      : {}),
  };
}

function show(kind: ToastKind, message: string, options?: ToastOptions) {
  cloudlet.show(toToastSpec(kind, message, options));
}

/**
 * Sonner-shaped helper over Cloudlet so call sites keep their existing API.
 */
export const toast = Object.assign(
  (message: string, options?: ToastOptions) => show("info", message, options),
  {
    success: (message: string, options?: ToastOptions) =>
      show("success", message, options),
    error: (message: string, options?: ToastOptions) => show("error", message, options),
    info: (message: string, options?: ToastOptions) => show("info", message, options),
  }
);
