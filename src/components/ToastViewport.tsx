import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastItem } from '../types/browser';

interface ToastViewportProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2.5 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-full sm:max-w-sm"
      aria-live="polite"
      aria-relevant="additions text"
    >
      {toasts.map((toast) => {
        const isError = toast.variant === 'error';
        const isSuccess = toast.variant === 'success';

        const iconColor = isError
          ? 'text-rose-400'
          : isSuccess
            ? 'text-[#3ddc84]'
            : 'text-[#5ea8ff]';

        const borderColor = isError
          ? 'border-rose-400/35'
          : isSuccess
            ? 'border-[#3ddc84]/30'
            : 'border-[#5ea8ff]/35';

        return (
          <div
            key={toast.id}
            role={isError ? 'alert' : 'status'}
            className={`toast-enter pointer-events-auto flex items-start gap-3 rounded-xl border bg-[#0e1626]/95 p-3.5 shadow-2xl shadow-black/50 backdrop-blur-md ${borderColor}`}
          >
            <div className={`mt-0.5 shrink-0 ${iconColor}`}>
              {isError ? (
                <AlertCircle className="h-4.5 w-4.5" />
              ) : isSuccess ? (
                <CheckCircle2 className="h-4.5 w-4.5" />
              ) : (
                <Info className="h-4.5 w-4.5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">{toast.title}</p>
              {toast.description ? (
                <p className="mt-0.5 break-words text-xs leading-relaxed text-[#b9c7e2]">
                  {toast.description}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8ea4cc] transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Fechar notificação"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
