import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { cancelJob, listActiveJobsOp, listJobs, readJob } from "../game-ops/jobs";
import { HttpError } from "./errors";
import { gameParams, requireGameAccess } from "./game-shared";
import { jobSchema, jobsOverviewSchema } from "./schemas/jobs";
import { requireAdmin, requireUser } from "./session";

const jobParams = gameParams.extend({ job: z.string().trim().min(1) });

const jobsQuery = z.object({
  /** 默认只列活跃作业；`all` 连历史一起列（排查用）。 */
  status: z.enum(["active", "all"]).optional(),
  /** 只要更新时间晚于这个时刻的作业；断线重连补查用。 */
  updatedSince: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export function createJobRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.get(
      "/jobs",
      {
        schema: {
          tags: ["jobs"],
          summary: "跨局列活跃作业（运维的作业总览）",
          description:
            "只看排队的与执行中的：这是「现在有什么在跑」。局 id 从作业 payload 里取，" +
            "所以局被删之后那些行会以 `game: null` 出现（孤儿作业，用 jobs:prune 清）。" +
            "终态历史仍按局看 `GET /games/{game}/jobs?status=all`。",
          querystring: z.object({ limit: z.coerce.number().int().min(1).max(500).optional() }),
          response: { 200: jobsOverviewSchema },
        },
      },
      async (request) => {
        await requireAdmin(db(), request);
        return listActiveJobsOp(db(), request.query);
      },
    );

    app.get(
      "/games/:game/jobs",
      {
        schema: {
          tags: ["jobs"],
          summary: "列这一局的作业",
          description:
            "默认只列活跃作业（排队或执行中），用于「现在有没有作业在跑」与重载后重接；" +
            "带 updatedSince 时改为列自那之后变过的作业，终态也在内，供断线重连补查。",
          params: gameParams,
          querystring: jobsQuery,
          response: { 200: z.object({ jobs: z.array(jobSchema) }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const { status, updatedSince, limit } = request.query;
        const jobs = await listJobs(db(), request.params.game, {
          ...(status === "all" ? { activeOnly: false } : {}),
          ...(updatedSince === undefined ? {} : { updatedSince: new Date(updatedSince) }),
          ...(limit === undefined ? {} : { limit }),
        });
        return { jobs };
      },
    );

    app.post(
      "/games/:game/jobs/:job/cancel",
      {
        schema: {
          tags: ["jobs"],
          summary: "取消一个回合（排队中立即撤，执行中在检查点停）",
          description:
            "排队中的当场撤成 canceled，串行键释放；执行中的置 cancelRequested，worker 一秒内看到、" +
            "在落账开始前的检查点停下（正在等的模型调用会被真正中断）。已经开跑落账的那一回合会跑完，" +
            "以 succeeded 结束。已到终态的作业回 409——那不是错误，只是没什么可撤的。",
          params: jobParams,
          response: {
            200: z.object({ outcome: z.enum(["canceled", "requested"]), job: jobSchema }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const outcome = await cancelJob(db(), request.params.game, request.params.job);
        if (!outcome.ok) {
          throw outcome.reason === "not_found"
            ? new HttpError(404, "not_found", `作业不存在: ${request.params.job}`)
            : new HttpError(
                409,
                "invalid_state",
                `这一回合已经结束，没有可撤的: ${request.params.job}`,
              );
        }
        return { outcome: outcome.outcome, job: outcome.job };
      },
    );

    app.get(
      "/games/:game/jobs/:job",
      {
        schema: {
          tags: ["jobs"],
          summary: "读一条作业的状态与结果",
          description: "作业只对本局可见；别局的 id 一律当不存在。",
          params: jobParams,
          response: { 200: z.object({ job: jobSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const job = await readJob(db(), request.params.game, request.params.job);
        if (job === null) {
          throw new HttpError(404, "not_found", `作业不存在: ${request.params.job}`);
        }
        return { job };
      },
    );
  };
}
