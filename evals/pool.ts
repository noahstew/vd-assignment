/**
 * Runs `task` over every item with at most `limit` running at once. Results come back in input
 * order whatever order the tasks finish in, so a parallel eval run saves the same file as a sequential one.
 */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`Concurrency must be a positive integer, got ${limit}`);
  const results: R[] = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** EVAL_CONCURRENCY as a positive integer, defaulting to 3 to stay under Together's free-tier rate limits. */
export function parseConcurrency(raw: string | undefined, fallback = 3): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`EVAL_CONCURRENCY must be a positive integer, got "${raw}"`);
  return value;
}
