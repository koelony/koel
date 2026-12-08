import { type ReactNode, useId } from "react";

/** One part of the popup, ruled off by a hairline, with its heading. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="border-hair border-b px-[18px] last:border-b-0 py-3" aria-labelledby={id}>
      <h2 id={id} className="mb-2 font-bold font-display text-[0.9375rem]/[1.3] text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}
