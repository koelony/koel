import { type ReactNode, useEffect, useState } from "react";
import type { Translator } from "../../i18n";
import { formatBytes, MODEL, type ModelState, percent } from "../../shared/model";
import type { PopupDeps, WebGpuState } from "../deps";
import { Button } from "./Button";
import { Section } from "./Section";

const DOT = {
  absent: "bg-mid",
  downloading: "bg-slate animate-koel-pulse motion-reduce:animate-none",
  ready: "bg-slate",
  error: "bg-eye",
} as const;

/**
 * The speech model in one row: name, status and size, and a single action (download, cancel,
 * delete with a confirm click, try again); a thin bar while downloading. The name links to the model card. WebGPU is mentioned only
 * when it is missing, and then the download is disabled.
 */
export function Model({
  t,
  state,
  gpu,
  needed,
  primary,
  actions,
}: {
  t: Translator;
  state: ModelState;
  gpu: WebGpuState;
  /** Koelony Cloud needs neither the model nor WebGPU: with it, nothing here is a problem. */
  needed: boolean;
  /** Downloading is what the popup asks for now, so it gets the red button. */
  primary: boolean;
  actions: Pick<PopupDeps["model"], "download" | "cancel" | "remove">;
}) {
  const [confirming, setConfirming] = useState(false);
  // The confirm step lasts 4 s, then the button goes back to plain Delete.
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(timer);
  }, [confirming]);

  const total = "total" in state && state.total ? state.total : MODEL.bytes;
  const pct = state.status === "downloading" ? percent(state.done, state.total) : 0;
  const status =
    state.status === "downloading"
      ? t("statusDownloading", [String(pct)])
      : t(
          state.status === "ready"
            ? "statusReady"
            : state.status === "error"
              ? "statusError"
              : "statusAbsent",
        );
  const noGpu = gpu.status === "missing";
  const problem = needed && state.status === "error";

  let action: ReactNode;
  if (state.status === "absent" || state.status === "error") {
    action = (
      <Button variant={primary ? "solid" : "line"} disabled={noGpu} onClick={actions.download}>
        {t(state.status === "error" ? "retryDownload" : "downloadModel")}
      </Button>
    );
  } else if (state.status === "downloading") {
    action = (
      <Button variant="line" onClick={actions.cancel}>
        {t("cancelDownload")}
      </Button>
    );
  } else if (confirming) {
    action = (
      <Button
        variant="danger"
        onClick={() => {
          setConfirming(false);
          actions.remove();
        }}
      >
        {t("confirmDelete")}
      </Button>
    );
  } else {
    action = (
      <Button variant="quiet" onClick={() => setConfirming(true)}>
        {t("deleteModel")}
      </Button>
    );
  }

  return (
    <Section title={t("sectionModel")}>
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <div className="grid min-w-0 gap-0.5">
            <p className="font-semibold">
              <a
                href={MODEL.card}
                target="_blank"
                rel="noopener"
                className="text-ink no-underline hover:text-ink hover:underline"
              >
                {t("modelName")}
              </a>
            </p>
            <p
              role="status"
              data-status={state.status}
              className={`flex flex-wrap items-center gap-x-2 text-[0.8125rem] ${problem ? "text-red-text" : "text-ink-2"}`}
            >
              {/* Each part stays whole; the size moves under the status rather than under the button. */}
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                <span
                  className={`size-[7px] flex-none rounded-full ${DOT[state.status === "error" && !problem ? "absent" : state.status]}`}
                  aria-hidden="true"
                />
                {status}
              </span>
              <span className="whitespace-nowrap text-soft tabular-nums">
                {state.status === "downloading"
                  ? t("progressOf", [formatBytes(state.done), formatBytes(state.total)])
                  : formatBytes(total)}
              </span>
            </p>
          </div>
          {action}
        </div>
        {state.status === "downloading" && (
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-label={status}
            className="h-1 overflow-hidden rounded-[2px] bg-surface-2"
          >
            <span
              className="block h-full bg-slate transition-[width] duration-300 ease-[ease] motion-reduce:transition-none"
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
        {state.status === "error" && state.message && (
          <p className="wrap-anywhere text-[0.8125rem] text-soft">{state.message}</p>
        )}
        {noGpu &&
          (needed ? (
            <p
              role="alert"
              className="border-eye border-l-2 pl-[9px] text-[0.8125rem] text-red-text"
            >
              {t("webgpuMissingHelp")}
            </p>
          ) : (
            <p className="text-[0.8125rem] text-soft">{t("webgpuMissingHelp")}</p>
          ))}
      </div>
    </Section>
  );
}
