import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { enqueueAppearanceJobs } from "../game-ops/appearance-jobs";
import { enqueueCorpseTasks } from "../game-ops/corpse-jobs";
import { declareDeathsAndEnqueue } from "../game-ops/death-after-turn";
import { toJobView } from "../game-ops/jobs";
import {
  enqueueActorTurn,
  enqueueEmptyTurn,
  enqueueStageTurn,
  enqueueWorldTurn,
} from "../game-ops/turn-jobs";
import {
  actorParams,
  gameParams,
  guardAdvanceRight,
  requireGameAccess,
  turnVersionBody,
} from "./game-shared";
import { deathReportSchema } from "./schemas/corpse-tasks";
import { jobSchema } from "./schemas/jobs";
import { requireUser } from "./session";

/** agent 回合：actor 在路径上；`hint` 是只进这一回合任务提示词的开发期临时指示。 */
const agentTurnBody = z.object({
  ...turnVersionBody,
  hint: z.string().trim().min(1).optional(),
});

/** 空回合：在回合顺位里记一笔「轮到过他」，不产生动作。 */
const emptyTurnBody = z.object({
  actors: z.array(z.string().trim().min(1)).min(1, "需要至少一个 actor 名"),
  ...turnVersionBody,
});

const stageTurnBody = z.object({
  stage: z.string().trim().min(1, "需要 stageId 或 stageName"),
  ...turnVersionBody,
});

const appearanceTurnBody = z.object({
  actors: z.array(z.string().trim().min(1)).min(1, "需要至少一个 actor 名"),
});

export function createTurnRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.post(
      "/games/:game/actors/:actor/turns",
      {
        schema: {
          tags: ["turns"],
          summary: "入队一个 agent 回合：这一位自己决定，立刻返回作业",
          description:
            "与 `POST /actors/:actor/actions` 同层的一对：那一支由玩家端提交决定好的回合。" +
            "同一个 actor 一次一个回合；结果与记账以作业终态为准。",
          params: actorParams,
          body: agentTurnBody,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        guardAdvanceRight(user);
        const job = await enqueueActorTurn(db(), request.params.game, {
          actor: request.params.actor,
          ...request.body,
        });
        return reply.code(202).send({ job: toJobView(job) });
      },
    );

    app.post(
      "/games/:game/turns/empty",
      {
        schema: {
          tags: ["turns"],
          summary: "入队空回合：按舞台拆成作业，立刻返回",
          description:
            "替没有动作可落的格子收账（死者、回合被拒的兜底）；活人主动跳过走 `wait` 动作。" +
            "只允许当前回合顺位里尚未走过的 actor；不在回合顺位或行动轮已收轮直接拒绝。" +
            "不产生动作与事件，只推进回合时刻并记一笔；空回合也要模型（到期效果结算、外观重算），所以走作业。",
          params: gameParams,
          body: emptyTurnBody,
          response: { 202: z.object({ jobs: z.array(jobSchema) }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        guardAdvanceRight(user);
        const jobs = await enqueueEmptyTurn(db(), request.params.game, request.body);
        return reply.code(202).send({ jobs: jobs.map((job) => toJobView(job)) });
      },
    );

    app.post(
      "/games/:game/turns/stage",
      {
        schema: {
          tags: ["turns"],
          summary: "入队一个舞台回合：立刻返回作业，执行在请求之外",
          params: gameParams,
          body: stageTurnBody,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        guardAdvanceRight(user);
        const job = await enqueueStageTurn(db(), request.params.game, request.body);
        return reply.code(202).send({ job: toJobView(job) });
      },
    );

    app.post(
      "/games/:game/turns/world",
      {
        schema: {
          tags: ["turns"],
          summary: "入队一个 world 占位回合：立刻返回作业，只收轮与记账",
          description:
            "游戏编排用它给行动轮收轮。当前不运行世界模型，也不写记忆或公共事件；" +
            "真实 world 仲裁仍走开发期 `agent-game turn world`。",
          params: gameParams,
          body: z.object(turnVersionBody),
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        guardAdvanceRight(user);
        const job = await enqueueWorldTurn(db(), request.params.game, request.body);
        return reply.code(202).send({ job: toJobView(job) });
      },
    );

    // 维护/补跑入口：开发期排查与补账用，正式客户端（web）不调用。
    // 正常流程里的外观重算、死亡宣布与尸体收尾都由回合落账自动触发。

    app.post(
      "/games/:game/turns/appearance/jobs",
      {
        schema: {
          tags: ["turns"],
          summary: "入队一批外观重推：一个 actor 一个作业，立刻返回",
          description:
            "维护性批量入口（开发期，正式客户端不调用）：按 actor 拆成独立作业并发收尾，不占用行动回合锁，也不改变换装动作的即时外观语义。",
          params: gameParams,
          body: appearanceTurnBody,
          response: { 202: z.object({ jobs: z.array(jobSchema) }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const jobs = await enqueueAppearanceJobs(db(), request.params.game, request.body.actors);
        return reply.code(202).send({ jobs: jobs.map((job) => toJobView(job)) });
      },
    );

    app.post(
      "/games/:game/turns/deaths",
      {
        schema: {
          tags: ["turns"],
          summary: "补跑：宣布未宣布的死者，把收尾入队",
          description:
            "开发期维护/补跑入口，正式客户端不调用。请求里不做推理：宣布是纯写，尸体收尾与掉落交给 `turn.corpse` 作业。一具尸体一个作业。",
          params: gameParams,
          response: {
            202: z.object({
              deaths: z.array(deathReportSchema),
              jobs: z.array(jobSchema),
              deathScanError: z.string().optional(),
            }),
          },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const result = await declareDeathsAndEnqueue(db(), request.params.game, {
          logger: request.log,
        });
        return reply.code(202).send({
          deaths: result.deaths,
          jobs: result.jobs.map((job) => toJobView(job)),
          ...(result.deathScanError === undefined ? {} : { deathScanError: result.deathScanError }),
        });
      },
    );

    app.post(
      "/games/:game/turns/deaths/jobs",
      {
        schema: {
          tags: ["turns"],
          summary: "入队收尾：一具尸体一个作业，立刻返回",
          description:
            "开发期维护/补跑入口，正式客户端不调用。只对已宣布的死亡入队；宣布本身仍在触发它的行动回合内完成。不给 `actors` 就是这一局所有已宣布的死者。",
          params: gameParams,
          body: z.object({ actors: z.array(z.string().trim().min(1)).min(1).nullish() }).nullish(),
          response: { 202: z.object({ jobs: z.array(jobSchema) }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const jobs = await enqueueCorpseTasks(
          db(),
          request.params.game,
          request.body?.actors ?? undefined,
        );
        return reply.code(202).send({ jobs: jobs.map((job) => toJobView(job)) });
      },
    );
  };
}
