import { Image } from "expo-image";

type Policy = "disk" | "memory-disk";
type Job = {
  key: string;
  url: string;
  policy: Policy;
  limit: number;
  consumers: Set<AbortSignal>;
  promise: Promise<boolean>;
  resolve: (ok: boolean) => void;
};
const pending = new Map<string, Job>();
const queue: Job[] = [];
const maxBatch = 8;
// Track queued caps so each batch costs at most eight checks, even for a full catalog.
const queuedLimits = new Uint32Array(maxBatch + 1);
let running = false;

async function drain() {
  if (running) return;
  running = true;
  try {
    let head = 0;
    while (head < queue.length) {
      const first = queue[head]!;
      let limit = 1;
      while (limit < maxBatch && !queuedLimits[limit]) limit++;
      const batch: Job[] = [];
      while (head < queue.length && batch.length < limit && queue[head]!.policy === first.policy) {
        const job = queue[head++]!;
        queuedLimits[job.limit]!--;
        job.limit = 0; // Already dispatched. A new subscriber can share this request.
        if ([...job.consumers].every((signal) => signal.aborted)) {
          pending.delete(job.key);
          job.resolve(false);
        } else batch.push(job);
      }
      if (head >= 1024 && head * 2 >= queue.length) {
        queue.splice(0, head);
        head = 0;
      }
      if (!batch.length) continue;
      let ok = false;
      try {
        ok = await Image.prefetch(
          batch.map((job) => job.url),
          { cachePolicy: first.policy }
        );
      } catch {
        // Failures are returned to subscribers; a later call may retry the URL.
      }
      for (const job of batch) {
        pending.delete(job.key);
        job.resolve(ok);
      }
    }
  } finally {
    queue.length = 0;
    running = false;
  }
}

/** Shared bounded queue; deduplicates overlapping requests across mounted lists. */
export function prefetchImages(
  urls: string[],
  policy: Policy,
  concurrency: number,
  signal: AbortSignal
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const limit = Number.isFinite(concurrency)
    ? Math.min(maxBatch, Math.max(1, Math.floor(concurrency)))
    : maxBatch;
  const jobs = urls.map((url) => {
    const key = `${policy}:${url}`;
    let job = pending.get(key);
    if (!job) {
      let resolve!: Job["resolve"];
      const promise = new Promise<boolean>((done) => {
        resolve = done;
      });
      job = { key, url, policy, limit, consumers: new Set(), promise, resolve };
      pending.set(key, job);
      queue.push(job);
      queuedLimits[limit]!++;
    } else if (limit < job.limit) {
      queuedLimits[job.limit]!--;
      job.limit = limit;
      queuedLimits[limit]!++;
    }
    job.consumers.add(signal);
    return job.promise;
  });
  void drain();
  return Promise.all(jobs).then((results) => results.every(Boolean));
}
