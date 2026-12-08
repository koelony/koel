import type { Translator } from "../../i18n";
import muniaIcon from "../assets/munia.svg";
import { Section } from "./Section";

/** Koelony's latest product. To feature another, change this and the featured* copy. */
const FEATURED = {
  name: "Munia",
  icon: muniaIcon,
  href: {
    en: "https://koelony.com/munia/",
    "zh-hk": "https://koelony.com/munia/zh-hk/",
  },
  // Opened from an extension, the site sees no referrer, so the link says where it came from.
  utm: "utm_source=koel&utm_medium=extension&utm_campaign=munia",
} as const;

/** One card, all of it a link to the product's site. */
export function Featured({ t, locale }: { t: Translator; locale: "en" | "zh-hk" }) {
  return (
    <Section title={t("sectionFeatured")}>
      <a
        href={`${FEATURED.href[locale]}?${FEATURED.utm}`}
        target="_blank"
        rel="noopener"
        className="group flex items-center gap-3 rounded-xl bg-slate-soft px-3 py-2 no-underline"
      >
        <img src={FEATURED.icon} alt="" className="size-10 flex-none" />
        <span className="grid min-w-0 flex-1">
          <span className="font-bold font-display text-[0.9375rem]/[1.35] text-ink">
            {FEATURED.name}
          </span>
          <span className="text-[0.8125rem]/[1.4] text-ink-2">{t("featuredTagline")}</span>
          <span className="text-[0.75rem]/[1.4] text-soft">{t("featuredNote")}</span>
        </span>
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className="size-4 flex-none fill-none stroke-2 stroke-slate transition-transform duration-[160ms] group-hover:translate-x-0.5 motion-reduce:transition-none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      </a>
    </Section>
  );
}
