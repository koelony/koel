import type { ReactNode } from "react";

const VARIANTS = {
  /** Koel Red: the one primary action. */
  solid:
    "border-btn-red bg-btn-red text-on-red enabled:hover:border-btn-red-deep enabled:hover:bg-btn-red-deep enabled:active:border-btn-red-deeper enabled:active:bg-btn-red-deeper",
  /** Harbour Slate outline that fills on hover. */
  line: "border-slate text-slate-deep enabled:hover:bg-slate enabled:hover:text-on-slate",
  /** A secondary action that should not compete (delete). */
  quiet: "border-hair text-ink-2 enabled:hover:border-line enabled:hover:text-ink",
  /** The confirm step of a destructive action. */
  danger: "border-red-text text-red-text enabled:hover:bg-red-text enabled:hover:text-paper",
} as const;

export function Button({
  variant,
  disabled,
  onClick,
  children,
}: {
  variant: keyof typeof VARIANTS;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex flex-none cursor-pointer items-center rounded-full border-2 px-[1em] py-[0.45em] font-bold font-display text-[0.875rem]/[1.3] disabled:cursor-not-allowed disabled:border-surface-2 disabled:bg-surface-2 disabled:text-mid ${VARIANTS[variant]}`}
    >
      {children}
    </button>
  );
}
