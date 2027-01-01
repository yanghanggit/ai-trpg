import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { getGameMeta } from "../game/persistence/games";
import { toJobView } from "../game-ops/jobs";
import { enqueueRecapJob } from "../game-ops/recap-jobs";
import { listRecapsOp, readRecapOp } from "../game-ops/var-files";
import { HttpError } from "./errors";
import { gameParams, requireGameAccess } from "./game-shared";
import { jobSchema } from "./schemas/jobs";
import { requireUser } from "./session";

const recapParams = gameParams.extend({ recap: z.string().trim().min(1) });

const recapEntrySchema = z
  .object({
    name: z.string(),
    createdAt: z.string(),
    title: z.string(),
    version: z.number().nullable(),
    iterations: z.number().nullable(),
    path: z.string(),
  })
  .meta({ id: "GameRecapEntry" });

export function createRecapRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.post(
      "/games/:game/recap",
      {
        schema: {
          tags: ["games"],
          summary: "入队一次本局回顾（异步跑，落盘到 var/recaps）",
          description:
            "多次迭代的 LLM 调用与落盘都在作业里完成：请求只回作业 id，结果里带文件路径与读数。" +
            "作业不等于回合——不写时刻、不动 version、不落回合账。同一局同一时刻只跑一份。",
          params: gameParams,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const game = await getGameMeta(db(), request.params.game);
        const job = await enqueueRecapJob(db(), game.id);
        if (job === null) {
          throw new HttpError(409, "invalid_state", "这一局的回顾正在跑，等它结束再试");
        }
        return reply.code(202).send({ job: toJobView(job) });
      },
    );

    app.get(
      "/games/:game/recaps",
      {
        schema: {
          tags: ["games"],
          summary: "列出这一局的回顾（磁盘上的 .md）",
          description: "目录是平的，靠文件头里的 `- slug:` 认领；按生成时间倒序。",
          params: gameParams,
          response: {
            200: z.object({ dir: z.string(), recaps: z.array(recapEntrySchema) }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return listRecapsOp(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game/recaps/:recap",
      {
        schema: {
          tags: ["games"],
          summary: "读一份回顾的原文",
          params: recapParams,
          response: {
            200: z.object({ name: z.string(), path: z.string(), content: z.string() }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readRecapOp(db(), request.params.game, request.params.recap);
      },
    );
  };
}
