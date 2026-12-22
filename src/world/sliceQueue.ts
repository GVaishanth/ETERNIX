/*
 * Sliced background work. A build that is too long for one frame is written as a generator that yields between its units
 * of work. The queue runs the tasks in order and spends at most FRAME_BUDGET_MS per animation frame on them, so a frame is
 * never blocked by a whole chunk. Tasks with the same key are queued once. High-priority tasks run before low-priority
 * ones, so a chunk's roads (needed to finish streaming it) are never held behind its terrain.
 *
 * Pure: no Three.js and no React. Without requestAnimationFrame (tests, Node), the pump runs on a timer.
 */

/** Time the queue may spend in one frame, milliseconds. A unit of work that overruns it still finishes. */
export const FRAME_BUDGET_MS = 4;

export type SliceSteps = Generator<void, void, void>;
export type SlicePriority = 'high' | 'low';

interface Task {
  readonly key: string;
  readonly steps: SliceSteps;
}

const high: Task[] = [];
const low: Task[] = [];
let scheduled = false;

function hasKey(key: string): boolean {
  return high.some((task) => task.key === key) || low.some((task) => task.key === key);
}

/** Queues a task. Returns false, and queues nothing, when a task with the same key is already queued. */
export function enqueueSlices(key: string, steps: SliceSteps, priority: SlicePriority = 'high'): boolean {
  if (hasKey(key)) return false;
  (priority === 'high' ? high : low).push({ key, steps });
  schedule();
  return true;
}

/** Removes a queued task that has not finished. Its generator is simply never resumed. */
export function cancelSlices(key: string): void {
  for (const queue of [high, low]) {
    const index = queue.findIndex((task) => task.key === key);
    if (index >= 0) queue.splice(index, 1);
  }
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    pump();
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 0);
}

function nextTask(): Task | undefined {
  return high[0] ?? low[0];
}

function removeTask(task: Task): void {
  const index = high.indexOf(task);
  if (index >= 0) high.splice(index, 1);
  else low.splice(low.indexOf(task), 1);
}

function pump(): void {
  const start = performance.now();
  let task = nextTask();
  while (task !== undefined) {
    let step = task.steps.next();
    while (!step.done && performance.now() - start < FRAME_BUDGET_MS) step = task.steps.next();
    if (!step.done) break;
    removeTask(task);
    if (performance.now() - start >= FRAME_BUDGET_MS) break;
    task = nextTask();
  }
  if (high.length + low.length > 0) schedule();
}

/** Runs a task to its end at once. For callers that need the result now, such as tests and the synchronous builds. */
export function runSlicesToEnd(steps: SliceSteps): void {
  let step = steps.next();
  while (!step.done) step = steps.next();
}
