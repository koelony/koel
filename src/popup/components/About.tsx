import links from "../../brand/links.json";
import type { Translator } from "../../i18n";
import { Section } from "./Section";

const ORDER = ["home", "demo", "blog", "hf", "github", "linkedin", "threads"] as const;

/** About Koelony: the one-line description and the public links in a wrapping row. */
export function About({ t, locale }: { t: Translator; locale: "en" | "zh-hk" }) {
  const L = links[locale];
  return (
    <Section title={t("sectionAbout")}>
      <p className="text-[0.8125rem] text-ink-2">{t("aboutTagline")}</p>
      <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.8125rem]">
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
