import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { findVoiceMessages } from "../src/content/whatsapp-dom";

const REAL = readFileSync(join(import.meta.dir, "fixtures/whatsapp-voice-message.html"), "utf8");
const never = () => false;

function dom(html: string): ParentNode {
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document as unknown as ParentNode;
}

test("finds exactly the one voice message in the real markup", () => {
  const found = findVoiceMessages(dom(REAL), never);
  expect(found).toHaveLength(1);
  const [{ message, button, player }] = found;
  expect(message.getAttribute("data-testid")).toBe("msg-container");
  // The play button, by its icon; not the speed button ("1×"), which has no icon.
  expect(button.querySelector("svg > title")?.textContent).toBe("ic-play-arrow-filled");
  expect(button.textContent).not.toContain("1×");
  // The widget goes after the row that holds both the button and the slider.
  expect(player.contains(button)).toBe(true);
  expect(player.querySelector('[role="slider"]')).not.toBeNull();
});

test("still finds it while playing (pause icon)", () => {
  const playing = REAL.replace(
    "<title>ic-play-arrow-filled</title>",
    "<title>ic-pause-filled</title>",
  );
  expect(findVoiceMessages(dom(playing), never)).toHaveLength(1);
});

test("skips messages already done, and play buttons with no slider (videos)", () => {
  expect(findVoiceMessages(dom(REAL), () => true)).toHaveLength(0);
  const video = REAL.replace(/role="slider"/, 'role="presentation"');
  expect(findVoiceMessages(dom(video), never)).toHaveLength(0);
});

test("ignores the voice-note badge and other icons outside buttons", () => {
  const noPlay = REAL.replace("<title>ic-play-arrow-filled</title>", "<title>ic-download</title>");
  expect(findVoiceMessages(dom(noPlay), never)).toHaveLength(0);
});

test("the older span[data-icon] markup still works", () => {
  const legacy = `<div data-id="x"><div><button><span data-icon="ptt-play"></span></button>
    <div role="slider"></div></div></div>`;
  expect(findVoiceMessages(dom(legacy), never)).toHaveLength(1);
});
