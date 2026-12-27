/**
 * 排查作业：探针与压缩入队后由 worker 跑，请求里不推理。
 *
 * 探针只读；压缩写记忆——两条都只验「作业行拿到什么、请求里没跑模型」。
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import {
  COMPACT_JOB,
  COMPACT_QUEUE,
  enqueueCompactJob,
  enqueueProbeJob,
  PROBE_JOB,
  PROBE_QUEUE,
} from "../src/game-ops/inspect-jobs";
import { createJobRegistry, listJobs, readJob } from "../src/game-ops/jobs";
import { DEVELOPER_USER } from "../src/identity";
import { JobStore } from "../src/jobs/store";
import { JobWorker } from "../src/jobs/worker";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 探针一问一答，压缩回一段固定摘要。 */
class InspectService implements ChatCompletionService {
  calls = 0;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    const isProbe = (request.tools ?? []).length === 0;
    return new ChatCompletionResult({
      request,
      aiMessage: {
        type: "ai",
        content: isProbe ? "我在灰烬门廊。" : "压缩摘要：守门人记得有人来过。",
        ...(isProbe ? {} : { metadata: { contextUsageRatio: 0.01 } }),
      },
      finishReason: "stop",
    });
  }
}

describe.skipIf(!testDatabaseUrl)("inspect jobs", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  function workerFor(service: ChatCompletionService, queues: string[]): JobWorker {
    return new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service, inferenceService: service }),
      }),
      { queues },
    );
  }

  it("探针入队后由 worker 跑：结果在作业行，世界不动", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "探针作业测试局",
      world: TEST_WORLD,
    });
    const before = await getGameState(handle.db, created.game.slug);

    // 入队即返回：请求里没有推理。
    const service = new InspectService();
    const job = await enqueueProbeJob(handle.db, created.game.id, {
      message: "你在哪？",
      owner: { owner: "actor", name: "守烬人" },
    });
    expect(job).toMatchObject({ kind: PROBE_JOB, status: "pending" });
    expect(service.calls).toBe(0);

    expect(await workerFor(service, [PROBE_QUEUE]).runOnce()).toBe(1);
    const view = await readJob(handle.db, created.game.slug, job.jobId);
    expect(view?.result).toMatchObject({
      ok: true,
      probe: { targetType: "actor", targetName: "守烬人", answer: "我在灰烬门廊。" },
    });

    const after = await getGameState(handle.db, created.game.slug);
    expect(after.game.version).toBe(before.game.version);
    expect(after.messages).toEqual(before.messages);
  });

  it("压缩入队后由 worker 跑：只回读数，摘要不进作业行", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "压缩作业测试局",
      world: TEST_WORLD,
    });

    const service = new InspectService();
    const job = await enqueueCompactJob(handle.db, created.game.id, {
      owner: "actor",
      name: "守烬人",
    });
    expect(job).toMatchObject({ kind: COMPACT_JOB, status: "pending" });
    expect(service.calls).toBe(0);

    expect(await workerFor(service, [COMPACT_QUEUE]).runOnce()).toBe(1);
    const view = await readJob(handle.db, created.game.slug, job.jobId);
    const compacted = (view?.result as { compacted?: Record<string, unknown>[] } | null)?.compacted;
    expect(compacted).toHaveLength(1);
    expect(compacted?.[0]).toMatchObject({
      ownerType: "actor",
      ownerName: "守烬人",
      skipped: false,
      afterMessages: expect.any(Number),
    });
    expect(compacted?.[0]).not.toHaveProperty("summary");
  });

  it("同一局的压缩已经在跑时不再入队", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "压缩串行测试局",
      world: TEST_WORLD,
    });
    const query = { owner: "actor" as const, name: "守烬人" };
    await enqueueCompactJob(handle.db, created.game.id, query);
    await expect(enqueueCompactJob(handle.db, created.game.id, query)).rejects.toMatchObject({
      code: "invalid_state",
    });
    const jobs = await listJobs(handle.db, created.game.slug);
    expect(jobs.filter((job) => job.kind === COMPACT_JOB)).toHaveLength(1);
  });
});
