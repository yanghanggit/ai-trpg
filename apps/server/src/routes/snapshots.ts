import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { restoreSnapshotOp } from "../game-ops/restore";
import { listSnapshotsOp, readSnapshotOp, snapshotOp } from "../game-ops/var-files";
import { gameParams, requireGameAccess } from "./game-shared";
import { requireUser } from "./session";

const snapshotParams = gameParams.extend({ snapshot: z.string().trim().min(1) });

const snapshotBody = z.object({ root: z.string().trim().min(1).optional() });

/** 分叉的输入：归属不由参数决定，新局跟着源局的局主走。 */
const snapshotRestoreBody = z.object({
  name: z.string().trim().min(1).optional(),
  slug: z.string().trim().min(1).optional(),
  root: z.string().trim().min(1).optional(),
});

const snapshotEntrySchema = z
  .object({
    snapshotId: z.string(),
    createdAt: z.iso.datetime(),
    action: z.string().nullable(),
    dbVersion: z.number().nullable(),
    contentVersion: z.string().nullable(),
    parts: z.number(),
    path: z.string(),
  })
  .meta({ id: "GameSnapshotEntry" });

export function createSnapshotsRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.get(
      "/games/:game/snapshots",
      {
        schema: {
          tags: ["games"],
          summary: "列出这一局的快照（磁盘上的文件，不是库里的行）",
          description:
            "按生成时间倒序。快照是提交后的只读投影，放在 `var/snapshots/<user>/<game>/<id>/`；" +
            "库是权威状态源，这里只读文件。",
          params: gameParams,
          response: {
            200: z.object({ dir: z.string(), snapshots: z.array(snapshotEntrySchema) }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return listSnapshotsOp(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game/snapshots/:snapshot",
      {
        schema: {
          tags: ["games"],
          summary: "读一份快照：清单，或清单里某一份的原文",
          description:
            "不带 `part` 只回 manifest；带 `part` 回那一份的原文（名字必须出现在 manifest.parts 里）。",
          params: snapshotParams,
          querystring: z.object({ part: z.string().trim().min(1).optional() }),
          response: {
            200: z.object({
              manifest: z.record(z.string(), z.unknown()),
              part: z.string().nullable(),
              content: z.string().nullable(),
            }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readSnapshotOp(
          db(),
          request.params.game,
          request.params.snapshot,
          request.query.part,
        );
      },
    );

    app.post(
      "/games/:game/snapshots/:snapshot/restore",
      {
        schema: {
          tags: ["games"],
          summary: "从一份快照分叉出一局新游戏（源局自动放弃隐藏）",
          description:
            "源局自动标记放弃，从局主的局列表与访问中隐藏，数据保留；新局继承快照那一刻的世界、" +
            "事件、记忆、行动轮与回合账，保留角色控制绑定，实体 id 全部换新；作业不还原。" +
            "新局的局主跟着源局走——归属不由请求参数决定。",
          params: snapshotParams,
          body: snapshotRestoreBody,
          response: {
            200: z.object({
              from: z.object({
                game: z.string(),
                snapshotId: z.string(),
                gameId: z.string().nullable(),
                contentVersion: z.string().nullable(),
                createdAt: z.string(),
              }),
              path: z.string(),
              game: z.record(z.string(), z.unknown()),
            }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return restoreSnapshotOp(
          db(),
          request.params.game,
          request.params.snapshot,
          {
            ...(request.body.name === undefined ? {} : { name: request.body.name }),
            ...(request.body.slug === undefined ? {} : { slug: request.body.slug }),
          },
          request.body.root === undefined ? {} : { root: request.body.root },
        );
      },
    );

    app.post(
      "/games/:game/snapshot",
      {
        schema: {
          tags: ["games"],
          summary: "把当前局落成文件快照",
          description:
            "存档点要求静止：这一局有 pending / running 作业或待收尾尸体任务时拒绝（409）。",
          params: gameParams,
          body: snapshotBody,
          response: {
            200: z.object({
              path: z.string(),
              manifest: z.record(z.string(), z.unknown()),
              game: z.record(z.string(), z.unknown()),
            }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return snapshotOp(db(), request.params.game, request.body);
      },
    );
  };
}
