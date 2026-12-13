import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { runMigrations } from "../src/db/migrate";
import { jobs } from "../src/db/schema";
import { JobSerializationConflictError, JobStore } from "../src/jobs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("JobStore", () => {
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

  it("enqueues, reads and lists jobs", async () => {
    const snapshot = await store.enqueue({
      kind: "test.echo",
      payload: { value: "hello" },
      queue: "test-queue",
      serializationKey: "key-a",
      maxAttempts: 3,
    });

    expect(snapshot).toMatchObject({
      kind: "test.echo",
      queue: "test-queue",
      status: "pending",
      serializationKey: "key-a",
      attempts: 0,
      maxAttempts: 3,
      error: null,
    });

    expect(await store.get(snapshot.jobId)).toMatchObject({ jobId: snapshot.jobId });
    expect(await store.list({ queue: "test-queue" })).toHaveLength(1);
    expect(await store.list({ kind: "missing" })).toHaveLength(0);
    expect(await store.countByStatus()).toMatchObject({ pending: 1, running: 0 });
  });

  it("按局筛作业：gameId 落列，kind 可多选", async () => {
    const gameId = "11111111-1111-4111-8111-111111111111";
    const otherGame = "22222222-2222-4222-8222-222222222222";
    await store.enqueue({ kind: "test.turn", payload: {}, gameId, queue: "lane" });
    await store.enqueue({ kind: "test.stage", payload: {}, gameId, queue: "lane" });
    await store.enqueue({ kind: "test.story", payload: {}, gameId: otherGame, queue: "lane" });
    await store.enqueue({ kind: "test.housekeeping", payload: {}, queue: "lane" });

    const mine = await store.listRecords({ gameId });
    expect(mine.map((job) => job.kind).sort()).toEqual(["test.stage", "test.turn"]);
    expect(await store.listRecords({ gameId, kinds: ["test.stage"] })).toHaveLength(1);
    // 非局内作业不算任何一局的。
    expect(await store.listRecords({ gameId: "33333333-3333-4333-8333-333333333333" })).toEqual([]);
  });

  it("publishes progress as an update, not a second state", async () => {
    const queued = await store.enqueue({ kind: "test.echo", payload: {}, queue: "progress" });
    expect(queued.progress).toBeNull();

    const claimed = await store.claimNext({ queues: ["progress"], workerId: "worker-1" });
    expect(claimed?.jobId).toBe(queued.jobId);

    await store.setProgress(queued.jobId, "worker-1", { step: "planning" });
    expect((await store.get(queued.jobId))?.progress).toEqual({ step: "planning" });

    // 换一个 worker 写不动：进度跟租约绑在一起。
    expect(await store.setProgress(queued.jobId, "worker-2", { step: "applying" })).toBe(false);
    expect((await store.get(queued.jobId))?.progress).toEqual({ step: "planning" });
  });

  it("cancels only pending jobs and frees the serialization key", async () => {
    const first = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "serial",
      serializationKey: "turn:1",
    });

    const canceled = await store.requestCancel(first.jobId);
    expect(canceled).toMatchObject({
      outcome: "canceled",
      job: { jobId: first.jobId, status: "canceled", cancelRequested: true },
    });
    expect(canceled?.job.finishedAt).not.toBeNull();

    // 撤掉即终态：串行键释放，同一组可以立刻入队下一条。
    const second = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "serial",
      serializationKey: "turn:1",
    });
    expect(second.jobId).not.toBe(first.jobId);

    // 已经在跑的不当场撤：置标记，等 worker 在检查点停下。
    const claimed = await store.claimNext({ queues: ["serial"], workerId: "worker-1" });
    expect(claimed?.jobId).toBe(second.jobId);
    const requested = await store.requestCancel(second.jobId);
    expect(requested).toMatchObject({
      outcome: "requested",
      job: { status: "running", cancelRequested: true },
    });
    expect(await store.cancelRequestedMany([second.jobId, first.jobId])).toEqual(
      new Set([second.jobId, first.jobId]),
    );
    // 没请求过取消的行不出现。
    const untouched = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "serial",
      serializationKey: "turn:2",
    });
    expect(await store.cancelRequestedMany([first.jobId, second.jobId, untouched.jobId])).toEqual(
      new Set([first.jobId, second.jobId]),
    );
    expect(await store.markCanceled(second.jobId, "worker-1", "执行中被取消")).toBe(true);
    expect((await store.get(second.jobId))?.status).toBe("canceled");

    // 终态之后没有可撤的了。
    expect(await store.requestCancel(second.jobId)).toBeNull();
  });

  it("filters by serialization key and update time", async () => {
    const mine = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "grouped",
      serializationKey: "turn:a",
    });
    await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "grouped",
      serializationKey: "turn:b",
    });

    expect(await store.list({ serializationKey: "turn:a" })).toHaveLength(1);

    // 游标之后没有任何变更。
    const later = new Date(mine.updatedAt.getTime() + 1_000);
    expect(await store.list({ serializationKey: "turn:a", updatedSince: later })).toHaveLength(0);
    // 游标之前（含自己）能查到。
    const earlier = new Date(mine.updatedAt.getTime() - 1_000);
    expect(await store.list({ serializationKey: "turn:a", updatedSince: earlier })).toHaveLength(1);
  });

  it("enforces one active job per serialization key", async () => {
    const first = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "serial",
      serializationKey: "room:1",
    });

    await expect(
      store.enqueue({
        kind: "test.echo",
        payload: {},
        queue: "serial",
        serializationKey: "room:1",
      }),
    ).rejects.toMatchObject({
      name: "JobSerializationConflictError",
      existingJobId: first.jobId,
    });

    const claimed = await store.claimNext({ queues: ["serial"], workerId: "w1" });
    expect(claimed?.jobId).toBe(first.jobId);
    await store.complete(first.jobId, "w1", { ok: true });

    const next = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "serial",
      serializationKey: "room:1",
    });
    expect(next.jobId).not.toBe(first.jobId);
  });

  it("claims with FOR UPDATE SKIP LOCKED and guards the worker lease", async () => {
    const snapshot = await store.enqueue({ kind: "test.echo", payload: {}, queue: "claim" });
    const claimed = await store.claimNext({ queues: ["claim"], workerId: "w1" });

    expect(claimed).toMatchObject({
      jobId: snapshot.jobId,
      status: "running",
      attempts: 1,
      lockedBy: "w1",
    });
    expect(claimed?.startedAt).toBeInstanceOf(Date);
    expect(await store.claimNext({ queues: ["claim"], workerId: "w2" })).toBeNull();

    expect(await store.complete(snapshot.jobId, "w2", { wrong: true })).toBe(false);
    expect(await store.complete(snapshot.jobId, "w1", { ok: true })).toBe(true);
    expect(await store.get(snapshot.jobId)).toMatchObject({
      status: "succeeded",
      attempts: 1,
      error: null,
    });
  });

  it("retries with a future runAt and finally fails", async () => {
    const snapshot = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "retry",
      maxAttempts: 2,
    });
    await store.claimNext({ queues: ["retry"], workerId: "w1" });

    expect(await store.retry(snapshot.jobId, "w1", "boom", new Date(Date.now() + 60_000))).toBe(
      true,
    );
    expect(await store.get(snapshot.jobId)).toMatchObject({
      status: "pending",
      attempts: 1,
      error: "boom",
    });
    expect(await store.claimNext({ queues: ["retry"], workerId: "w1" })).toBeNull();

    const second = await store.claimNext({
      queues: ["retry"],
      workerId: "w1",
      now: new Date(Date.now() + 120_000),
    });
    expect(second?.attempts).toBe(2);
    expect(await store.fail(snapshot.jobId, "w1", "final")).toBe(true);
    expect(await store.get(snapshot.jobId)).toMatchObject({
      status: "failed",
      attempts: 2,
      error: "final",
    });
  });

  it("reclaims stale running jobs or fails exhausted ones", async () => {
    const retryable = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "stale",
      maxAttempts: 2,
    });
    await store.claimNext({ queues: ["stale"], workerId: "lost-worker" });

    const reclaimed = await store.reclaimStale(new Date(Date.now() + 1_000));
    expect(reclaimed).toEqual([retryable.jobId]);
    expect(await store.get(retryable.jobId)).toMatchObject({
      status: "pending",
      attempts: 1,
      error: expect.stringContaining("租约失效"),
    });

    const exhausted = await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "stale-exhausted",
      maxAttempts: 1,
    });
    await store.claimNext({ queues: ["stale-exhausted"], workerId: "lost-worker" });
    await store.reclaimStale(new Date(Date.now() + 1_000));
    expect(await store.get(exhausted.jobId)).toMatchObject({
      status: "failed",
      attempts: 1,
      error: expect.stringContaining("租约失效"),
    });
  });

  it("heartbeat renews the lease only for the owning worker", async () => {
    const snapshot = await store.enqueue({ kind: "test.echo", payload: {}, queue: "heartbeat" });
    await store.claimNext({ queues: ["heartbeat"], workerId: "w1" });
    const pending = await store.enqueue({ kind: "test.echo", payload: {}, queue: "heartbeat-2" });

    // 一次续一批：不属于自己的、还没领到的都不在返回里。
    expect(await store.heartbeatMany([snapshot.jobId, pending.jobId], "w2")).toEqual(new Set());
    expect(await store.heartbeatMany([snapshot.jobId, pending.jobId], "w1")).toEqual(
      new Set([snapshot.jobId]),
    );
  });

  it("surfaces serialization conflicts as a typed error", async () => {
    await store.enqueue({
      kind: "test.echo",
      payload: {},
      queue: "conflict",
      serializationKey: "same",
    });
    await expect(
      store.enqueue({
        kind: "test.echo",
        payload: {},
        queue: "conflict",
        serializationKey: "same",
      }),
    ).rejects.toBeInstanceOf(JobSerializationConflictError);
  });
});
