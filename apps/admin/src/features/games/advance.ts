import type {
  ActionOrder,
  AdvancePort,
  StageRoster,
  TurnJob,
  TurnRequest,
} from "@ai-trpg/api-client";
import { unwrap, waitForTurnJob } from "@ai-trpg/api-client";
import { api } from "../../api/client";

/**
 * 后台的编排端口：规则来自 `@ai-trpg/api-client`（与玩家端、CLI 同一份），这里只注入做法。
 *
 * 每件事各一条请求：读顺位、读舞台名单、跑一个回合、记一个空回合。
 * 跑一个回合是「入队 + 轮询到终态」，因为后台要看的是结果，不是入队回执。
 */

const path = (slug: string) => ({ game: slug });

function versionOf(expectedVersion: number | undefined): { expectedVersion?: number } {
  return expectedVersion === undefined ? {} : { expectedVersion };
}

/** 入队一个回合；返回作业本身，不保证回合已发生。 */
export async function enqueueTurn(slug: string, request: TurnRequest): Promise<TurnJob> {
  switch (request.kind) {
    case "npc":
      return unwrap(
        await api.POST("/api/v1/games/{game}/turns/npc", {
          params: { path: path(slug) },
          body: { actor: request.actor, ...versionOf(request.expectedVersion) },
        }),
      ).job;
    case "player":
      return unwrap(
        await api.POST("/api/v1/games/{game}/actors/{actor}/actions", {
          params: { path: { game: slug, actor: request.actor } },
          body: { action: request.action, ...versionOf(request.expectedVersion) },
        }),
      ).job;
    case "stage":
      return unwrap(
        await api.POST("/api/v1/games/{game}/turns/stage", {
          params: { path: path(slug) },
          body: { stage: request.stage, ...versionOf(request.expectedVersion) },
        }),
      ).job;
    case "world":
      return unwrap(
        await api.POST("/api/v1/games/{game}/turns/world", {
          params: { path: path(slug) },
          body: versionOf(request.expectedVersion),
        }),
      ).job;
  }
}

/** 读一条作业；轮询用的就是它。 */
export async function fetchTurnJob(slug: string, jobId: string): Promise<TurnJob> {
  return unwrap(
    await api.GET("/api/v1/games/{game}/jobs/{job}", {
      params: { path: { game: slug, job: jobId } },
    }),
  ).job;
}

/** 空回合不走作业：它只记一笔，服务端同步完成。 */
async function passTurn(slug: string, actors: readonly string[]): Promise<void> {
  unwrap(
    await api.POST("/api/v1/games/{game}/turns/pass", {
      params: { path: path(slug) },
      body: { actors: [...actors] },
    }),
  );
}

/** 读当前顺位：计划 + 折出来的读数，一份就够。 */
export async function fetchTurnState(slug: string): Promise<ActionOrder | null> {
  return unwrap(
    await api.GET("/api/v1/games/{game}/action-orders/current", {
      params: { path: path(slug) },
    }),
  ).order;
}

/** 舞台名单：名字 → 谁在这个舞台上。舞台回合的目标由它决定。 */
export async function fetchStageMap(slug: string): Promise<StageRoster[]> {
  return unwrap(
    await api.GET("/api/v1/games/{game}/stage-map", {
      params: { path: path(slug) },
    }),
  ).stages;
}

/** 一个回合在日志里叫什么：每层一句，不写接口名。 */
export function labelOf(request: TurnRequest): string {
  switch (request.kind) {
    case "npc":
      return `NPC 回合 · ${request.actor}`;
    case "player":
      return `玩家动作 · ${request.actor}`;
    case "stage":
      // 请求里带的是 id；名字只在给人看的时候用。
      return `舞台回合 · ${request.stageName ?? request.stage}`;
    case "world":
      return "world 占位回合";
  }
}

/** 入队一个回合并等到终态；失败按作业留下的错误码抛出。 */
async function runTurnAndWait(slug: string, request: TurnRequest): Promise<TurnJob> {
  const job = await enqueueTurn(slug, request);
  return waitForTurnJob(job, (jobId) => fetchTurnJob(slug, jobId));
}

/**
 * 建一个编排端口。
 *
 * `runTurn` 可以替换：容器传进来的那一版会顺手把每一步记进日志，编排规则本身不关心日志。
 */
export function createAdvancePort(
  slug: string,
  runTurn?: (request: TurnRequest) => Promise<TurnJob>,
): AdvancePort {
  return {
    readState: () => fetchTurnState(slug),
    readStageMap: () => fetchStageMap(slug),
    runTurn: runTurn ?? ((request) => runTurnAndWait(slug, request)),
    runPass: (actors) => passTurn(slug, actors),
  };
}
