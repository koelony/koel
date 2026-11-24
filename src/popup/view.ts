/**
 * The popup, as a function of its dependencies. popup.ts passes the real ones (chrome.storage,
 * chrome.i18n, the service worker); the previews pass fixed states, so both draw the same DOM.
 */
import links from "../brand/links.json";
import markSvg from "../brand/mark.inline.svg?raw";
import type { MessageKey, Translator } from "../i18n";
import { formatBytes, MODEL, type ModelState, percent } from "../shared/model";
import { APPS, type AppId, type Settings } from "../shared/settings";

export type WebGpuState =
  | { status: "checking" }
  | { status: "ok"; adapter?: string }
  | { status: "missing"; reason?: string };

export type PopupDeps = {
  t: Translator;
  /** Which locale's links to use. */
  locale: "en" | "zh-hk";
  version: string;
  settings: {
    load(): Promise<Settings>;
    setApp(id: AppId, on: boolean): Promise<unknown>;
    onChange(cb: (s: Settings) => void): void;
  };
  model: {
    load(): Promise<ModelState>;
    onChange(cb: (s: ModelState) => void): void;
    download(): void;
    cancel(): void;
    remove(): void;
  };
  webgpu(): Promise<WebGpuState>;
};

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | boolean | ((e: Event) => void) | undefined>;

/** A tiny element builder: attributes, `on*` listeners, children. */
export function h(tag: string, attrs: Attrs = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

function svg(markup: string, className: string): HTMLElement {
  const span = h("span", { class: className, "aria-hidden": "true" });
  span.innerHTML = markup;
  return span;
}

let mounts = 0;

const APP_COPY: Record<AppId, { name: MessageKey; hint: MessageKey }> = {
  whatsapp: { name: "appWhatsapp", hint: "appWhatsappHint" },
  telegram: { name: "appTelegram", hint: "appTelegramHint" },
};

export async function mountPopup(root: HTMLElement, deps: PopupDeps): Promise<void> {
  const { t } = deps;
  root.textContent = "";
  root.classList.add("koel-popup");
  root.lang = t("htmlLang");
  // Ids are unique per mount: the previews put many popups on one page.
  const n = ++mounts;
  const id = (name: string) => `koel${n}-${name}`;

  // ---------- Header ----------
  const header = h(
    "header",
    { class: "head" },
    svg(markSvg, "mark"),
    h(
      "div",
      { class: "head-text" },
      h("h1", { class: "name" }, t("extName"), h("span", { class: "version num" }, deps.version)),
      h("p", { class: "tagline" }, t("popupTagline")),
    ),
  );

  // ---------- Chat apps ----------
  const switches = new Map<AppId, HTMLElement>();
  const appList = h("ul", { class: "apps" });
  for (const app of APPS) {
    const copy = APP_COPY[app.id];
    const nameId = id(`${app.id}-name`);
    const hintId = id(`${app.id}-hint`);
    const sw = h(
      "button",
      {
        type: "button",
        role: "switch",
        class: "switch",
        "aria-checked": "false",
        "aria-labelledby": nameId,
        "aria-describedby": hintId,
        disabled: !app.wired,
        onclick: async () => {
          const on = sw.getAttribute("aria-checked") !== "true";
          sw.setAttribute("aria-checked", String(on));
          await deps.settings.setApp(app.id, on);
        },
      },
      h("span", { class: "switch-thumb" }),
    );
    switches.set(app.id, sw);
    appList.append(
      h(
        "li",
        { class: app.wired ? "app" : "app is-soon" },
        h(
          "div",
          { class: "app-text" },
          h(
            "span",
            { class: "app-name", id: nameId },
            t(copy.name),
            !app.wired && h("span", { class: "tag" }, t("comingSoon")),
          ),
          h("span", { class: "app-hint", id: hintId }, t(copy.hint)),
        ),
        sw,
      ),
    );
  }
  const drawSettings = (s: Settings) => {
    for (const app of APPS)
      switches.get(app.id)?.setAttribute("aria-checked", String(app.wired && s.apps[app.id]));
  };

  // ---------- Model: name and size, status, one action; WebGPU only when it is missing ----------
  const modelBody = h("div", { class: "model-body" });
  let last: ModelState = { status: "absent" };
  let gpu: WebGpuState = { status: "checking" };
  let confirming: number | undefined;

  const drawModel = () => {
    const state = last;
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
    const btn = (label: string, cls: string, onclick: () => void, disabled = false) =>
      h("button", { type: "button", class: `btn ${cls}`, onclick, disabled }, label);

    let action: HTMLElement;
    if (state.status === "absent" || state.status === "error") {
      action = btn(
        t(state.status === "error" ? "retryDownload" : "downloadModel"),
        "btn-solid",
        deps.model.download,
        noGpu,
      );
    } else if (state.status === "downloading") {
      action = btn(t("cancelDownload"), "btn-line", deps.model.cancel);
    } else if (confirming !== undefined) {
      // Second click within 4 s deletes; otherwise it goes back to plain "Delete".
      action = btn(t("confirmDelete"), "btn-danger", () => {
        clearTimeout(confirming);
        confirming = undefined;
        deps.model.remove();
      });
    } else {
      action = btn(t("deleteModel"), "btn-quiet", () => {
        confirming = window.setTimeout(() => {
          confirming = undefined;
          drawModel();
        }, 4000);
        drawModel();
      });
    }

    const parts: Child[] = [
      h(
        "div",
        { class: "model-row" },
        h(
          "div",
          { class: "model-text" },
          h("p", { class: "model-name" }, t("modelName")),
          h(
            "p",
            { class: `status status-${state.status}`, role: "status" },
            h("span", { class: "dot", "aria-hidden": "true" }),
            status,
            h(
              "span",
              { class: "status-detail num" },
              state.status === "downloading"
                ? t("progressOf", [formatBytes(state.done), formatBytes(state.total)])
                : formatBytes(total),
            ),
          ),
        ),
        action,
      ),
      state.status === "downloading"
        ? h(
            "div",
            {
              class: "bar",
              role: "progressbar",
              "aria-valuemin": "0",
              "aria-valuemax": "100",
              "aria-valuenow": String(pct),
              "aria-label": status,
            },
            h("span", { style: `width:${pct}%` }),
          )
        : null,
      state.status === "error" && state.message
        ? h("p", { class: "error-text" }, state.message)
        : null,
      noGpu ? h("p", { class: "gpu-missing", role: "alert" }, t("webgpuMissingHelp")) : null,
    ];
    modelBody.replaceChildren(...parts.filter((p): p is Node => p instanceof Node));
  };

  // ---------- About: one line, the links, then the credit with the version ----------
  const L = links[deps.locale] as Record<string, { href: string; label: string }>;
  const order = ["home", "demo", "blog", "hf", "github", "linkedin", "threads"];
  const ext = (href: string, ...children: Child[]) =>
    h("a", { href, target: "_blank", rel: "noopener" }, ...children);
  const about = h(
    "section",
    { class: "section about", "aria-labelledby": id("about") },
    h("h2", { id: id("about") }, t("sectionAbout")),
    h("p", { class: "about-tagline" }, t("aboutTagline")),
    h(
      "ul",
      { class: "links" },
      ...order.filter((k) => L[k]).map((k) => h("li", {}, ext(L[k].href, L[k].label))),
    ),
  );

  root.append(
    header,
    h(
      "section",
      { class: "section", "aria-labelledby": id("apps") },
      h("h2", { id: id("apps") }, t("sectionApps")),
      appList,
    ),
    h(
      "section",
      { class: "section model", "aria-labelledby": id("model") },
      h("h2", { id: id("model") }, t("sectionModel")),
      modelBody,
    ),
    about,
    h("footer", { class: "foot" }, ext(MODEL.card, t("aboutCredit"))),
  );

  drawModel();
  deps.settings.onChange(drawSettings);
  deps.model.onChange((s) => {
    last = s;
    drawModel();
  });
  // Each part draws as soon as its own state is in; the WebGPU check can take a moment.
  await Promise.all([
    deps.settings.load().then(drawSettings),
    deps.model.load().then((s) => {
      last = s;
      drawModel();
    }),
    deps.webgpu().then((g) => {
      gpu = g;
      drawModel();
    }),
  ]);
}
