/**
 * FIFO 并发信号量（provider 无关）。
 *
 * 等待期间 abort 立即摘队且不占槽；释放幂等，可在 `finally` 调用。
 */

type Waiter = {
  signal: AbortSignal | undefined;
  resolve: (release: () => void) => void;
  reject: (reason: unknown) => void;
  cleanup: () => void;
};

function abortReasonOf(signal: AbortSignal): unknown {
  return signal.reason ?? new Error("请求已取消");
}

export class ConcurrencyLimiter {
  readonly limit: number;
  private activeCount = 0;
  private readonly queue: Waiter[] = [];

  constructor(limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError("并发上限必须为 >= 1 的整数");
    }
    this.limit = limit;
  }

  get active(): number {
    return this.activeCount;
  }

  get waiting(): number {
    return this.queue.length;
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw abortReasonOf(signal);
    }
    if (this.activeCount < this.limit && this.queue.length === 0) {
      this.activeCount += 1;
      return this.releaseFn();
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        signal,
        resolve,
        reject,
        cleanup: () => signal?.removeEventListener("abort", onAbort),
      };
      const onAbort = (): void => {
        const index = this.queue.indexOf(waiter);
        if (index !== -1) {
          this.queue.splice(index, 1);
        }
        waiter.cleanup();
        reject(abortReasonOf(signal as AbortSignal));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.queue.push(waiter);
    });
  }

  private releaseFn(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.activeCount -= 1;
      this.dispatch();
    };
  }

  private dispatch(): void {
    while (this.activeCount < this.limit && this.queue.length > 0) {
      const waiter = this.queue.shift() as Waiter;
      waiter.cleanup();
      if (waiter.signal?.aborted) {
        waiter.reject(abortReasonOf(waiter.signal));
        continue;
      }
      this.activeCount += 1;
      waiter.resolve(this.releaseFn());
    }
  }
}
