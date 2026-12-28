/** 计划：与 `agent-game` 同名同参数；HTTP 侧建计划与执行都是作业，等终态再返回。 */

import type { Command } from "commander";
import {
  planCreateInputOf,
  planCreateOptions,
  planCreateSchema,
  planExecuteOptions,
  planExecuteSchema,
  planGetOptions,
  planGetSchema,
  planListOptions,
  planListSchema,
} from "../../plan";
import { addApiCommand } from "../command";
import { type Job, runJob, waitForJob } from "../jobs";

const GROUP = "计划";

type PlanView = {
  id: string;
  status: "planning" | "ready";
};

export function registerPlanCommands(program: Command): void {
  addApiCommand(program, {
    name: "plan-create",
    group: GROUP,
    summary: "建一份计划：入队规划作业，等就绪后读回计划",
    options: planCreateOptions(),
    schema: planCreateSchema,
    run: async (input, client) => {
      const body = {
        ...planCreateInputOf(input),
        ...(input.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion }),
      };
      // 客户端提交的玩家动作以扁平字段发送，服务端按 kind + control 识别。
      const requestBody =
        body.kind === "actor" && body.control === "player"
          ? {
              kind: "actor",
              actor: body.actor,
              control: "player",
              ...body.turn,
              ...(input.expectedVersion === undefined
                ? {}
                : { expectedVersion: input.expectedVersion }),
            }
          : body;
      const created = (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/plans`,
        body: requestBody,
      })) as { plan: PlanView; job: Job };
      await waitForJob(client, input.game, created.job);
      return (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/plans/${encodeURIComponent(created.plan.id)}`,
      })) as Record<string, unknown>;
    },
  });

  addApiCommand(program, {
    name: "plan-list",
    group: GROUP,
    summary: "列出这一局的计划：可按状态、类型或主体筛",
    options: planListOptions(),
    schema: planListSchema,
    run: async (input, client) => {
      const query = {
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.kind === undefined ? {} : { kind: input.kind }),
        ...(input.actor === undefined ? {} : { actor: input.actor }),
        ...(input.stage === undefined ? {} : { stage: input.stage }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      };
      return (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/plans`,
        query,
      })) as Record<string, unknown>;
    },
  });

  addApiCommand(program, {
    name: "plan-get",
    group: GROUP,
    summary: "读一份计划：规划中或就绪",
    options: planGetOptions(),
    schema: planGetSchema,
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/plans/${encodeURIComponent(input.plan)}`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "plan-execute",
    group: GROUP,
    summary: "执行一份就绪计划：入队落账作业并等终态",
    options: planExecuteOptions(),
    schema: planExecuteSchema,
    run: async (input, client) => ({
      job: await runJob(
        client,
        input.game,
        `/plans/${encodeURIComponent(input.plan)}/execute`,
        input.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion },
      ),
    }),
  });

  addApiCommand(program, {
    name: "plan-delete",
    group: GROUP,
    summary: "放弃一份计划：不再可执行",
    options: planGetOptions(),
    schema: planGetSchema,
    run: async (input, client) =>
      (await client.call({
        method: "DELETE",
        path: `/games/${encodeURIComponent(input.game)}/plans/${encodeURIComponent(input.plan)}`,
      })) as Record<string, unknown>,
  });
}
