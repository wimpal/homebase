"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ToastInput = {
  message: string;
  /** Optional single action, e.g. Undo. */
  actionLabel?: string;
  onAction?: () => void;
  /** Auto-dismiss after this many ms. Default 6000. */
  durationMs?: number;
};

type ToastState = ToastInput & { id: number };

type ToastContextValue = {
  showToast: (toast: ToastInput) => void;
  dismissToast: () => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

/**
 * One toast at a time, bottom-centre, above the bottom nav / FAB. A new toast
 * replaces the old one (so the latest Undo is the one you can tap).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const nextId = useRef(1);

  const dismissToast = useCallback(() => setToast(null), []);

  const showToast = useCallback((input: ToastInput) => {
    setToast({ ...input, id: nextId.current++ });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const handle = window.setTimeout(
      () => setToast((cur) => (cur?.id === toast.id ? null : cur)),
      toast.durationMs ?? 6000,
    );
    return () => window.clearTimeout(handle);
  }, [toast]);

  const value = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4"
      >
        {toast && (
          <div
            key={toast.id}
            role="status"
            className={cn(
              "pointer-events-auto flex max-w-md items-center gap-3 rounded-lg border border-border",
              "bg-foreground px-4 py-2.5 text-sm text-background shadow-lg",
            )}
          >
            <span className="min-w-0 flex-1 truncate">{toast.message}</span>
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                className="shrink-0 font-semibold text-primary-foreground underline-offset-2 hover:underline"
                onClick={() => {
                  const action = toast.onAction;
                  setToast(null);
                  action?.();
                }}
              >
                {toast.actionLabel}
              </button>
            )}
            <button
              type="button"
              aria-label="Close"
              className="shrink-0 opacity-70 hover:opacity-100"
              onClick={() => setToast(null)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
