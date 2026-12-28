/**
 * 开发期业务 API：一局的状态、玩家动作、回合推进、调试接管与排查。
 *
 * 这一层只做三件事：解析参数、校验身份、把调用交给 `game-ops`。
 * 输出与 `agent-game` 的命令信封一致，`agent:api` 因此可以逐命令对照。
 *
 * 开发期身份用会话令牌 `Authorization: Bearer <token>`（见 `plugins/auth.ts`）；
 * 路由不缓存世界状态，每次写入都基于数据库当前状态。
 */

import type { EmbeddingProvider } from "@ai-trpg/embedding/types";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { CONTENT_PACKS, getContentPack } from "../../seeds";
import { type ContentPack, parseContentPack } from "../content-pack";
import type { Database } from "../db/pool";
import { findGame, getGameMeta } from "../game/persistence/games";
import {
  playerIdentityCognitionSchema,
  playerRouteCognitionSchema,
  playerTurnFields,
  playerWearActionSchema,
  requireTurnContent,
} from "../game/player/request";
import { parseWorldContent } from "../game/world-definition";
import {
  completeActionOrderOp,
  createActionOrderOp,
  readActionOrderOp,
  removeActionOrderOp,
} from "../game-ops/action-order";
import { enqueueAppearanceJobs } from "../game-ops/appearance-jobs";
import { buildDataOp } from "../game-ops/build";
import { submitIdentityCognition, submitRouteCognition } from "../game-ops/cognition";
import { enqueueCorpseTasks } from "../game-ops/corpse-jobs";
import { listCorpseTasksOp } from "../game-ops/corpse-tasks";
import { declareDeathsAndEnqueue } from "../game-ops/death-after-turn";
import {
  listSnapshotsOp,
  listStoriesOp,
  readSnapshotOp,
  readStoryOp,
  snapshotOp,
} from "../game-ops/debug-files";
import { canReadGame, listGamesOp } from "../game-ops/games";
import { readGameGraph } from "../game-ops/graph";
import { memoryOp, nameLeaksOp } from "../game-ops/inspect";
import { enqueueCompactJob, enqueueProbeJob } from "../game-ops/inspect-jobs";
import { cancelJob, listActiveJobsOp, listJobs, readJob, toJobView } from "../game-ops/jobs";
import { enqueuePlanCreate, enqueuePlanExecute } from "../game-ops/plan-jobs";
import { deleteTurnPlanOp, listTurnPlansOp, readTurnPlanOp } from "../game-ops/plans";
import {
  abandonGameOp,
  closeGameOp,
  createGameOp,
  deleteGameOp,
  readGameMessage,
  readGameMessages,
  readGameState,
  readStageMap,
  readVisitedStages,
  releaseControlOp,
  takeControlOp,
} from "../game-ops/play";
import { listPromptBundlesOp, readPromptBundleOp } from "../game-ops/prompts";
import { restoreSnapshotOp } from "../game-ops/restore";
import { enqueueStoryJob } from "../game-ops/story-jobs";
import {
  enqueueActorTurn,
  enqueuePassTurn,
  enqueuePlayerTurn,
  enqueueStageTurn,
  enqueueWorldTurn,
} from "../game-ops/turn-jobs";
import { readActorActions, readActorLog, readActorView } from "../game-ops/view";
import {
  abandonWearDraft,
  confirmWearDraft,
  createWearDraft,
  editWearDraft,
} from "../game-ops/wear-draft";
import { HttpError } from "../http-error";
import { isAdmin } from "../identity";
import { type AuthUser, requireAdmin, requireUser } from "../plugins/auth";
import { actionOrderSchema } from "./schemas/action-order";
import {
  actorLogSchema,
  actorViewSchema,
  gameMessageSchema,
  viewerActionSchema,
  viewerItemSchema,
  viewerSlotSchema,
  viewerStatSchema,
} from "./schemas/client-view";
import { corpseTaskListSchema, deathReportSchema } from "./schemas/corpse-tasks";
import { gameGraphSchema } from "./schemas/graph";
import { jobSchema, jobsOverviewSchema } from "./schemas/jobs";
import { gameMemorySchema } from "./schemas/memory";
import { gameStageMapSchema } from "./schemas/stage-map";

const gameParams = z.object({ game: z.string().trim().min(1) });
const actorParams = gameParams.extend({ actor: z.string().trim().min(1) });
const messageParams = gameParams.extend({ sequence: z.coerce.number().int().min(1) });
const actionOrderParams = gameParams.extend({ order: z.string().trim().min(1) });
const jobParams = gameParams.extend({ job: z.string().trim().min(1) });
const snapshotParams = gameParams.extend({ snapshot: z.string().trim().min(1) });
const promptBundleParams = gameParams.extend({ bundle: z.string().trim().min(1) });
const planParams = gameParams.extend({ plan: z.string().trim().min(1) });
const storyParams = gameParams.extend({ story: z.string().trim().min(1) });
const jobsQuery = z.object({
  /** 默认只列活跃作业；`all` 连历史一起列（排查用）。 */
  status: z.enum(["active", "all"]).optional(),
  /** 只要更新时间晚于这个时刻的作业；断线重连补查用。 */
  updatedSince: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** 活状态是内部投影，暂不在这里收窄；契约稳定后再补字段级 schema。 */
const stateSchema = z.unknown();

const actorTurnResponse = z.record(z.string(), z.unknown());

/** 局列表一行：够回答「有哪些局、跑到哪、现在有没有运行中的作业」。 */
const gameSummarySchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    ownerId: z.string(),
    ownerUsername: z.string(),
    worldName: z.string().nullable(),
    name: z.string(),
    status: z.enum(["active", "closed"]),
    /** 运维关闭字段；只有 admin 能看到原因。 */
    closedAt: z.iso.datetime().nullable(),
    closedBy: z.string().nullable(),
    closeReason: z.string().nullable(),
    /** 局主放弃存档的时间；仅 admin 可见。 */
    abandonedAt: z.iso.datetime().nullable(),
    contentVersion: z.string(),
    version: z.number(),
    clock: z.number(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "GameSummary" });

/** 建局数据：集合的形状固定，行是原始列，值不收窄。 */
const buildRowSchema = z.record(z.string(), z.unknown());
const gameBuildSchema = z
  .object({
    game: buildRowSchema.nullable(),
    world: buildRowSchema.nullable(),
    stages: z.array(buildRowSchema),
    stagePassages: z.array(buildRowSchema),
    actors: z.array(buildRowSchema),
    actorSignatures: z.array(buildRowSchema),
    actorSignatureNames: z.array(buildRowSchema),
    actorItems: z.array(buildRowSchema),
    dropBagItems: z.array(buildRowSchema),
    stageItems: z.array(buildRowSchema),
    gamePlayers: z.array(buildRowSchema),
  })
  .meta({ id: "GameBuild" });

const listGamesQuery = z.object({
  status: z.enum(["active", "closed"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const createBody = z.object({
  seed: z.string().trim().min(1).optional(),
  world: z.unknown().optional(),
  /** 与内联 world 配套的知识库；提供则建局前按需同步。 */
  knowledge: z.unknown().optional(),
  personalKnowledge: z.unknown().optional(),
  speechExamples: z.unknown().optional(),
  name: z.string().trim().min(1).optional(),
  slug: z.string().trim().min(1).optional(),
});

const closeGameBody = z.object({
  reason: z.string().trim().min(1, "需要关闭原因").max(200, "关闭原因最多 200 字"),
});

/**
 * 一条请求入队一个回合：一个 actor、一个舞台，或一个 world 占位收轮。
 *
 * `expectedVersion` 是客户端读到的那份视图的版本，执行开始时才比对——入队到开跑之间
 * 世界可能已经被别的回合改过。
 */
const turnVersionBody = {
  expectedVersion: z.number().int().min(0).optional(),
};

/** agent 回合：body 只有版本，actor 在路径上。 */
const agentTurnBody = z.object({ ...turnVersionBody });

/** 空回合：在顺位上记一笔「轮到过他」，不产生动作。 */
const passTurnBody = z.object({
  actors: z.array(z.string().trim().min(1)).min(1, "需要至少一个 actor 名"),
  ...turnVersionBody,
});

const stageTurnBody = z.object({
  stage: z.string().trim().min(1, "需要 stageId 或 stageName"),
  ...turnVersionBody,
});

/** 玩家回合的入队形状：一批有序动作；空回合走 `/turns/pass`。 */
const playerTurnBody = z
  .object({
    ...playerTurnFields,
    ...turnVersionBody,
  })
  .superRefine(requireTurnContent);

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

const appearanceTurnBody = z.object({
  actors: z.array(z.string().trim().min(1)).min(1, "需要至少一个 actor 名"),
});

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

const storyEntrySchema = z
  .object({
    name: z.string(),
    createdAt: z.string(),
    title: z.string(),
    version: z.number().nullable(),
    rounds: z.number().nullable(),
    path: z.string(),
  })
  .meta({ id: "GameStoryEntry" });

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

/**
 * 定位一局并要求调用者能读它：未放弃局的局主，或运维。
 *
 * 读与推进走这一条，以角色身份写入走 `requireGameOwner`——两个门分开，是因为
 * 「能看这一局」与「能替这一局里的人做决定」不是同一种权限。
 *
 * slug 仅在同一局主内唯一，`findGame` 在跨用户重名时会失败——那是正确行为，
 * 客户端应改用 id。
 */
export async function requireGameAccess(
  db: Database,
  gameRef: string,
  user: AuthUser,
): Promise<void> {
  const game = await findGame(db, gameRef);
  if (!game) {
    throw new HttpError(404, "not_found", `游戏不存在: ${gameRef}`);
  }
  // 可见性判据只写一遍（`canReadGame`）：列表与路由同一个函数。
  if (!canReadGame(game, user)) {
    throw new HttpError(403, "forbidden", "无权访问该局");
  }
}

/** 以角色身份写入的门：只有局主能过，运维不能；已放弃的存档只允许再次调用放弃。 */
export async function requireGameOwner(
  db: Database,
  gameRef: string,
  user: AuthUser,
  options: { allowAbandoned?: boolean } = {},
): Promise<void> {
  const game = await findGame(db, gameRef);
  if (!game) {
    throw new HttpError(404, "not_found", `游戏不存在: ${gameRef}`);
  }
  if (game.ownerId !== user.id) {
    throw new HttpError(403, "forbidden", "以角色身份行动只属于局主");
  }
  if (options.allowAbandoned !== true && game.abandonedAt !== null) {
    throw new HttpError(403, "forbidden", "存档已放弃");
  }
}

/** 运维只读：admin 不得推进任何回合。 */
function guardAdvanceRight(user: AuthUser): void {
  if (isAdmin(user.username)) {
    throw new HttpError(403, "forbidden", "运维只读，不能推进回合");
  }
}

function parseSplitNames(raw: string | undefined): string[] {
  if (raw === undefined) {
    return [];
  }
  return raw
    .split(/[,，\s]+/)
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

export type GameRouteOptions = {
  knowledgeProvider?: EmbeddingProvider;
};

/** 路由只拿一个数据库访问器：连接池由进程入口持有，测试与环境工具可以换成桩。 */
export function createGameRoutes(
  db: () => Database,
  options: GameRouteOptions = {},
): FastifyPluginAsyncZod {
  return async (app) => {
    // ------------------------------------------------------------ 建局与读取

    app.post(
      "/games",
      {
        schema: {
          tags: ["games"],
          summary: "建一局",
          description:
            "内容来源二选一：内置种子名，或内联 world JSON（可附带内容包 knowledge / personalKnowledge / speechExamples）；带知识库的来源建局前按需同步向量库。",
          body: createBody,
          response: { 200: z.object({ view: actorViewSchema }) },
        },
      },
      async (request) => {
        const body = request.body;
        const user = await requireUser(db(), request);
        if ((body.seed === undefined) === (body.world === undefined)) {
          throw new HttpError(400, "invalid_request", "seed 与 world 必须二选一");
        }
        if (
          body.seed !== undefined &&
          (body.knowledge !== undefined ||
            body.personalKnowledge !== undefined ||
            body.speechExamples !== undefined)
        ) {
          throw new HttpError(
            400,
            "invalid_request",
            "seed 已自带知识库，不能再传 knowledge、personalKnowledge 或 speechExamples",
          );
        }
        if (
          (body.personalKnowledge !== undefined || body.speechExamples !== undefined) &&
          body.knowledge === undefined
        ) {
          throw new HttpError(
            400,
            "invalid_request",
            "personalKnowledge / speechExamples 需要同时提供 knowledge",
          );
        }
        let pack: ContentPack | undefined;
        let world: ReturnType<typeof parseWorldContent>;
        if (body.seed !== undefined) {
          pack = parseContentPack(getContentPack(body.seed));
          world = pack.world;
        } else if (body.knowledge !== undefined) {
          pack = parseContentPack({
            world: body.world,
            knowledge: body.knowledge,
            ...(body.personalKnowledge === undefined
              ? {}
              : { personalKnowledge: body.personalKnowledge }),
            ...(body.speechExamples === undefined ? {} : { speechExamples: body.speechExamples }),
          });
          world = pack.world;
        } else {
          world = parseWorldContent(body.world);
        }
        const knowledgeSource =
          body.seed !== undefined
            ? `seed:${body.seed}`
            : pack !== undefined
              ? "http:content-pack"
              : undefined;
        const created = await createGameOp(
          db(),
          {
            username: user.username,
            world,
            ...(pack === undefined
              ? {}
              : {
                  knowledge: pack.knowledge,
                  ...(pack.personalKnowledge === undefined
                    ? {}
                    : { personalKnowledge: pack.personalKnowledge }),
                  ...(pack.speechExamples === undefined
                    ? {}
                    : { speechExamples: pack.speechExamples }),
                }),
            ...(knowledgeSource === undefined ? {} : { knowledgeSource }),
            ...(body.name === undefined ? {} : { name: body.name }),
            ...(body.slug === undefined ? {} : { slug: body.slug }),
          },
          {
            logger: request.log,
            ...(options.knowledgeProvider === undefined
              ? {}
              : { knowledgeProvider: options.knowledgeProvider }),
          },
        );
        return readActorView(db(), created.state.game.slug);
      },
    );

    // 建局数据：一次性写下的那批行，运行时状态不在这里。
    app.get(
      "/games/:game/build",
      {
        schema: {
          tags: ["games"],
          summary: "建局物化的原始数据",
          description:
            "world / stage / 通路 / actor / 形态 / 道具 / 玩家归属的原始行，不做字段挑选。" +
            "运行时状态（clock、version、消息、记忆、作业）不在这里。",
          params: gameParams,
          response: { 200: gameBuildSchema },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return buildDataOp(db(), request.params.game);
      },
    );

    // 控制面的局列表：写的是「这一局跑到哪」，不是世界内容。
    app.get(
      "/games",
      {
        schema: {
          tags: ["games"],
          summary: "列出局（运维看全库，其他人只看自己名下未放弃的局）",
          description:
            "按更新时间倒序。运维身份看全库（含局主已放弃的局），其他人只看自己名下未放弃的局——" +
            "所以这里不按局主筛选。这一局此刻在跑什么作业，看 `GET /games/{game}/jobs`。",
          querystring: listGamesQuery,
          response: { 200: z.object({ games: z.array(gameSummarySchema) }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        return listGamesOp(db(), user, request.query);
      },
    );

    app.get(
      "/games/content-packs",
      {
        schema: {
          tags: ["games"],
          summary: "可用的内置内容包",
          response: { 200: z.object({ packs: z.array(z.string()) }) },
        },
      },
      async (request) => {
        await requireUser(db(), request);
        return { packs: Object.keys(CONTENT_PACKS) };
      },
    );

    app.post(
      "/games/:game/abandon",
      {
        schema: {
          tags: ["games"],
          summary: "局主放弃存档（数据保留；有活跃作业时 409）",
          description:
            "把这一局从局主的列表与访问中隐藏，数据与生命周期状态不变；重复放弃返回 abandoned:false。",
          params: gameParams,
          response: { 200: z.object({ abandoned: z.boolean() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameOwner(db(), request.params.game, user, { allowAbandoned: true });
        return abandonGameOp(db(), request.params.game);
      },
    );

    /**
     * 运维关闭一局：生命周期唯一的转移点，只对运维开放。
     *
     * 关闭对局主完全静默：不写公共事件、不写任何 agent memory，只改 games 行与版本。
     * 已关闭的局再关闭返回 `closed: false`，不是错误——运维重试不该看到失败。
     */
    app.post(
      "/games/:game/close",
      {
        schema: {
          tags: ["games"],
          summary: "运维关闭一局（admin-only；对局主静默）",
          description:
            "只接受关闭原因。不写公共事件、不写记忆；关闭原因只在 admin 的局列表里可见。",
          params: gameParams,
          body: closeGameBody,
          response: { 200: z.object({ closed: z.boolean() }) },
        },
      },
      async (request) => {
        const user = await requireAdmin(db(), request);
        return closeGameOp(db(), request.params.game, {
          reason: request.body.reason,
          closedBy: user.username,
        });
      },
    );

    /** 删局：一行级联清场，不留归档；轨迹文件是旁路，不跟着删。只对运维开放。 */
    app.delete(
      "/games/:game",
      {
        schema: {
          tags: ["games"],
          summary: "删除一局（admin-only，级联清场，不可恢复）",
          params: gameParams,
          response: { 200: z.object({ deleted: z.string(), slug: z.string() }) },
        },
      },
      async (request) => {
        await requireAdmin(db(), request);
        return deleteGameOp(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game",
      {
        schema: {
          tags: ["games"],
          summary: "读取一局的观看者投影",
          description:
            "客户端读模型：默认取玩家操控的角色，`actor` 可指定别的观看者。查询参数是开发期接口，正式客户端不带它。",
          params: gameParams,
          querystring: z.object({ actor: z.string().trim().min(1).optional() }),
          response: { 200: z.object({ view: actorViewSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readActorView(db(), request.params.game, request.query.actor);
      },
    );

    // 感知日志：角色经历过的事，来自他自己的记忆。客户端暂不展示，端点先留着。
    app.get(
      "/games/:game/log",
      {
        schema: {
          tags: ["games"],
          summary: "读取某个观看者的感知日志",
          description:
            "从该角色的记忆里挑出他真正收到的几类，按发生顺序。客户端暂不展示：它是回看用的，不是主页要的。",
          params: gameParams,
          querystring: z.object({ actor: z.string().trim().min(1).optional() }),
          response: { 200: z.object({ log: actorLogSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readActorLog(db(), request.params.game, request.query.actor);
      },
    );

    // 这个角色此刻能用的动作：客户端摆动作面板时要的那一份。
    app.get(
      "/games/:game/actors/:actor/actions",
      {
        schema: {
          tags: ["games"],
          summary: "读取某个角色此刻可用的动作",
          description:
            "固有动作 ∪ 槽位携带 ∪ 持有携带，与提示词、工具表同源；候选（目标 / 道具 / 槽位 / 舞台 / 锚点 / 舞台道具）一律是观察者称呼。表单级参数不在这里。",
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

    // 控制面投影（上帝视角、带名字）：agent:api 与排查用，不是客户端契约。
    app.get(
      "/games/:game/state",
      {
        schema: {
          tags: ["games"],
          summary: "读取一局的完整状态",
          description: "上帝视角的活状态；客户端用 `/games/{game}` 的观看者投影。",
          params: gameParams,
          response: { 200: z.object({ state: stateSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readGameState(db(), request.params.game);
      },
    );

    // 图谱（上帝视角、带名字）：控制台画「世界 → 舞台 → actor → 道具」的实体索引。
    app.get(
      "/games/:game/corpse-tasks",
      {
        schema: {
          tags: ["games"],
          summary: "列出尸体任务",
          description:
            "宣布与尸体外观/掉落的控制面投影；不参与行动顺位，也不表示谁该行动。" +
            "同一条任务记录触发它的 actor、顺位与收尾状态。",
          params: gameParams,
          response: { 200: corpseTaskListSchema },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return listCorpseTasksOp(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game/graph",
      {
        schema: {
          tags: ["games"],
          summary: "上帝视角的实体索引：舞台图、actor 与当前顺位",
          description:
            "舞台与 actor 摊平成两张表，靠 `stageId` 相连；顺位是另一张快照，没有进行中的就是 `null`。" +
            "不带公共事件流与世界级提示词——它随长局无界增长，不该混进一屏能读完的图谱。" +
            "叶子实体（道具、装备、属性）原样透传。",
          params: gameParams,
          response: { 200: gameGraphSchema },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readGameGraph(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game/messages",
      {
        schema: {
          tags: ["games"],
          summary: "按序号增量读公共事件流",
          params: gameParams,
          querystring: z.object({
            after: z.coerce.number().int().min(0).optional(),
            limit: z.coerce.number().int().min(1).optional(),
          }),
          response: {
            200: z.object({
              messages: z.array(gameMessageSchema),
              messageCursor: z.number(),
            }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readGameMessages(db(), request.params.game, request.query);
      },
    );

    app.get(
      "/games/:game/messages/:sequence",
      {
        schema: {
          tags: ["games"],
          summary: "按序号读一条公共事件（带受众）",
          params: messageParams,
          response: {
            200: z.object({
              message: gameMessageSchema,
              audience: z.enum(["stage", "private"]),
            }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readGameMessage(db(), request.params.game, request.params.sequence);
      },
    );

    app.get(
      "/games/:game/stage-map",
      {
        schema: {
          tags: ["games"],
          summary: "按舞台列出在场的人（带 id）",
          params: gameParams,
          response: { 200: gameStageMapSchema },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readStageMap(db(), request.params.game);
      },
    );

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
            "事件、记忆、顺位与回合账，保留角色控制绑定，实体 id 全部换新；作业不还原。" +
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

    app.post(
      "/games/:game/story",
      {
        schema: {
          tags: ["games"],
          summary: "入队一次故事总结（异步跑，落盘到 var/stories）",
          description:
            "多轮 LLM 与落盘都在作业里完成：请求只回作业 id，结果里带文件路径与读数。" +
            "作业不等于回合——不写 clock、不动 version、不落回合账。同一局同一时刻只跑一份。",
          params: gameParams,
          response: { 202: z.object({ job: jobSchema }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        const game = await getGameMeta(db(), request.params.game);
        const job = await enqueueStoryJob(db(), game.id);
        if (job === null) {
          throw new HttpError(409, "invalid_state", "这一局的故事总结正在跑，等它结束再试");
        }
        return reply.code(202).send({ job: toJobView(job) });
      },
    );

    app.get(
      "/games/:game/stories",
      {
        schema: {
          tags: ["games"],
          summary: "列出这一局的故事总结（磁盘上的 .md）",
          description: "目录是平的，靠文件头里的 `- slug:` 认领；按生成时间倒序。",
          params: gameParams,
          response: {
            200: z.object({ dir: z.string(), stories: z.array(storyEntrySchema) }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return listStoriesOp(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game/stories/:story",
      {
        schema: {
          tags: ["games"],
          summary: "读一份故事总结的原文",
          params: storyParams,
          response: {
            200: z.object({ name: z.string(), path: z.string(), content: z.string() }),
          },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readStoryOp(db(), request.params.game, request.params.story);
      },
    );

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

    // ------------------------------------------------- 玩家动作与调试接管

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
            "只写自己的称呼认知，不占回合、不推进时刻、不写公共事件。" +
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
            "只写自己的路线认知，不占回合、不推进时刻、不写公共事件。" +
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

    // ------------------------------------------------ 换装草稿（临时 KV，不进快照）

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

    // ------------------------------------------------------------ 计划（待执行回合）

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

    // ------------------------------------------------------------ 回合推进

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
      "/games/:game/turns/pass",
      {
        schema: {
          tags: ["turns"],
          summary: "入队空回合：按舞台拆成作业，立刻返回",
          description:
            "替没有动作可落的格子收账（死者、回合被拒的兜底）；活人主动跳过走 `wait` 动作。" +
            "只允许当前顺位里尚未走过的 actor；不在快照或已收尾顺位直接拒绝。" +
            "不产生动作与事件，只推进时刻并记一笔；空回合也要模型（到期效果结算、外观重算），所以走作业。",
          params: gameParams,
          body: passTurnBody,
          response: { 202: z.object({ jobs: z.array(jobSchema) }) },
        },
      },
      async (request, reply) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        guardAdvanceRight(user);
        const jobs = await enqueuePassTurn(db(), request.params.game, request.body);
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
            "游戏编排用它给一条顺位收尾。当前不运行世界模型，也不写记忆或公共事件；" +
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

    // ------------------------------------------------------------ 行动顺位

    app.post(
      "/games/:game/action-orders",
      {
        schema: {
          tags: ["action-orders"],
          summary: "开一条行动顺位：写下此刻按敏捷排好的快照",
          params: gameParams,
          // 布局在开的时候选：`line` 一条线，`lanes` 每个舞台一条。不传就是 `line`。
          body: z.object({ strategy: z.enum(["line", "lanes"]).nullish() }).nullish(),
          response: { 200: z.object({ order: actionOrderSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return createActionOrderOp(db(), request.params.game, request.body?.strategy ?? undefined);
      },
    );

    app.get(
      "/games/:game/action-orders/current",
      {
        schema: {
          tags: ["action-orders"],
          summary: "读当前进行中的行动顺位（快照 + 折出来的读数）",
          params: gameParams,
          response: { 200: z.object({ order: actionOrderSchema.nullable() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readActionOrderOp(db(), request.params.game);
      },
    );

    app.get(
      "/games/:game/action-orders/:order",
      {
        schema: {
          tags: ["action-orders"],
          summary: "按 id 读一条行动顺位（含已完成的）",
          params: actionOrderParams,
          response: { 200: z.object({ order: actionOrderSchema.nullable() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return readActionOrderOp(db(), request.params.game, request.params.order);
      },
    );

    app.post(
      "/games/:game/action-orders/:order/complete",
      {
        schema: {
          tags: ["action-orders"],
          summary: "完成一条行动顺位",
          params: actionOrderParams,
          response: { 200: z.object({ order: actionOrderSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return completeActionOrderOp(db(), request.params.game, request.params.order);
      },
    );

    app.delete(
      "/games/:game/action-orders/:order",
      {
        schema: {
          tags: ["action-orders"],
          summary: "移除一条行动顺位",
          params: actionOrderParams,
          response: { 200: z.object({ removed: z.string() }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        await requireGameAccess(db(), request.params.game, user);
        return removeActionOrderOp(db(), request.params.game, request.params.order);
      },
    );

    // ------------------------------------------------------------ 作业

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

    // ------------------------------------------------------------ 排查与维护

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
