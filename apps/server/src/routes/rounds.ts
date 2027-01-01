import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { completeRoundOp, createRoundOp, readRoundOp, removeRoundOp } from "../game-ops/round";
import { gameParams, requireGameAccess } from "./game-shared";
import { roundSchema } from "./schemas/round";
import { requireUser } from "./session";

const roundParams = gameParams.extend({ round: z.string().trim().min(1) });

export function createRoundRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.post(
      "/games/:game/rounds",
      {
        schema: {
          tags: ["rounds"],
          summary: "开一轮：写下此刻按敏捷排好的回合顺位",
          params: gameParams,
          // 布局在开的时候选：`line` 一条线，`lanes` 每个舞台一条。不传就是 `line`。
          body: z.object({ layout: z.enum(["line", "lanes"]).nullish() }).nullish(),
          response: { 200: z.object({ round: roundSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return createRoundOp(db(), request.params.game, request.body?.layout ?? undefined);
      },
    );

    app.get(
      "/games/:game/rounds/current",
      {
        schema: {
          tags: ["rounds"],
          summary: "读当前进行中的行动轮（回合顺位 + 折出来的读数）",
          params: gameParams,
          response: { 200: z.object({ round: roundSchema.nullable() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readRoundOp(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game/rounds/:round",
      {
        schema: {
          tags: ["rounds"],
          summary: "按 id 读一个行动轮（含已收轮的）",
          params: roundParams,
          response: { 200: z.object({ round: roundSchema.nullable() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readRoundOp(db(), request.params.game, request.params.round);
      },
    );

    app.post(
      "/games/:game/rounds/:round/complete",
      {
        schema: {
          tags: ["rounds"],
          summary: "收轮：标记行动轮完成",
          params: roundParams,
          response: { 200: z.object({ round: roundSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return completeRoundOp(db(), request.params.game, request.params.round);
      },
    );

    app.delete(
      "/games/:game/rounds/:round",
      {
        schema: {
          tags: ["rounds"],
          summary: "移除一个行动轮",
          params: roundParams,
          response: { 200: z.object({ removed: z.string() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return removeRoundOp(db(), request.params.game, request.params.round);
      },
    );
  };
}
