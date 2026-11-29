import type { ChildProcess } from 'node:child_process';

const activeWorkers = new Set<ChildProcess>();

export function trackWorker(worker: ChildProcess): void {
  activeWorkers.add(worker);
  worker.once('exit', () => activeWorkers.delete(worker));
}

export function stopWorkers(): number {
  const count = activeWorkers.size;
  for (const worker of activeWorkers) worker.kill();
  return count;
}
