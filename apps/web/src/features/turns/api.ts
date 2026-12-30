import { unwrap } from "@ai-trpg/api-client/errors";
import type { Job } from "@ai-trpg/api-client/job";
import type { EmptyOutcome, TurnRequest } from "@ai-trpg/api-client/orchestration";
import { waitForJob } from "@ai-trpg/api-client/orchestration";
import { api } from "../../api/client";

function versionOf(expectedVersion: number | undefined): { expectedVersion?: number } {
  return expectedVersion === undefined ? {} : { expectedVersion };
}

/**
 * 入队一个回合；返回作业本身，执行在服务端之外。
 *
 * 入队成功不代表回合发生过——结果只认作业终态，所以这里只回作业，不回世界状态。
 */
export async function enqueueTurn(game: string, request: TurnRequest): Promise<Job> {
  switch (request.kind) {
    case "agent":
      return unwrap(
        await api.POST("/api/v1/games/{game}/actors/{actor}/turns", {
          params: { path: { game, actor: request.actor } },
          body: versionOf(request.expectedVersion),
        }),
      ).job;
    case "player": {
      // 玩家主流程走三步：建 plan（等规划就绪）→ 读 plan → 执行 plan。
      const created = unwrap(
        await api.POST("/api/v1/games/{game}/plans", {
          params: { path: { game } },
          body: {
            kind: "actor",
            actor: request.actor,
            control: "player",
            ...request.turn,
            ...versionOf(request.expectedVersion),
          },
        }),
      );
      await waitForJob(created.job, (jobId) => fetchTurnJob(game, jobId));
      const fetched = unwrap(
        await api.GET("/api/v1/games/{game}/plans/{plan}", {
          params: { path: { game, plan: created.plan.id } },
        }),
      );
      return unwrap(
        await api.POST("/api/v1/games/{game}/plans/{plan}/execute", {
          params: { path: { game, plan: fetched.plan.id } },
          body: versionOf(request.expectedVersion),
        }),
      ).job;
    }
    case "stage":
      return unwrap(
        await api.POST("/api/v1/games/{game}/turns/stage", {
          params: { path: { game } },
          body: { stage: request.stage, ...versionOf(request.expectedVersion) },
        }),
      ).job;
    case "world":
      return unwrap(
        await api.POST("/api/v1/games/{game}/turns/world", {
          params: { path: { game } },
          body: versionOf(request.expectedVersion),
        }),
      ).job;
  }
}

/** 读一条作业；轮询用的就是它。 */
export async function fetchTurnJob(game: string, jobId: string): Promise<Job> {
  return unwrap(
    await api.GET("/api/v1/games/{game}/jobs/{job}", {
      params: { path: { game, job: jobId } },
    }),
  ).job;
}

/**
 * 删除一条已收尾的顺位：五步循环的最后一步，删掉即不留档。
 *
 * 只有这一条路能拿到它的 id——`/current` 只回进行中的那条，收尾之后就读不到了，
 * 所以由编排在收尾时把它带出来。
 */
export async function removeActionOrder(game: string, orderId: string): Promise<void> {
  unwrap(
    await api.DELETE("/api/v1/games/{game}/action-orders/{order}", {
      params: { path: { game, order: orderId } },
    }),
  );
}

/** 这一局的活跃作业：重载后靠它接上「正在跑的那一个」。 */
export async function fetchActiveTurnJobs(game: string): Promise<Job[]> {
  return unwrap(
    await api.GET("/api/v1/games/{game}/jobs", {
      params: { path: { game }, query: { status: "active" } },
    }),
  ).jobs;
}

/**
 * 空回合：没有动作可落的格子（死者、回合被拒的兜底），时刻照走一格。
 *
 * 服务端按舞台入队，这里等到作业跑完，带回是否需要补舞台回合。
 */
export async function emptyTurn(
  game: string,
  actors: readonly string[],
  expectedVersion?: number,
): Promise<EmptyOutcome> {
  const { jobs } = unwrap(
    await api.POST("/api/v1/games/{game}/turns/empty", {
      params: { path: { game } },
      body: {
        actors: [...actors],
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      },
    }),
  );
  const settled = await Promise.all(
    jobs.map((job) => waitForJob(job, (jobId) => fetchTurnJob(game, jobId))),
  );
  const hit = settled.find((job) => job.result?.needsStage === true);
  return {
    needsStage: hit !== undefined,
    ...(hit?.result?.stage === undefined ? {} : { stage: hit.result.stage }),
  };
}
