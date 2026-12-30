import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { runMigrations } from "../src/db/migrate";
import { jobs } from "../src/db/schema";
import { enqueueJob } from "../src/jobs/enqueue";
import {
  JobCanceledError,
  JobFailedError,
  JobNotFoundError,
  JobTimeoutError,
  NonRetryableJobError,
} from "../src/jobs/errors";
import { defineJob, JobRegistry } from "../src/jobs/registry";
import { JobStore } from "../src/jobs/store";
import type { JobContext } from "../src/jobs/types";
import { waitForJob } from "../src/jobs/wait";
import { JobWorker } from "../src/jobs/worker";
import { silentLogger } from "../src/logging";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("JobWorker", () => {
  let handle: DatabaseHandle;
  let store: JobStore;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    store = new JobStore(handle.db);
  });

  beforeEach(async () => {
    await handle.db.delete(jobs);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  function makeWorker(registry: JobRegistry, options: { retryDelayMs?: () => number } = {}) {
    return new JobWorker(store, registry, {
      // 这个文件的作业都落在同一条队列里；不传就由注册表推，空注册表推不出东西。
      queues: ["jobs-worker-test"],
      staleAfterMs: 0,
      pollIntervalMs: 20,
      logger: silentLogger,
      ...(options.retryDelayMs ? { retryDelayMs: options.retryDelayMs } : {}),
    });
  }

  it("领取失败不退出常驻循环：下次轮询继续", async () => {
    const registry = new JobRegistry();
    // 前两次领取抛错（模拟数据库短暂不可用），之后恢复正常。
    let calls = 0;
    const flaky = {
      claimNext: async () => {
        calls += 1;
        if (calls <= 2) {
          throw new Error("数据库暂不可用");
        }
        return null;
      },
      reclaimStale: async () => [],
    } as unknown as JobStore;

    const worker = new JobWorker(flaky, registry, {
      staleAfterMs: 0,
      pollIntervalMs: 10,
      logger: silentLogger,
    });

    const loop = worker.start();
    await delay(120);
    expect(calls).toBeGreaterThan(2);
    await worker.stop();
    await expect(loop).resolves.toBeUndefined();
  });

  it("executes a registered job and stores its result", async () => {
    const registry = new JobRegistry();
    const contexts: JobContext[] = [];
    const echo = defineJob({
      name: "test.echo",
      queue: "jobs-worker-test",
      payload: z.object({ value: z.string() }),
      run: async ({ value }, context) => {
        contexts.push(context);
        return { echo: value };
      },
    });
    registry.register(echo);

    const queued = await enqueueJob(store, echo, { value: "hello" });
    const worker = makeWorker(registry);

    expect(await worker.runOnce()).toBe(1);
    const record = await store.getRecord(queued.jobId);
    expect(record).toMatchObject({
      status: "succeeded",
      attempts: 1,
      result: { echo: "hello" },
      error: null,
    });
    expect(contexts[0]).toMatchObject({
      jobId: queued.jobId,
      kind: "test.echo",
      attempt: 1,
      maxAttempts: 1,
    });
  });

  it("retries a failing job and then marks it failed", async () => {
    const registry = new JobRegistry();
    const failing = defineJob({
      name: "test.fail",
      queue: "jobs-worker-test",
      payload: z.object({}),
      run: () => {
        throw new Error("boom");
      },
      maxAttempts: 2,
    });
    registry.register(failing);

    const queued = await enqueueJob(store, failing, {});
    const worker = makeWorker(registry, { retryDelayMs: () => 0 });

    await worker.runOnce();
    expect(await store.getRecord(queued.jobId)).toMatchObject({
      status: "pending",
      attempts: 1,
      error: expect.stringContaining("boom"),
    });

    await worker.runOnce();
    expect(await store.getRecord(queued.jobId)).toMatchObject({
      status: "failed",
      attempts: 2,
      error: expect.stringContaining("boom"),
    });
  });

  it("does not retry NonRetryableJobError", async () => {
    const registry = new JobRegistry();
    const nonRetryable = defineJob({
      name: "test.non-retryable",
      queue: "jobs-worker-test",
      payload: z.object({}),
      run: () => {
        throw new NonRetryableJobError("stop");
      },
      maxAttempts: 5,
    });
    registry.register(nonRetryable);

    const queued = await enqueueJob(store, nonRetryable, {});
    await makeWorker(registry).runOnce();
    expect(await store.getRecord(queued.jobId)).toMatchObject({
      status: "failed",
      attempts: 1,
      error: expect.stringContaining("stop"),
    });
  });

  it("fails unregistered jobs and invalid payloads without retrying", async () => {
    const registry = new JobRegistry();
    const unknown = await store.enqueue({
      kind: "test.missing",
      payload: {},
      queue: "jobs-worker-test",
    });
    await makeWorker(registry).runOnce();
    expect(await store.getRecord(unknown.jobId)).toMatchObject({
      status: "failed",
      attempts: 1,
      error: expect.stringContaining("未注册"),
    });

    const echo = defineJob({
      name: "test.echo",
      queue: "jobs-worker-test",
      payload: z.object({ value: z.string() }),
      run: ({ value }) => value,
    });
    registry.register(echo);
    const invalid = await store.enqueue({
      kind: "test.echo",
      payload: { value: 1 },
      queue: "jobs-worker-test",
      maxAttempts: 3,
    });
    await makeWorker(registry).runOnce();
    expect(await store.getRecord(invalid.jobId)).toMatchObject({
      status: "failed",
      attempts: 1,
      error: expect.stringContaining("payload"),
    });
  });

  it("waits for success, failure, timeout and missing jobs", async () => {
    const registry = new JobRegistry();
    const echo = defineJob({
      name: "test.echo",
      queue: "jobs-worker-test",
      payload: z.object({ value: z.string() }),
      run: ({ value }) => value,
    });
    const failing = defineJob({
      name: "test.fail",
      queue: "jobs-worker-test",
      payload: z.object({}),
      run: () => {
        throw new Error("failed");
      },
    });
    registry.register(echo);
    registry.register(failing);

    const done = await enqueueJob(store, echo, { value: "ok" });
    await makeWorker(registry).runOnce();
    expect((await waitForJob(store, done.jobId)).status).toBe("succeeded");

    const failed = await enqueueJob(store, failing, {});
    await makeWorker(registry).runOnce();
    await expect(waitForJob(store, failed.jobId)).rejects.toBeInstanceOf(JobFailedError);

    const pending = await enqueueJob(store, echo, { value: "pending" });
    await expect(
      waitForJob(store, pending.jobId, { timeoutMs: 30, pollIntervalMs: 10 }),
    ).rejects.toBeInstanceOf(JobTimeoutError);

    await expect(waitForJob(store, "missing", { timeoutMs: 30 })).rejects.toBeInstanceOf(
      JobNotFoundError,
    );
  });

  it("并发执行时两个作业都能被取消", async () => {
    const started: string[] = [];
    const registry = new JobRegistry().register(
      defineJob({
        name: "test.block",
        queue: "jobs-worker-test",
        payload: z.object({}),
        run: async (_payload, context) => {
          started.push(context.jobId);
          try {
            // abort 会让等待立即抛。
            await delay(10_000, undefined, { signal: context.signal });
          } catch {
            throw new JobCanceledError("作业在执行中被取消");
          }
          return {};
        },
      }),
    );
    const worker = new JobWorker(store, registry, {
      concurrency: 2,
      pollIntervalMs: 20,
      cancelPollIntervalMs: 10,
      staleAfterMs: 0,
      logger: silentLogger,
    });
    const running = worker.start();
    const first = await store.enqueue({
      kind: "test.block",
      payload: {},
      queue: "jobs-worker-test",
    });
    const second = await store.enqueue({
      kind: "test.block",
      payload: {},
      queue: "jobs-worker-test",
    });

    // 两个都被领走再撤。
    for (let attempt = 0; attempt < 200 && started.length < 2; attempt += 1) {
      await delay(10);
    }
    expect(started.sort()).toEqual([first.jobId, second.jobId].sort());

    await store.requestCancel(first.jobId);
    await store.requestCancel(second.jobId);
    const [firstDone, secondDone] = await Promise.all([
      waitForJob(store, first.jobId, { timeoutMs: 5_000, pollIntervalMs: 10 }),
      waitForJob(store, second.jobId, { timeoutMs: 5_000, pollIntervalMs: 10 }),
    ]);
    expect(firstDone).toMatchObject({ status: "canceled", errorCode: "job_canceled" });
    expect(secondDone).toMatchObject({ status: "canceled", errorCode: "job_canceled" });

    await worker.stop();
    await running;
  });

  it("检查点直接问库：关掉轮询也能停在落账前", async () => {
    let releaseStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      releaseStarted = resolve;
    });
    let goReleased: () => void = () => {};
    const go = new Promise<void>((resolve) => {
      goReleased = resolve;
    });

    const registry = new JobRegistry().register(
      defineJob({
        name: "test.checkpoint",
        queue: "jobs-worker-test",
        payload: z.object({}),
        run: async (_payload, context) => {
          releaseStarted();
          await go;
          // 与回合作业同一步：关窗前自己问一次，不靠每秒轮询。
          await context.checkCancel();
          if (context.signal.aborted) {
            throw context.signal.reason;
          }
          return {};
        },
      }),
    );
    // 轮询关掉：只有检查点自己查库才可能停住。
    const worker = new JobWorker(store, registry, {
      pollIntervalMs: 20,
      cancelPollIntervalMs: 0,
      staleAfterMs: 0,
      logger: silentLogger,
    });
    const running = worker.start();
    const job = await store.enqueue({
      kind: "test.checkpoint",
      payload: {},
      queue: "jobs-worker-test",
    });
    await started;
    await store.requestCancel(job.jobId);
    goReleased();

    const done = await waitForJob(store, job.jobId, { timeoutMs: 5_000, pollIntervalMs: 10 });
    expect(done).toMatchObject({ status: "canceled", errorCode: "job_canceled" });

    await worker.stop();
    await running;
  });

  it("执行期间的续租是批量的心跳，租约不被误回收", async () => {
    const registry = new JobRegistry().register(
      defineJob({
        name: "test.slow",
        queue: "jobs-worker-test",
        payload: z.object({}),
        run: async () => {
          await delay(1_400);
          return {};
        },
      }),
    );
    const worker = new JobWorker(store, registry, {
      pollIntervalMs: 20,
      cancelPollIntervalMs: 0,
      // 续租间隔取 max(1s, staleAfterMs / 3)，所以这里 1 秒一次。
      staleAfterMs: 3_000,
      logger: silentLogger,
    });
    const job = await store.enqueue({ kind: "test.slow", payload: {}, queue: "jobs-worker-test" });
    const running = worker.start();

    for (let attempt = 0; attempt < 100; attempt += 1) {
      if ((await store.get(job.jobId))?.status === "running") {
        break;
      }
      await delay(10);
    }
    const before = (await store.getRecord(job.jobId))?.lockedAt;
    await delay(1_200);
    const after = (await store.getRecord(job.jobId))?.lockedAt;
    expect(before).toBeInstanceOf(Date);
    expect(after?.getTime() ?? 0).toBeGreaterThan(before?.getTime() ?? 0);

    await worker.stop();
    await running;
  });

  it("starts, executes, and stops cleanly", async () => {
    const registry = new JobRegistry();
    const echo = defineJob({
      name: "test.echo",
      queue: "jobs-worker-test",
      payload: z.object({ value: z.string() }),
      run: ({ value }) => value,
    });
    registry.register(echo);

    const queued = await enqueueJob(store, echo, { value: "loop" });
    const worker = makeWorker(registry);
    const started = worker.start();

    let status: string | undefined;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      status = (await store.get(queued.jobId))?.status;
      if (status === "succeeded") {
        break;
      }
      await delay(20);
    }
    expect(status).toBe("succeeded");

    await worker.stop();
    await started;
    expect(worker.running).toBe(0);
  });
});
