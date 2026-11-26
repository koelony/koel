export const DEV_LOG_HOST = "127.0.0.1";
export const DEV_LOG_PORT = 43127;
export const DEV_LOG_PATH = "/koel-debug";

const contexts = ["background", "offscreen", "popup", "whatsapp"] as const;
type Context = (typeof contexts)[number];

type DevEntry = {
  context: Context;
  event: string;
  detail?: string;
  frames?: string[];
};

/** Only explicit diagnostics are forwarded. Keep URLs, local paths and long data out of the log. */
function redact(detail: string): string {
  return detail
    .slice(0, 4096)
    .replace(/(?:[a-z][a-z0-9+.-]*:\/\/|blob:|data:)[^\s"'<>]+/gi, "[URL]")
    .replace(/(?:[A-Z]:\\|\/(?:Users|home|private|var|tmp)\/)[^\s"'<>]+/gi, "[path]")
    .replace(/[^\s]{48,}|\b\d{8,}\b/g, "[redacted]")
    .replace(/\s+/g, " ")
    .slice(0, 800);
}

export function parseDevEntry(value: unknown): DevEntry | undefined {
  if (!value || typeof value !== "object") return;
  const { context, event, detail, frames } = value as Partial<DevEntry>;
  if (
    !context ||
    !contexts.includes(context) ||
    typeof event !== "string" ||
    !/^[a-z][a-z0-9:-]{0,63}$/.test(event)
  )
    return;
  return {
    context,
    event,
    ...(typeof detail === "string" && detail ? { detail: redact(detail) } : {}),
    ...(Array.isArray(frames)
      ? {
          frames: frames
            .slice(0, 6)
            .filter(
              (frame): frame is string =>
                typeof frame === "string" &&
                /^(?:assets\/|content\/)?[\w.-]+\.js:\d{1,8}:\d{1,8}$/.test(frame),
            ),
        }
      : {}),
  };
}

function makeEntry(context: Context, event: string, error?: unknown): DevEntry {
  if (error instanceof Error || error instanceof DOMException) {
    // Strip the extension ID and preserve only extension bundle locations from the stack.
    const frames = [
      ...(error.stack ?? "").matchAll(
        /chrome-extension:\/\/[a-p]{32}\/((?:assets\/|content\/)?[\w.-]+\.js:\d+:\d+)/g,
      ),
    ]
      .slice(0, 6)
      .map((match) => match[1]);
    return { context, event, detail: redact(`${error.name}: ${error.message}`), frames };
  }
  return { context, event, ...(typeof error === "string" ? { detail: redact(error) } : {}) };
}

/** Content scripts and extension pages report through the service worker. */
export async function reportDevError(context: Context, event: string, error?: unknown) {
  try {
    await chrome.runtime.sendMessage({
      type: "koel:dev-error",
      target: "debug",
      entry: makeEntry(context, event, error),
    });
  } catch {
    // The extension may have been reloaded under an open tab.
  }
}

/** Use only in extension-owned globals. The WhatsApp page has its own errors. */
export function watchDevErrors(
  target: EventTarget,
  record: (event: string, error: unknown) => void,
): void {
  target.addEventListener("error", (event) => {
    if (event instanceof ErrorEvent) record("uncaught-error", event.error ?? event.message);
  });
  target.addEventListener("unhandledrejection", (event) => {
    if (event instanceof PromiseRejectionEvent) record("unhandled-rejection", event.reason);
  });
}

export async function postDevEntry(entry: DevEntry): Promise<void> {
  try {
    await fetch(`http://${DEV_LOG_HOST}:${DEV_LOG_PORT}${DEV_LOG_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // The collector is optional. The extension keeps running and console output stays available.
  }
}

export function postBackgroundError(event: string, error?: unknown): Promise<void> {
  return postDevEntry(makeEntry("background", event, error));
}
