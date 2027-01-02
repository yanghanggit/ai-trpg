/**
 * 开发期业务 API：一局的状态、玩家动作、回合推进、调试接管与排查。
 *
 * 这一层只做三件事：解析参数、校验身份、把调用交给 `game-ops`。
 * 输出与 `agent-game` 的命令信封一致，`agent:api` 因此可以逐命令对照。
 *
 * 开发期身份用会话令牌 `Authorization: Bearer <token>`（见 `routes/session.ts`）；
 * 路由不缓存世界状态，每次写入都基于数据库当前状态。
 */

import type { EmbeddingProvider } from "@ai-trpg/embedding/types";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { CONTENT_PACKS, getContentPack } from "../../seeds";
import { type ContentPack, parseContentPack } from "../content-pack";
import type { Database } from "../db/pool";
import { parseWorldContent } from "../game/world-definition";
import { buildDataOp } from "../game-ops/build";
import { listCorpseTasksOp } from "../game-ops/corpse-tasks";
import { listGamesOp } from "../game-ops/games";
import { readGameGraph } from "../game-ops/graph";
import {
  abandonGameOp,
  closeGameOp,
  createGameOp,
  deleteGameOp,
  readGameMessage,
  readGameMessages,
  readGameState,
  readStageMap,
} from "../game-ops/play";
import { readActorLog, readActorView } from "../game-ops/view";
import type { ChatCompletionService } from "../llm/protocol";
import { createActorRoutes } from "./actors";
import { HttpError } from "./errors";
import { gameParams, requireGameAccess, requireGameOwner } from "./game-shared";
import { createInspectRoutes } from "./inspect";
import { createJobRoutes } from "./jobs";
import { createPlanRoutes } from "./plans";
import { createPromptRoutes } from "./prompts";
import { createRecapRoutes } from "./recaps";
import { createRoundRoutes } from "./rounds";
import { actorLogSchema, actorViewSchema, gameMessageSchema } from "./schemas/client-view";
import { corpseTaskListSchema } from "./schemas/corpse-tasks";
import { gameGraphSchema } from "./schemas/graph";
import { gameStageMapSchema } from "./schemas/stage-map";
import { requireAdmin, requireUser } from "./session";
import { createSnapshotsRoutes } from "./snapshots";
import { createTurnRoutes } from "./turns";

const messageParams = gameParams.extend({ sequence: z.coerce.number().int().min(1) });

/** 活状态是内部投影，暂不在这里收窄；契约稳定后再补字段级 schema。 */
const stateSchema = z.unknown();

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
    turnClock: z.number(),
    roundClock: z.number(),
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
    droppedItems: z.array(buildRowSchema),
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

export type GameRouteOptions = {
  knowledgeProvider?: EmbeddingProvider;
  inferenceService?: ChatCompletionService;
};

/** 路由只拿一个数据库访问器：连接池由进程入口持有，测试与环境工具可以换成桩。 */
export function createGameRoutes(
  db: () => Database,
  options: GameRouteOptions = {},
): FastifyPluginAsyncZod {
  return async (app) => {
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
            "运行时状态（时刻、版本、消息、记忆、作业）不在这里。",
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
            "宣布与尸体外观/掉落的控制面投影；不属于行动轮的进度，也不表示谁该行动。" +
            "同一条任务记录触发它的 actor、回合顺位与收尾状态。",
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
          summary: "上帝视角的实体索引：舞台图、actor 与当前回合顺位",
          description:
            "舞台与 actor 摊平成两张表，靠 `stageId` 相连；回合顺位是另一张快照，没有进行中的行动轮就是 `null`。" +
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

    await app.register(createSnapshotsRoutes(db));
    await app.register(createRecapRoutes(db));
    await app.register(createPromptRoutes(db));
    await app.register(
      createActorRoutes(
        db,
        options.inferenceService === undefined
          ? {}
          : { inferenceService: options.inferenceService },
      ),
    );
    await app.register(createPlanRoutes(db));
    await app.register(createTurnRoutes(db));
    await app.register(createRoundRoutes(db));
    await app.register(createJobRoutes(db));
    await app.register(createInspectRoutes(db));
  };
}
