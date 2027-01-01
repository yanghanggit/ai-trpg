import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { playerTurnFields, requireTurnContent } from "../game/player/request";
import { toJobView } from "../game-ops/jobs";
import { enqueuePlanCreate, enqueuePlanExecute } from "../game-ops/plan-jobs";
import { deleteTurnPlanOp, listTurnPlansOp, readTurnPlanOp } from "../game-ops/plans";
import { gameParams, guardAdvanceRight, requireGameAccess, requireGameOwner } from "./game-shared";
import { jobSchema } from "./schemas/jobs";
import { requireUser } from "./session";

const planParams = gameParams.extend({ plan: z.string().trim().min(1) });

const planVersionBody = {
  expectedVersion: z.number().int().min(0).optional(),
};

const planCreateBody = z.union([
  z.object({
    kind: z.literal("actor"),
    actor: z.string().trim().min(1, "需要 actor"),
    control: z.literal("agent"),
    ...planVersionBody,
  }),
  z
    .object({
      kind: z.literal("actor"),
      actor: z.string().trim().min(1, "需要 actor"),
      control: z.literal("player"),
      ...playerTurnFields,
      ...planVersionBody,
    })
    .superRefine(requireTurnContent),
  z.object({
    kind: z.literal("stage"),
    stage: z.string().trim().min(1, "需要 stage"),
    ...planVersionBody,
  }),
  z.object({ kind: z.literal("world"), ...planVersionBody }),
]);

const planExecuteBody = z.object({ ...planVersionBody });

const planListQuery = z
  .object({
    status: z.enum(["planning", "ready"]).optional(),
    kind: z.enum(["actor", "stage", "world"]).optional(),
    actor: z.string().trim().min(1).optional(),
    stage: z.string().trim().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.actor !== undefined && value.stage !== undefined) {
      ctx.addIssue({ code: "custom", message: "actor 与 stage 只能二选一" });
    }
    if (value.actor !== undefined && value.kind !== undefined && value.kind !== "actor") {
      ctx.addIssue({ code: "custom", message: "actor 只能与 kind=actor 一起用" });
    }
    if (value.stage !== undefined && value.kind !== undefined && value.kind !== "stage") {
      ctx.addIssue({ code: "custom", message: "stage 只能与 kind=stage 一起用" });
    }
  });

const planDialogueBlockedSchema = z.object({
  reason: z.string(),
  categories: z.array(z.string()),
  failureKind: z.string().optional(),
  auditId: z.string().optional(),
});

const planViewSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["actor", "stage", "world"]),
    status: z.enum(["planning", "ready"]),
    subject: z.object({
      kind: z.enum(["actor", "stage", "world"]),
      id: z.string(),
      name: z.string(),
    }),
    plan: z.unknown().nullable(),
    createdAt: z.iso.datetime(),
    control: z.enum(["agent", "player"]).optional(),
    loopSuccess: z.boolean().optional(),
    dialogueBlocked: planDialogueBlockedSchema.optional(),
  })
  .meta({ id: "TurnPlan" });

export function createPlanRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.post(
      "/games/:game/plans",
      {
        schema: {
          tags: ["plans"],
          summary: "建一份计划：规划、定型与当期校验，立刻返回计划与作业",
          description:
            "建 plan 不写世界、不推时刻、不记回合账；规划作业完成后 GET 计划读到 ready 的计划。" +
            "失败不生成可执行计划，拒绝原因写入对应 agent 记忆并体现在作业结果里。",
          params: gameParams,
          body: planCreateBody,
          response: { 202: z.object({ plan: planViewSchema, job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const body = request.body;
        if (body.kind === "actor" && body.control === "player") {
          await requireGameOwner(db(), request.params.game, user);
        } else {
          guardAdvanceRight(user);
        }
        const input =
          body.kind === "world"
            ? ({ kind: "world" } as const)
            : body.kind === "stage"
              ? ({ kind: "stage", stage: body.stage } as const)
              : body.control === "player"
                ? ({
                    kind: "actor",
                    actor: body.actor,
                    control: "player",
                    turn: { ...(body.actions === undefined ? {} : { actions: body.actions }) },
                  } as const)
                : ({ kind: "actor", actor: body.actor, control: "agent" } as const);
        const { plan, job } = await enqueuePlanCreate(
          db(),
          request.params.game,
          input,
          body.expectedVersion,
        );
        return reply.code(202).send({ plan, job: toJobView(job) });
      },
    );

    app.get(
      "/games/:game/plans",
      {
        schema: {
          tags: ["plans"],
          summary: "列出这一局的计划：可按状态、类型或主体筛",
          params: gameParams,
          querystring: planListQuery,
          response: { 200: z.object({ plans: z.array(planViewSchema) }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return listTurnPlansOp(db(), request.params.game, request.query);
      },
    );

    app.get(
      "/games/:game/plans/:plan",
      {
        schema: {
          tags: ["plans"],
          summary: "读一份计划：规划中或就绪；已消费或放弃则 404",
          params: planParams,
          response: { 200: z.object({ plan: planViewSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readTurnPlanOp(db(), request.params.game, request.params.plan);
      },
    );

    app.delete(
      "/games/:game/plans/:plan",
      {
        schema: {
          tags: ["plans"],
          summary: "放弃一份计划：删行，不再可执行",
          params: planParams,
          response: { 200: z.object({ deleted: z.string() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        guardAdvanceRight(user);
        return deleteTurnPlanOp(db(), request.params.game, request.params.plan);
      },
    );

    app.post(
      "/games/:game/plans/:plan/execute",
      {
        schema: {
          tags: ["plans"],
          summary: "执行一份就绪计划：入队落账作业，成功或被拒都消费掉这份计划",
          params: planParams,
          body: planExecuteBody,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        guardAdvanceRight(user);
        const job = await enqueuePlanExecute(
          db(),
          request.params.game,
          request.params.plan,
          request.body.expectedVersion,
        );
        return reply.code(202).send({ job: toJobView(job) });
      },
    );
  };
}
