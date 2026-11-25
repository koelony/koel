import { createQueue } from "../shared/queue";

export type QueuedWork<T> = {
  result: Promise<T>;
  /** Zero is active, otherwise this is the position among waiting jobs. */
  subscribe: (listener: (position: number) => void) => () => void;
};

export function createTranscriptionQueue() {
  const enqueue = createQueue();
  const jobs: Array<(position: number) => void> = [];

  return function queue<T>(task: () => Promise<T>): QueuedWork<T> {
    const listeners = new Set<(position: number) => void>();
    let position = jobs.length;
    jobs.push((next) => {
      position = next;
      for (const listener of listeners) listener(next);
    });
    const result = enqueue(async () => {
      try {
        return await task();
      } finally {
        jobs.shift();
        jobs.forEach((notify, index) => {
          notify(index);
        });
      }
    });
    return {
      result,
      subscribe(listener) {
        listeners.add(listener);
        listener(position);
        return () => listeners.delete(listener);
      },
    };
  };
}
