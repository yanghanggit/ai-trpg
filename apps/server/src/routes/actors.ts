import { statsSchema } from "@ai-trpg/engine/stats/schema";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import {
  playerIdentityCognitionSchema,
  playerRouteCognitionSchema,
  playerTurnFields,
  playerWearActionSchema,
  requireTurnContent,
} from "../game/player/request";
import { submitIdentityCognition, submitRouteCognition } from "../game-ops/cognition";
import { toJobView } from "../game-ops/jobs";
import { readVisitedStages, releaseControlOp, takeControlOp } from "../game-ops/play";
import { grantStatusEffect } from "../game-ops/status-effects";
import { enqueuePlayerTurn } from "../game-ops/turn-jobs";
import { readActorActions } from "../game-ops/view";
import {
  abandonWearDraft,
  confirmWearDraft,
  createWearDraft,
  editWearDraft,
} from "../game-ops/wear-draft";
import type { ChatCompletionService } from "../llm/protocol";
import {
  actorParams,
  actorTurnResponse,
  requireGameAccess,
  requireGameOwner,
  turnVersionBody,
} from "./game-shared";
import {
  viewerActionSchema,
  viewerItemSchema,
  viewerSlotSchema,
  viewerStatSchema,
} from "./schemas/client-view";
import { jobSchema } from "./schemas/jobs";
import { requireUser } from "./session";

/** 玩家回合的入队形状：一批有序动作；空回合走 `/turns/empty`。 */
const playerTurnBody = z
  .object({
    ...playerTurnFields,
    ...turnVersionBody,
  })
  .superRefine(requireTurnContent);

const wearDraftParams = actorParams.extend({
  draft: z.string().trim().min(1, "需要草稿 id"),
});

/** 新建草稿可带第一条命令；改动时必填。 */
const wearDraftCreateBody = z.object({ action: playerWearActionSchema.optional() });

const wearDraftEditBody = z.object({ action: playerWearActionSchema });

/** 确认草稿：只带同车的对话，换装动作由服务器生成。 */
const wearDraftConfirmBody = z.object({
  ...playerTurnFields,
  ...turnVersionBody,
});

const wearDraftPreviewSchema = z
  .object({
    changed: z.boolean(),
    items: z.array(viewerItemSchema),
    equipmentSlots: z.array(viewerSlotSchema),
    stats: z.array(viewerStatSchema),
    finals: z.array(viewerStatSchema),
    actions: z.array(viewerActionSchema),
    appearance: z.string().nullable(),
  })
  .meta({ id: "WearDraftPreview" });

const wearDraftViewSchema = z
  .object({
    draftId: z.string(),
    preview: wearDraftPreviewSchema,
  })
  .meta({ id: "WearDraft" });

/** 开发期维护入口的请求体：与 `status-effect-add` 的 CLI 参数同形，已解析成状态效果输入。 */
const statusEffectGrantBody = z
  .object({
    key: z.string().trim().min(1),
    name: z.string().trim().min(1),
    content: z.string().trim().min(1),
    duration: z.number().int().min(-1).optional(),
    mode: z.enum(["static", "agent"]).optional(),
    appearance: z.string().trim().min(1).optional(),
    ops: z
      .array(
        z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("damage"), damageAmount: z.number().int().positive() }),
          z.strictObject({ kind: z.literal("heal"), healAmount: z.number().int().positive() }),
        ]),
      )
      .optional(),
    stats: statsSchema.optional(),
  })
  .strict();

const identityCognitionResponse = z.object({
  identities: z.array(
    z.object({ targetSignatureSeq: z.number(), name: z.string(), text: z.string() }),
  ),
  version: z.number(),
});

const routeCognitionResponse = z.object({
  routes: z.array(
    z.object({
      ok: z.boolean(),
      text: z.string(),
      fromStageId: z.string().optional(),
      toStageId: z.string().optional(),
    }),
  ),
});

export function createActorRoutes(
  db: () => Database,
  options: { inferenceService?: ChatCompletionService } = {},
): FastifyPluginAsyncZod {
  return async (app) => {
    // 这个角色此刻能用的动作：客户端摆动作面板时要的那一份。
    app.get(
      "/games/:game/actors/:actor/actions",
      {
        schema: {
          tags: ["games"],
          summary: "读取某个角色此刻可用的动作",
          description:
            "固有动作 ∪ 槽位携带 ∪ 持有携带，与提示词、工具表同源；候选（目标 / 道具 / 槽位 / 舞台 / 区域 / 舞台道具）一律是观察者称呼。表单级参数不在这里。",
          params: actorParams,
          response: { 200: z.object({ actions: z.array(viewerActionSchema) }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readActorActions(db(), request.params.game, request.params.actor);
      },
    );

    // 这两个端点是开发期调试入口（`agent:api take-control` / `release-control`），不是游戏机制。
    app.post(
      "/games/:game/actors/:actor/control",
      {
        schema: {
          tags: ["actions"],
          summary: "开发调试：把某一位的回合临时交给玩家端",
          params: actorParams,
          response: { 200: actorTurnResponse },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        return takeControlOp(db(), request.params.game, request.params.actor);
      },
    );

    app.delete(
      "/games/:game/actors/:actor/control",
      {
        schema: {
          tags: ["actions"],
          summary: "开发调试：解除上一条临时绑定",
          params: actorParams,
          response: { 200: actorTurnResponse },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        return releaseControlOp(db(), request.params.game, request.params.actor);
      },
    );

    // 开发期调试入口（`agent:api status-effect-add`）：绕开舞台回合直接挂一条状态效果，正式施予仍是舞台的 `add_status_effect`。
    app.post(
      "/games/:game/actors/:actor/status-effects",
      {
        schema: {
          tags: ["actions"],
          summary: "开发调试：直接给 actor 挂一条状态效果（同 key 覆盖定义）",
          description:
            "绕开舞台回合与开场简报，直接写状态效果并记一条 `status_effect_change` 公共事件；可见效果同步重算外观。正式施予仍是舞台的 `add_status_effect`。",
          params: actorParams,
          body: statusEffectGrantBody,
          response: { 200: actorTurnResponse },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        const result = await grantStatusEffect(
          db(),
          request.params.game,
          request.params.actor,
          request.body,
          options.inferenceService === undefined
            ? {}
            : { inferenceService: options.inferenceService },
        );
        return { result };
      },
    );

    app.post(
      "/games/:game/actors/:actor/actions",
      {
        schema: {
          tags: ["actions"],
          summary: "入队一个玩家回合：一批动作",
          description:
            "一次提交就是一个回合：入队后立刻返回作业，落账与记账在作业里完成。" +
            "`actions` 按对话段在前、动作段在后稳定分区，段内保持提交顺序；每一支对应 `agent-game` 的一个 `player-*` 子命令。" +
            "换装是动作段的独立类别：同一计划里的 `equip` / `unequip` 可多条并存。" +
            "称呼与问路走各自的直接写入口，不随回合提交。",
          params: actorParams,
          body: playerTurnBody,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        const { expectedVersion, ...turn } = request.body;
        const job = await enqueuePlayerTurn(db(), request.params.game, {
          actor: request.params.actor,
          turn,
          ...(expectedVersion === undefined ? {} : { expectedVersion }),
        });
        return reply.code(202).send({ job: toJobView(job) });
      },
    );

    app.post(
      "/games/:game/actors/:actor/identities",
      {
        schema: {
          tags: ["actions"],
          summary: "记下或覆盖称呼，直接返回",
          description:
            "只写自己的称呼认知，不占回合、不推进回合时刻、不写公共事件。" +
            "目标按玩家视角写（签名序号），由引擎解析。",
          params: actorParams,
          body: playerIdentityCognitionSchema,
          response: { 200: identityCognitionResponse },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        return submitIdentityCognition(
          db(),
          request.params.game,
          request.params.actor,
          request.body,
        );
      },
    );

    app.post(
      "/games/:game/actors/:actor/routes",
      {
        schema: {
          tags: ["actions"],
          summary: "回忆路线，直接返回",
          description:
            "只写自己的路线认知，不占回合、不推进回合时刻、不写公共事件。" +
            "地名对不上时仍返回 200，结论写进 `routes[].text` 并标 `ok: false`。",
          params: actorParams,
          body: playerRouteCognitionSchema,
          response: { 200: routeCognitionResponse },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        return submitRouteCognition(db(), request.params.game, request.params.actor, request.body);
      },
    );

    app.post(
      "/games/:game/actors/:actor/wear-drafts",
      {
        schema: {
          tags: ["actions"],
          summary: "新建换装草稿",
          description:
            "临时 KV 缓存（UNLOGGED，不进快照与恢复），放弃或确认即清；body 可带第一条换装命令。",
          params: actorParams,
          body: wearDraftCreateBody,
          response: { 200: wearDraftViewSchema },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        return createWearDraft(
          db(),
          request.params.game,
          request.params.actor,
          request.body.action,
        );
      },
    );

    app.post(
      "/games/:game/actors/:actor/wear-drafts/:draft/edits",
      {
        schema: {
          tags: ["actions"],
          summary: "在换装草稿上执行一条命令",
          description: "只改草稿并返回预览；失败不改变草稿。",
          params: wearDraftParams,
          body: wearDraftEditBody,
          response: { 200: wearDraftViewSchema },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        return editWearDraft(
          db(),
          request.params.game,
          request.params.actor,
          request.params.draft,
          request.body.action,
        );
      },
    );

    app.delete(
      "/games/:game/actors/:actor/wear-drafts/:draft",
      {
        schema: {
          tags: ["actions"],
          summary: "放弃换装草稿",
          description: "直接清掉草稿。",
          params: wearDraftParams,
          response: { 200: z.object({ ok: z.boolean() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        await abandonWearDraft(
          db(),
          request.params.game,
          request.params.actor,
          request.params.draft,
        );
        return { ok: true };
      },
    );

    app.post(
      "/games/:game/actors/:actor/wear-drafts/:draft/confirm",
      {
        schema: {
          tags: ["actions"],
          summary: "确认换装草稿：生成玩家回合并入队",
          description:
            "按净差量并入玩家回合；换装是动作段四类之一，可与对话同车。入队成功才清掉草稿。",
          params: wearDraftParams,
          body: wearDraftConfirmBody,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user);
        const { expectedVersion, ...turn } = request.body;
        const job = await confirmWearDraft(
          db(),
          request.params.game,
          request.params.actor,
          request.params.draft,
          turn,
          expectedVersion,
        );
        return reply.code(202).send({ job: toJobView(job) });
      },
    );

    app.get(
      "/games/:game/actors/:actor/visited-stages",
      {
        schema: {
          tags: ["actions"],
          summary: "列出 actor 去过的舞台",
          params: actorParams,
          response: {
            200: z.object({
              actor: z.object({ id: z.string(), name: z.string() }),
              visited: z.array(z.object({ stageId: z.string(), name: z.string() })),
            }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readVisitedStages(db(), request.params.game, request.params.actor);
      },
    );
  };
}
