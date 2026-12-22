import { type Ref, useId, useRef } from "react";
import type { MessageKey, Translator } from "../../i18n";
import { type AccountState, PRIVACY_PAGE, type SignInNotice } from "../../shared/account";
import googleG from "../assets/google-g.svg";
import type { PopupDeps } from "../deps";
import { AccountCard } from "./AccountCard";
import { Button } from "./Button";
import { Section } from "./Section";

const NOTICES: Record<SignInNotice, MessageKey> = {
  expired: "noticeExpired",
  failed: "noticeFailed",
  offline: "noticeOffline",
  unavailable: "noticeUnavailable",
  "too-many": "noticeTooMany",
  "store-only": "noticeStoreOnly",
  "update-chrome": "noticeUpdateChrome",
};

/**
 * Where Koel transcribes, and the account Koelony Cloud needs. The radios show what Koel uses now.
 * Picking this computer takes effect at once. Picking Cloud only opens the question under it: what
 * is sent to Koelony, then sign in, or use it or not.
 */
export function Source({
  t,
  state,
  asking,
  onAsk,
  actions,
}: {
  t: Translator;
  state: AccountState;
  /** The question about Cloud is open. */
  asking: boolean;
  onAsk: (open: boolean) => void;
  actions: Pick<PopupDeps["account"], "signIn" | "signOut" | "use">;
}) {
  const name = useId();
  const localRadio = useRef<HTMLInputElement>(null);
  const cloudRadio = useRef<HTMLInputElement>(null);
  const { account, signingIn, notice } = state;
  const cloud = state.source === "cloud";

  // The buttons below go away once pressed. Focus moves to the choice they made, not to nowhere.
  const pickLocal = () => {
    onAsk(false);
    actions.use("local");
    localRadio.current?.focus();
  };
  const pickCloud = () => {
    actions.use("cloud");
    cloudRadio.current?.focus();
  };
  const signIn = () => {
    // Stays open if Google's window is closed again.
    onAsk(true);
    actions.signIn();
  };
  const signOut = () => {
    onAsk(false);
    actions.signOut();
    localRadio.current?.focus();
  };

  return (
    <Section title={t("sectionSource")}>
      <div role="radiogroup" aria-label={t("sectionSource")} className="grid gap-2">
        <Choice
          ref={localRadio}
          name={name}
          label={t("sourceLocal")}
          hint={t("sourceLocalHint")}
          checked={!cloud}
          onPick={pickLocal}
        />
        <Choice
          ref={cloudRadio}
          name={name}
          label={t("sourceCloud")}
          hint={t("sourceCloudHint")}
          checked={cloud}
          onPick={() => onAsk(true)}
        />
      </div>
      {/* The live regions are always here, so that screen readers read out what appears in them. */}
      <div aria-live="polite">
        {notice && (
          <p className="mt-2.5 text-pretty border-eye border-l-2 pl-[9px] text-[0.8125rem] text-red-text">
            {t(NOTICES[notice])}
          </p>
        )}
      </div>
      <div className={asking ? "mt-2.5 rounded-xl bg-slate-soft px-3 py-2.5 text-[0.8125rem]" : ""}>
        <div aria-live="polite">
          {asking && (
            <p className="text-pretty">
              {t("cloudConsent")}{" "}
              <a href={PRIVACY_PAGE} target="_blank" rel="noopener">
                {t("privacyLink")}
              </a>
            </p>
          )}
          {asking && signingIn && <p className="mt-2 text-pretty text-ink">{t("signingIn")}</p>}
        </div>
        {asking && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {account ? (
              <Button variant="solid" onClick={pickCloud}>
                {t("useCloud")}
              </Button>
            ) : (
              <GoogleButton disabled={signingIn} onClick={signIn}>
                {t("signInGoogle")}
              </GoogleButton>
            )}
            {!signingIn && (
              <Button variant="line" onClick={pickLocal}>
                {t(cloud ? "useThisComputer" : "keepLocal")}
              </Button>
            )}
          </div>
        )}
        {asking && !account && <p className="mt-2 text-pretty text-soft">{t("signInHint")}</p>}
      </div>
      {account && (
        <AccountCard
          t={t}
          account={account}
          onUseLocal={cloud ? pickLocal : undefined}
          onSignOut={signOut}
        />
      )}
    </Section>
  );
}

/** One radio. All of the row is its label; the hint is read as its description. */
function Choice({
  ref,
  name,
  label,
  hint,
  checked,
  onPick,
}: {
  ref: Ref<HTMLInputElement>;
  name: string;
  label: string;
  hint: string;
  checked: boolean;
  onPick: () => void;
}) {
  const id = useId();
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        ref={ref}
        type="radio"
        name={name}
        checked={checked}
        onChange={onPick}
        // Picking the one in use changes nothing, so it only fires a click. It answers the question.
        onClick={checked ? onPick : undefined}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        className="mt-[2.5px] size-4 flex-none cursor-pointer appearance-none rounded-full border-[1.5px] border-line bg-paper checked:border-[5px] checked:border-slate"
      />
      <span className="grid min-w-0 gap-px">
        <span id={`${id}-label`} className="font-semibold text-ink">
          {label}
        </span>
        <span id={`${id}-hint`} className="text-pretty text-[0.8125rem] text-soft">
          {hint}
        </span>
      </span>
    </label>
  );
}

/**
 * Google's own button, light on both themes as in Munia: its logo, colours and wording follow
 * https://developers.google.com/identity/branding-guidelines, not Koel's.
 */
function GoogleButton({
  disabled,
  onClick,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex flex-none cursor-pointer items-center gap-2.5 rounded-full border border-[#747775] bg-white py-1.5 pr-3.5 pl-3 font-medium text-[#1f1f1f] text-[0.875rem]/[1.25rem] enabled:hover:bg-[#f2f2f2] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <img src={googleG} alt="" className="size-5" />
      {children}
    </button>
  );
}
