import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { getGameMeta } from "../game/persistence/games";
import { memoryOp, nameLeaksOp } from "../game-ops/inspect";
import { enqueueCompactJob, enqueueProbeJob } from "../game-ops/inspect-jobs";
import { toJobView } from "../game-ops/jobs";
import { HttpError } from "./errors";
import { actorTurnResponse, gameParams, requireGameAccess } from "./game-shared";
import { jobSchema } from "./schemas/jobs";
import { gameMemorySchema } from "./schemas/memory";
import { requireUser } from "./session";

const probeBody = z.object({
  owner: z.enum(["actor", "stage", "world"]),
  /** 只有 actor / stage 需要：world 一局一个。 */
  name: z.string().trim().min(1).optional(),
  message: z.string().trim().min(1, "需要 message"),
});

const memoryQuery = z.object({
  owner: z.enum(["actor", "stage", "world"]),
  name: z.string().trim().min(1).optional(),
});

const nameLeakQuery = z.object({
  scope: z.enum(["ever", "current"]).optional(),
  allow: z.string().optional(),
  includeSystem: z.boolean().optional(),
  since: z.string().trim().min(1).optional(),
});

const compactBody = z.object({
  owner: z.enum(["actor", "stage", "world", "all"]),
  name: z.string().trim().min(1).optional(),
  minRatio: z.number().min(0).max(1).optional(),
});

function parseSplitNames(raw: string | undefined): string[] {
  if (raw === undefined) {
    return [];
  }
  return raw
    .split(/[,，\s]+/)
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

export function createInspectRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.post(
      "/games/:game/probe",
      {
        schema: {
          tags: ["inspect"],
          summary: "入队只读探针：立刻返回作业，推理在请求之外",
          params: gameParams,
          body: probeBody,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const body = request.body;
        // 与 `/memory` 同一条门牌：world 不需要名字，另两类必须有。
        if (body.owner !== "world" && body.name === undefined) {
          throw new HttpError(400, "invalid_request", "actor / stage 还需要 name");
        }
        const game = await getGameMeta(db(), request.params.game);
        const job = await enqueueProbeJob(db(), game.id, {
          message: body.message,
          owner:
            body.owner === "world"
              ? { owner: "world" }
              : { owner: body.owner, name: body.name as string },
        });
        return reply.code(202).send({ job: toJobView(job) });
      },
    );

    app.get(
      "/games/:game/memory",
      {
        schema: {
          tags: ["inspect"],
          summary: "读取某个 agent 的 memory",
          params: gameParams,
          querystring: memoryQuery,
          response: { 200: gameMemorySchema },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const query = request.query;
        if (query.owner !== "world" && query.name === undefined) {
          throw new HttpError(400, "invalid_request", "actor / stage 还需要 name");
        }
        const memory =
          query.owner === "world"
            ? ({ owner: "world" } as const)
            : ({ owner: query.owner, name: query.name as string } as const);
        return memoryOp(db(), request.params.game, memory);
      },
    );

    app.get(
      "/games/:game/name-leaks",
      {
        schema: {
          tags: ["inspect"],
          summary: "只读扫描 actor 记忆里的真名泄漏",
          params: gameParams,
          querystring: nameLeakQuery,
          response: { 200: actorTurnResponse },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const query = request.query;
        const since = query.since === undefined ? undefined : new Date(query.since);
        if (since !== undefined && Number.isNaN(since.getTime())) {
          throw new HttpError(400, "invalid_request", "since 需要合法的日期或时间");
        }
        return nameLeaksOp(db(), request.params.game, {
          ...(query.scope === undefined ? {} : { scope: query.scope }),
          ...(query.includeSystem === undefined ? {} : { includeSystem: query.includeSystem }),
          ...(since === undefined ? {} : { since }),
          allow: parseSplitNames(query.allow),
        });
      },
    );

    app.post(
      "/games/:game/compact",
      {
        schema: {
          tags: ["inspect"],
          summary: "入队记忆压缩：立刻返回作业，推理在请求之外",
          params: gameParams,
          body: compactBody,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const body = request.body;
        if ((body.owner === "actor" || body.owner === "stage") && body.name === undefined) {
          throw new HttpError(400, "invalid_request", "actor / stage 还需要 name");
        }
        const game = await getGameMeta(db(), request.params.game);
        const job = await enqueueCompactJob(
          db(),
          game.id,
          body as Parameters<typeof enqueueCompactJob>[2],
        );
        return reply.code(202).send({ job: toJobView(job) });
      },
    );
  };
}
