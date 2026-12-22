import type { Translator } from "../../i18n";
import {
  ACCOUNT_SITE,
  type Account,
  formatReset,
  outOfWords,
  type Usage,
  wordsLeft,
} from "../../shared/account";
import { Button } from "./Button";

/** The signed-in account: who, which plan, the Cloud words left, manage it or sign out. */
export function AccountCard({
  t,
  account,
  onUseLocal,
  onSignOut,
}: {
  t: Translator;
  account: Account;
  /** Set while Cloud is in use: the way on when its words are used up. */
  onUseLocal?: () => void;
  onSignOut: () => void;
}) {
  const { name, email, plan, usage, stale } = account;
  return (
    <div className="mt-2.5 rounded-xl bg-surface px-3 py-2.5 text-[0.8125rem]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink" title={name}>
            {name}
          </p>
          <p className="truncate text-soft" title={email}>
            {email}
          </p>
        </div>
        <span className="mt-px flex-none rounded-[4px] bg-surface-2 px-1.5 py-px font-bold font-display text-[0.6875rem]/[1.5] text-ink-2">
          {t(plan === "lite" ? "planLite" : "planFree")}
        </span>
      </div>
      <Words t={t} usage={usage} stale={stale} onUseLocal={onUseLocal} />
      <div className="mt-2 flex flex-wrap gap-x-4">
        <a href={ACCOUNT_SITE} target="_blank" rel="noopener">
          {t("manageAccount")}
        </a>
        {/* Looks like the links in app.css. */}
        <button
          type="button"
          onClick={onSignOut}
          className="cursor-pointer text-slate underline decoration-[0.08em] underline-offset-[0.22em] hover:text-slate-deep hover:decoration-[0.16em]"
        >
          {t("signOut")}
        </button>
      </div>
    </div>
  );
}

/** What is left, and when it starts again. Nothing while the numbers are still on their way. */
function Words({
  t,
  usage,
  stale,
  onUseLocal,
}: {
  t: Translator;
  usage: Usage | null;
  stale: boolean;
  onUseLocal?: () => void;
}) {
  const lang = t("htmlLang");
  const count = (words: number) => words.toLocaleString(lang);
  // Stored before the week started again: true then, wrong now.
  const past = usage !== null && Date.parse(usage.resetsAt) <= Date.now();
  if (!usage || past)
    return stale ? <p className="mt-2 text-pretty text-soft">{t("wordsUnknown")}</p> : null;

  const left = wordsLeft(usage);
  const reset = formatReset(usage.resetsAt, lang);
  const none = outOfWords(usage);
  const words =
    usage.limit > 0
      ? t("wordsLeft", [count(left), count(usage.limit)])
      : usage.recent !== null && t("wordsRecent", [count(usage.recent)]);
  return (
    <div className="mt-2 grid gap-1">
      {usage.limit > 0 && (
        <meter
          aria-label={t("wordsUsedLabel")}
          max={usage.limit}
          value={left}
          className="mb-0.5 h-1.5 w-full appearance-none"
        />
      )}
      {none && reset ? (
        <p className="text-pretty text-ink">
          <WithDate text={t("noWords", [reset])} date={reset} />
        </p>
      ) : (
        <>
          {words && <p className="text-ink">{words}</p>}
          {reset && (
            <p className="text-pretty text-soft">
              <WithDate text={t("wordsReset", [reset])} date={reset} />
            </p>
          )}
        </>
      )}
      {usage.bonus > 0 && <p>{t("wordsBonus", [count(usage.bonus)])}</p>}
      {stale && <p className="text-pretty text-soft">{t("wordsStale")}</p>}
      {none && (
        <div className="mt-1 flex flex-wrap gap-2">
          <Button variant="line" href={ACCOUNT_SITE}>
            {t("seePlans")}
          </Button>
          {onUseLocal && (
            <Button variant="line" onClick={onUseLocal}>
              {t("useThisComputer")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Copy with a date in it, which stays on one line. Chinese may break between any two characters. */
function WithDate({ text, date }: { text: string; date: string }) {
  const [before, after] = text.split(date);
  return (
    <>
      {before}
      <span className="whitespace-nowrap">{date}</span>
      {after}
    </>
  );
}
