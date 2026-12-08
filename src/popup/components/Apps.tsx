import { useId } from "react";
import type { MessageKey, Translator } from "../../i18n";
import { APPS, type AppId, type Settings } from "../../shared/settings";
import { Section } from "./Section";

const COPY: Record<AppId, { name: MessageKey; hint?: MessageKey }> = {
  whatsapp: { name: "appWhatsapp", hint: "appWhatsappHint" },
  telegram: { name: "appTelegram" },
};

/** The chat apps, a switch each; an app that is not wired yet is marked Coming soon. */
export function Apps({
  t,
  settings,
  onToggle,
}: {
  t: Translator;
  settings: Settings | null;
  onToggle: (id: AppId, on: boolean) => void;
}) {
  return (
    <Section title={t("sectionApps")}>
      <ul className="grid gap-2.5">
        {APPS.map((app) => (
          <App
            key={app.id}
            t={t}
            id={app.id}
            wired={app.wired}
            on={Boolean(settings && app.wired && settings.apps[app.id])}
            onToggle={onToggle}
          />
        ))}
      </ul>
    </Section>
  );
}

function App({
  t,
  id,
  wired,
  on,
  onToggle,
}: {
  t: Translator;
  id: AppId;
  wired: boolean;
  on: boolean;
  onToggle: (id: AppId, on: boolean) => void;
}) {
  const nameId = useId();
  const hintId = useId();
  const { name, hint } = COPY[id];
  return (
    <li className="flex items-center justify-between gap-3">
      <div className="grid min-w-0 gap-px">
        <span
          id={nameId}
          className={`flex flex-wrap items-baseline gap-x-2 gap-y-1 font-semibold ${wired ? "text-ink" : "text-soft"}`}
        >
          {t(name)}
          {!wired && (
            <span className="rounded-[4px] bg-surface-2 px-1.5 py-px font-bold font-display text-[0.6875rem]/[1.5] text-ink-2">
              {t("comingSoon")}
            </span>
          )}
        </span>
        {hint && (
          <span id={hintId} className="text-[0.8125rem] text-soft">
            {t(hint)}
          </span>
        )}
      </div>
      <Switch
        on={on}
        disabled={!wired}
        labelledBy={nameId}
        describedBy={hint && hintId}
        onChange={(next) => onToggle(id, next)}
      />
    </li>
  );
}

function Switch({
  on,
  disabled,
  labelledBy,
  describedBy,
  onChange,
}: {
  on: boolean;
  disabled: boolean;
  labelledBy: string;
  describedBy?: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="group relative h-6 w-10 flex-none cursor-pointer rounded-full border-[1.5px] border-line bg-surface-2 p-0 transition-[background-color,border-color] duration-[160ms] ease-[ease] disabled:cursor-not-allowed disabled:border-hair disabled:opacity-70 aria-checked:border-slate aria-checked:bg-slate motion-reduce:transition-none"
    >
      <span className="absolute top-[2.5px] left-[2.5px] size-4 rounded-full bg-soft transition-transform duration-[160ms] ease-[ease] group-disabled:bg-line group-aria-checked:translate-x-4 group-aria-checked:bg-on-slate motion-reduce:transition-none" />
    </button>
  );
}
