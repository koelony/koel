import { expect, test } from "bun:test";
import { actionSpot, type Box, intersects } from "../src/content/placement";

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

// Real WhatsApp (Sennett's retest): a 280 px bubble, "0:10" at the left of the duration line and
// the timestamp "14:39" at the right of the same line.
const bubble = box(0, 0, 280, 70);
const duration = box(50, 48, 24, 15);
const meta = box(236, 48, 30, 15);

test("the action goes right after the duration, clear of the timestamp and the duration", () => {
  const spot = actionSpot(duration, { width: 64, height: 15 }, meta, bubble);
  expect(spot).not.toBeNull();
  if (!spot) return;
  expect(spot.left).toBeGreaterThan(duration.right);
  expect(intersects(spot, meta)).toBe(false);
  expect(intersects(spot, duration)).toBe(false);
});

test("no room before the timestamp: no spot on the line (it goes below the row)", () => {
  // A long label ("Transcribing…") in a narrow bubble would reach the timestamp.
  expect(actionSpot(duration, { width: 150, height: 15 }, meta, bubble)).toBeNull();
});

test("past the bubble's edge: no spot", () => {
  expect(actionSpot(duration, { width: 64, height: 15 }, null, box(0, 0, 120, 70))).toBeNull();
});

test("a timestamp on another line does not get in the way", () => {
  const below = box(236, 80, 30, 15);
  expect(actionSpot(duration, { width: 64, height: 15 }, below, bubble)).not.toBeNull();
});
