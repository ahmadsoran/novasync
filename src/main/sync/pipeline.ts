import type { SyncResource } from '@shared/types';
import { abortError, throwIfAborted, type PackedWrite } from '../adapters/types';

/** Rows per target write. Large enough for COPY / LOAD DATA, small enough for RAM. */
export const WRITE_BATCH = 5_000;

/** Max in-flight write batches. Producer blocks when the queue is full. */
export const QUEUE_DEPTH = 2;

type Row = Record<string, unknown>;

/**
 * True when introspection says this table is smaller than one write batch.
 * Unknown counts are treated as large so we stream instead of buffering.
 *
 * @param resource - Table with optional `rows` estimate.
 * @param batchSize - Small-table cutoff; defaults to {@link WRITE_BATCH}.
 * @returns Whether the table should enter the cross-table pack.
 */
export function isSmallTable(resource: { rows?: number }, batchSize = WRITE_BATCH): boolean {
  const n = resource.rows;
  if (n == null || n < 0) return false;
  return n < batchSize;
}

/**
 * Buffers small-table row groups until they sum to one write batch.
 */
export class TablePack {
  private groups: PackedWrite[] = [];
  private count = 0;

  /**
   * Rows currently buffered and not yet flushed.
   */
  get size(): number {
    return this.count;
  }

  /**
   * Appends one table's rows. When the pack reaches `batchSize`, returns every
   * buffered group (including this one) and clears; otherwise returns null.
   *
   * @param resource - Table these rows belong to.
   * @param rows - Rows already read from that table.
   * @param batchSize - Flush threshold; defaults to {@link WRITE_BATCH}.
   * @returns Groups to write, or `null` when still accumulating.
   */
  push(resource: SyncResource, rows: Row[], batchSize = WRITE_BATCH): PackedWrite[] | null {
    if (!rows.length) return this.count >= batchSize ? this.take() : null;
    this.groups.push({ resource, rows });
    this.count += rows.length;
    if (this.count >= batchSize) return this.take();
    return null;
  }

  /**
   * Removes and returns every buffered group.
   *
   * @returns Packed writes; empty when nothing is buffered.
   */
  take(): PackedWrite[] {
    const out = this.groups;
    this.groups = [];
    this.count = 0;
    return out;
  }
}

/**
 * Reads up to `limit` rows. If the source has more, returns the rest iterator
 * so a misclassified "small" table can switch to chunked writes.
 *
 * @param source - Row iterable.
 * @param limit - Max rows to buffer (one write batch).
 * @returns Buffered rows plus leftover iterator when the table is actually large.
 */
export async function collectUpTo(
  source: AsyncIterable<Row>,
  limit: number,
): Promise<{ rows: Row[]; rest: AsyncIterable<Row> | null }> {
  const iterator = source[Symbol.asyncIterator]();
  const rows: Row[] = [];
  while (rows.length < limit) {
    const next = await iterator.next();
    if (next.done) return { rows, rest: null };
    rows.push(next.value);
  }
  const peek = await iterator.next();
  if (peek.done) return { rows, rest: null };
  return { rows, rest: prependRows([peek.value], iterator) };
}

/**
 * Copies an async row stream into `writeBatch` using a bounded in-memory queue
 * so source reads and target writes overlap without holding the table in RAM.
 *
 * @param args.source - Row iterator (already mapped).
 * @param args.writeBatch - Target bulk write for one batch.
 * @param args.onProgress - Called after each successful write with total copied.
 * @param args.signal - Optional cancel signal.
 * @param args.batchSize - Rows per write; defaults to {@link WRITE_BATCH}.
 * @param args.queueDepth - Max queued batches; defaults to {@link QUEUE_DEPTH}.
 * @returns Total rows handed to `writeBatch`.
 * @throws AbortError when the job is cancelled; also rethrows writer/reader errors.
 */
export async function runCopyPipeline(args: {
  source: AsyncIterable<Row>;
  writeBatch: (rows: Row[]) => Promise<unknown>;
  onProgress?: (copied: number) => void;
  signal?: AbortSignal;
  batchSize?: number;
  queueDepth?: number;
}): Promise<number> {
  const batchSize = args.batchSize ?? WRITE_BATCH;
  const queue = new BoundedQueue<Row[]>(args.queueDepth ?? QUEUE_DEPTH);
  let copied = 0;

  const onAbort = () => queue.fail(abortError());
  args.signal?.addEventListener('abort', onAbort, { once: true });

  const produce = async () => {
    let batch: Row[] = [];
    for await (const row of args.source) {
      throwIfAborted(args.signal);
      batch.push(row);
      if (batch.length >= batchSize) {
        await queue.enqueue(batch);
        batch = [];
      }
    }
    if (batch.length) await queue.enqueue(batch);
    queue.close();
  };

  const consume = async () => {
    while (true) {
      const batch = await queue.dequeue();
      if (!batch) break;
      throwIfAborted(args.signal);
      await args.writeBatch(batch);
      copied += batch.length;
      args.onProgress?.(copied);
    }
  };

  let firstError: unknown;
  /**
   * Runs producer or consumer and records the first failure so Promise.all
   * does not leave a second rejection unhandled.
   *
   * @param fn - Producer or consumer.
   */
  const runSide = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      if (!firstError) firstError = err;
      queue.fail(err);
    }
  };

  try {
    await Promise.all([runSide(produce), runSide(consume)]);
    if (firstError) throw firstError;
    return copied;
  } finally {
    args.signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Yields peeked rows first, then the rest of an already-started iterator.
 *
 * @param head - Rows already pulled for schema inference.
 * @param rest - Remaining source iterator.
 * @returns Combined async iterable.
 */
export async function* prependRows<T>(head: T[], rest: AsyncIterator<T>): AsyncGenerator<T> {
  for (const row of head) yield row;
  while (true) {
    const next = await rest.next();
    if (next.done) return;
    yield next.value;
  }
}

/**
 * Bounded async queue. Producer waits when `max` items are pending so memory
 * stays capped at `queueDepth * batchSize` rows.
 */
class BoundedQueue<T> {
  private readonly items: T[] = [];
  private closed = false;
  private error: unknown;
  private readonly spaceWaiters: Array<() => void> = [];
  private readonly itemWaiters: Array<{
    resolve: (item: T | undefined) => void;
    reject: (err: unknown) => void;
  }> = [];

  /**
   * @param max - Maximum buffered items before enqueue blocks.
   */
  constructor(private readonly max: number) {}

  /**
   * Adds an item, waiting while the buffer is full.
   *
   * @param item - Batch to enqueue.
   * @returns Resolves when the item is accepted.
   * @throws The producer/consumer failure if the queue was failed.
   */
  async enqueue(item: T): Promise<void> {
    this.throwIfFailed();
    if (this.closed) throw new Error('queue already closed');
    while (this.items.length >= this.max && !this.closed) {
      this.throwIfFailed();
      await new Promise<void>((resolve, reject) => {
        this.spaceWaiters.push(() => {
          if (this.error) reject(this.error);
          else resolve();
        });
      });
    }
    this.throwIfFailed();
    if (this.closed) return;
    const waiter = this.itemWaiters.shift();
    if (waiter) {
      waiter.resolve(item);
      return;
    }
    this.items.push(item);
  }

  /**
   * Takes the next item, or `undefined` after a clean close.
   *
   * @returns Next item, or `undefined` when the producer finished.
   * @throws The producer/consumer failure if the queue was failed.
   */
  async dequeue(): Promise<T | undefined> {
    this.throwIfFailed();
    if (this.items.length > 0) {
      const item = this.items.shift()!;
      this.spaceWaiters.shift()?.();
      return item;
    }
    if (this.closed) return undefined;
    return new Promise<T | undefined>((resolve, reject) => {
      this.itemWaiters.push({ resolve, reject });
    });
  }

  /**
   * Marks the producer as finished. Remaining items can still be dequeued.
   */
  close(): void {
    this.closed = true;
    for (const waiter of this.itemWaiters.splice(0)) waiter.resolve(undefined);
    for (const waiter of this.spaceWaiters.splice(0)) waiter();
  }

  /**
   * Fails every waiter so both sides unwind on the first error.
   *
   * @param err - Producer or consumer error.
   */
  fail(err: unknown): void {
    if (this.error) return;
    this.error = err;
    this.closed = true;
    for (const waiter of this.itemWaiters.splice(0)) waiter.reject(err);
    for (const waiter of this.spaceWaiters.splice(0)) waiter();
  }

  /**
   * Re-throws a stored failure so later enqueue/dequeue calls die quickly.
   *
   * @throws The stored error when the queue has failed.
   */
  private throwIfFailed(): void {
    if (this.error) throw this.error;
  }
}
