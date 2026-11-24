import markSvg from "../../brand/mark.inline.svg?raw";
import type { Translator } from "../../i18n";

/** The mark, the name with the version, and what Koel does. */
export function Header({ t, version }: { t: Translator; version: string }) {
  return (
    <header className="flex items-center gap-3 border-hair border-b px-[18px] pt-3 pb-2.5">
      <span
        className="inline-flex size-[30px] flex-none text-logo-ink [&_svg]:size-full"
        aria-hidden="true"
        // The official mark, themed: ink is currentColor, the eye var(--eye).
        // biome-ignore lint/security/noDangerouslySetInnerHtml: our own generated SVG
        dangerouslySetInnerHTML={{ __html: markSvg }}
      />
      <div>
        <h1 className="font-black font-display text-[1.25rem]/[1.1] text-ink tracking-[0.01em]">
          {t("extName")}
          <span className="ml-1.5 font-normal font-sans text-[0.75rem]/none text-mid tabular-nums tracking-normal">
            {version}
          </span>
        </h1>
        <p className="mt-0.5 text-[0.8125rem] text-soft">{t("popupTagline")}</p>
      </div>
    </header>
  );
}
