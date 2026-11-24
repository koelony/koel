import links from "../../brand/links.json";
import type { Translator } from "../../i18n";
import { MODEL } from "../../shared/model";
import { Section } from "./Section";

const ORDER = ["home", "demo", "blog", "hf", "github", "linkedin", "threads"] as const;

/** About Koelony: the one-line description and the public links in a wrapping row. */
export function About({ t, locale }: { t: Translator; locale: "en" | "zh-hk" }) {
  const L = links[locale];
  return (
    <Section title={t("sectionAbout")}>
      <p className="text-ink-2">{t("aboutTagline")}</p>
      <ul className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1">
        {ORDER.map((key) => (
          <li key={key}>
            <a href={L[key].href} target="_blank" rel="noopener">
              {L[key].label}
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The model credit, linked to its model card. */
export function Footer({ t }: { t: Translator }) {
  return (
    <footer className="px-[18px] pt-2 pb-2.5 text-[0.75rem] text-mid">
      <a href={MODEL.card} target="_blank" rel="noopener" className="text-soft hover:text-soft">
        {t("aboutCredit")}
      </a>
    </footer>
  );
}
