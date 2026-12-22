import type { ReactNode } from "react";

const VARIANTS = {
  /** Koel Red: the one primary action. */
  solid:
    "border-btn-red bg-btn-red text-on-red not-disabled:hover:border-btn-red-deep not-disabled:hover:bg-btn-red-deep not-disabled:active:border-btn-red-deeper not-disabled:active:bg-btn-red-deeper",
  /** Harbour Slate outline that fills on hover. */
  line: "border-slate text-slate-deep not-disabled:hover:bg-slate not-disabled:hover:text-on-slate",
  /** A secondary action that should not compete (delete). */
  quiet: "border-hair text-ink-2 not-disabled:hover:border-line not-disabled:hover:text-ink",
  /** The confirm step of a destructive action. */
  danger:
    "border-red-text text-red-text not-disabled:hover:bg-red-text not-disabled:hover:text-paper",
} as const;

type Props = { variant: keyof typeof VARIANTS; children: ReactNode } & (
  | { onClick: () => void; disabled?: boolean }
  /** A link that looks like a button: it opens a page, in a new tab. */
  | { href: string }
);

export function Button({ variant, children, ...props }: Props) {
  const className = `inline-flex flex-none cursor-pointer items-center rounded-full border-2 px-[1em] py-[0.45em] font-bold font-display text-[0.875rem]/[1.3] no-underline disabled:cursor-not-allowed disabled:border-surface-2 disabled:bg-surface-2 disabled:text-mid ${VARIANTS[variant]}`;
  return "href" in props ? (
    <a href={props.href} target="_blank" rel="noopener" className={className}>
      {children}
    </a>
  ) : (
    <button type="button" disabled={props.disabled} onClick={props.onClick} className={className}>
      {children}
    </button>
  );
}
