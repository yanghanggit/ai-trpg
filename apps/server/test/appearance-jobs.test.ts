/**
 * 维护性外观重推：批量入口拆成 per-actor 作业，可并发、不占行动回合锁。
 *
 * 换装动作的即时外观仍由 action 回合同步完成，这里只验证维护入口。
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { APPEARANCE_QUEUE, enqueueAppearanceJobs } from "../src/game-ops/appearance-jobs";
import { cancelJob, createJobRegistry, listJobs, readJob } from "../src/game-ops/jobs";
import { DEVELOPER_USER } from "../src/identity";
import { JobStore } from "../src/jobs/store";
import { JobWorker } from "../src/jobs/worker";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { BlockingService } from "./blocking-service";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 只提交一个固定外观，calls 记录实际推理次数。 */
class AppearanceService implements ChatCompletionService {
  calls = 0;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({ appearance: "维护重推后的样子。" }),
        },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("appearance jobs", () => {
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

  it("批量重推按 actor 拆作业，并发跑完并写回外观", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观作业测试局",
      world: TEST_WORLD,
    });
    const jobs = await enqueueAppearanceJobs(handle.db, created.game.slug, [
      "守烬人",
      "缄默抄经人",
    ]);
    expect(jobs).toHaveLength(2);
    expect(jobs.every((job) => job.serializationKey?.startsWith("appearance:"))).toBe(true);

    const listed = await listJobs(handle.db, created.game.slug);
    expect(listed.filter((job) => job.kind === "turn.appearance")).toHaveLength(2);

    const service = new AppearanceService();
    const worker = new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service, inferenceService: service }),
      }),
      { queues: [APPEARANCE_QUEUE] },
    );
    await worker.runOnce();
    expect(service.calls).toBe(2);

    const state = await getGameState(handle.db, created.game.slug);
    const appearances = state.world.stages
      .flatMap((stage) => stage.actors)
      .filter((actor) => actor.name === "守烬人" || actor.name === "缄默抄经人")
      .map((actor) => actor.appearance.text);
    expect(appearances).toEqual(["维护重推后的样子。", "维护重推后的样子。"]);
  });

  it("执行中取消：中断模型调用，外观保持原样", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "外观作业取消局",
      world: TEST_WORLD,
    });
    const appearanceOf = async (): Promise<string | undefined> =>
      (await getGameState(handle.db, created.game.slug)).world.stages
        .flatMap((stage) => stage.actors)
        .find((actor) => actor.name === "守烬人")?.appearance.text;
    const before = await appearanceOf();

    const [job] = await enqueueAppearanceJobs(handle.db, created.game.slug, ["守烬人"]);
    if (job === undefined) {
      throw new Error("没有入队的外观作业");
    }
    const service = new BlockingService();
    const worker = new JobWorker(
      new JobStore(handle.db),
      createJobRegistry({
        db: () => handle.db,
        services: () => ({ service, inferenceService: service }),
      }),
      { queues: [APPEARANCE_QUEUE], cancelPollIntervalMs: 10 },
    );
    const running = worker.runOnce();
    await service.isStarted;

    await cancelJob(handle.db, created.game.slug, job.jobId);
    expect(await running).toBe(1);

    const view = await readJob(handle.db, created.game.slug, job.jobId);
    expect(view).toMatchObject({ status: "canceled", errorCode: "job_canceled" });
    expect(await appearanceOf()).toEqual(before);
  });
});
