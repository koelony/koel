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
      h("h1", { class: "name" }, t("extName")),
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

  // ---------- Model ----------
  const modelBody = h("div", { class: "model-body" });
  const gpuRow = h("div", { class: "gpu" });
  let confirming = false;
  let last: ModelState = { status: "absent" };

  const drawModel = (state: ModelState) => {
    last = state;
    const total = "total" in state && state.total ? state.total : MODEL.bytes;
    const status =
      state.status === "downloading"
        ? t("statusDownloading", [String(percent(state.done, state.total))])
        : t(
            state.status === "ready"
              ? "statusReady"
              : state.status === "error"
                ? "statusError"
                : "statusAbsent",
          );
    const bar =
      state.status === "downloading"
        ? h(
            "div",
            { class: "progress" },
            h(
              "div",
              {
                class: "bar",
                role: "progressbar",
                "aria-valuemin": "0",
                "aria-valuemax": "100",
                "aria-valuenow": String(percent(state.done, state.total)),
                "aria-label": status,
              },
              h("span", { style: `width:${percent(state.done, state.total)}%` }),
            ),
            h(
              "span",
              { class: "progress-text num" },
              t("progressOf", [formatBytes(state.done), formatBytes(state.total)]),
            ),
          )
        : null;

    const actions = h("div", { class: "actions" });
    const btn = (label: string, cls: string, onclick: () => void) =>
      h("button", { type: "button", class: `btn ${cls}`, onclick }, label);
    if (state.status === "absent") {
      actions.append(btn(t("downloadModel"), "btn-solid", deps.model.download));
    } else if (state.status === "error") {
      actions.append(btn(t("retryDownload"), "btn-solid", deps.model.download));
    } else if (state.status === "downloading") {
      actions.append(btn(t("cancelDownload"), "btn-line", deps.model.cancel));
    } else if (confirming) {
      actions.append(
        btn(t("deleteModel"), "btn-danger", () => {
          confirming = false;
          deps.model.remove();
        }),
        btn(t("cancelDownload"), "btn-quiet", () => {
          confirming = false;
          drawModel(last);
        }),
      );
    } else {
      actions.append(
        btn(t("deleteModel"), "btn-quiet", () => {
          confirming = true;
          drawModel(last);
        }),
      );
    }

    const parts: Child[] = [
      h(
        "div",
        { class: "model-id" },
        h("p", { class: "model-name" }, t("modelName")),
        h(
          "p",
          { class: "model-meta" },
          h("span", {}, t("modelFormat")),
          h("span", { class: "num" }, formatBytes(total)),
        ),
      ),
      h(
        "p",
        { class: `status status-${state.status}`, role: "status" },
        h("span", { class: "dot", "aria-hidden": "true" }),
        status,
      ),
      bar,
      state.status === "error" && state.message
        ? h("p", { class: "error-text" }, state.message)
        : null,
      confirming && state.status === "ready" ? h("p", { class: "note" }, t("deleteConfirm")) : null,
      actions,
    ];
    modelBody.replaceChildren(...parts.filter((p): p is Node => p instanceof Node));
  };

  const drawGpu = (g: WebGpuState) => {
    gpuRow.className = `gpu gpu-${g.status}`;
    const parts: Child[] = [
      h(
        "p",
        { class: "gpu-line" },
        h("span", { class: "dot", "aria-hidden": "true" }),
        t(
          g.status === "ok"
            ? "webgpuOk"
            : g.status === "missing"
              ? "webgpuMissing"
              : "webgpuChecking",
        ),
      ),
      g.status === "missing" ? h("p", { class: "gpu-help" }, t("webgpuMissingHelp")) : null,
    ];
    gpuRow.replaceChildren(...parts.filter((p): p is Node => p instanceof Node));
  };

  // ---------- About ----------
  const L = links[deps.locale];
  const order = ["home", "demo", "blog", "hf", "github", "linkedin"] as const;
  const about = h(
    "section",
    { class: "section about", "aria-labelledby": id("about") },
    h("h2", { id: id("about") }, t("sectionAbout")),
    h("p", { class: "about-tagline" }, t("aboutTagline")),
    h(
      "ul",
      { class: "links" },
      ...order.map((k) =>
        h("li", {}, h("a", { href: L[k].href, target: "_blank", rel: "noopener" }, L[k].label)),
      ),
    ),
    h(
      "p",
      { class: "credit" },
      t("aboutCredit"),
      " ",
      h("a", { href: MODEL.card, target: "_blank", rel: "noopener" }, t("aboutModelLink")),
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
      gpuRow,
      h("p", { class: "note" }, t("modelNote")),
    ),
    about,
    h("footer", { class: "foot num" }, `Koel ${deps.version}`),
  );

  drawModel(last);
  drawGpu({ status: "checking" });
  deps.settings.onChange(drawSettings);
  deps.model.onChange(drawModel);
  // Each part draws as soon as its own state is in; the WebGPU check can take a moment.
  await Promise.all([
    deps.settings.load().then(drawSettings),
    deps.model.load().then(drawModel),
    deps.webgpu().then(drawGpu),
  ]);
}
