import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { listPromptBundlesOp, readPromptBundleOp } from "../game-ops/prompts";
import { gameParams, requireGameAccess } from "./game-shared";
import { requireUser } from "./session";

const promptBundleParams = gameParams.extend({ bundle: z.string().trim().min(1) });

const promptBundleEntrySchema = z
  .object({
    id: z.string(),
    createdAt: z.iso.datetime(),
    world: z.string(),
    contentVersion: z.string(),
    bytes: z.number(),
    counts: z.object({
      world: z.number(),
      functions: z.number(),
      stages: z.number(),
      actors: z.number(),
    }),
    path: z.string(),
  })
  .meta({ id: "GamePromptBundle" });

const promptBundleFileSchema = z
  .object({
    kind: z.enum(["world", "function", "stage", "actor"]),
    name: z.string(),
    path: z.string(),
    bytes: z.number(),
    content: z.string(),
  })
  .meta({ id: "GamePromptFile" });

const promptBundleSchema = z
  .object({
    id: z.string(),
    createdAt: z.iso.datetime(),
    world: z.string(),
    contentVersion: z.string(),
    path: z.string(),
    files: z.array(promptBundleFileSchema),
  })
  .meta({ id: "GamePromptBundleContent" });

export function createPromptRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.get(
      "/games/:game/prompts",
      {
        schema: {
          tags: ["games"],
          summary: "列出这一局建局时导出的 system prompt（磁盘上的目录，不是库里的行）",
          description:
            "一次建局导出一次，放在 `var/prompts/<user>/<game>/<时间>_<世界名>_<内容版本>/`；" +
            "新局按目录归属，manifest 再记一份 slug。新的在前。",
          params: gameParams,
          response: {
            200: z.object({ dir: z.string(), bundles: z.array(promptBundleEntrySchema) }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return listPromptBundlesOp(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game/prompts/:bundle",
      {
        schema: {
          tags: ["games"],
          summary: "读一份导出的 system prompt 原文（world / functions / stages / actors）",
          description:
            "一次读回这一份的全部文件：提示词不随回合变，逐份再请求没有意义。" +
            "文件清单来自 `manifest.json`，不拼任意路径。",
          params: promptBundleParams,
          response: { 200: promptBundleSchema },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readPromptBundleOp(db(), request.params.game, request.params.bundle);
      },
    );
  };
}
