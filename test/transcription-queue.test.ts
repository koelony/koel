import { expect, test } from "bun:test";
import { createTranscriptionQueue } from "../src/content/transcription-queue";

test("jobs run in click order and waiting positions advance after success or failure", async () => {
  const queue = createTranscriptionQueue();
  let finishFirst!: () => void;
  const firstResult = new Promise<void>((resolve) => {
    finishFirst = resolve;
  });
  const started: string[] = [];
  const first = queue(async () => {
    started.push("A");
    await firstResult;
  });
  const second = queue(async () => {
    started.push("B");
    throw new Error("could not decode");
  });
  const third = queue(async () => {
    started.push("C");
    return "done";
  });
  const secondPositions: number[] = [];
  const thirdPositions: number[] = [];
  second.subscribe((position) => secondPositions.push(position));
  third.subscribe((position) => thirdPositions.push(position));
  const secondFailure = second.result.catch((error: Error) => error);

  await Promise.resolve();
  expect(started).toEqual(["A"]);
  expect(secondPositions).toEqual([1]);
  expect(thirdPositions).toEqual([2]);
  finishFirst();

  await first.result;
  expect(await secondFailure).toEqual(new Error("could not decode"));
  expect(await third.result).toBe("done");
  expect(started).toEqual(["A", "B", "C"]);
  expect(secondPositions).toEqual([1, 0]);
  expect(thirdPositions).toEqual([2, 1, 0]);
});
