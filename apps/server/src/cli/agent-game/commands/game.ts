/**
 * 建局、读状态与生命周期：`create` / `snapshot-restore` / `status` / `stage-map` /
 * `snapshot` / `recap` / `close` / `delete`。
 *
 * 读命令不调用 LLM、不改状态；`create` 必须显式给出内容来源，不做隐式默认。
 * `snapshot-restore` 从快照分叉出新局，源局自动放弃隐藏；顺位、回合账与角色控制绑定随快照还原，
 * 作业不还原。
 * `close` 与 `delete` 是开发/运维手段：关闭保留档案，删除清场重建。
 */

import { readFile } from "node:fs/promises";
import { DEFAULT_DEVELOPER_USERNAME } from "@ai-trpg/shared";
import type { Command } from "commander";
import { z } from "zod";
import { CONTENT_PACKS, getContentPack } from "../../../../seeds";
import { type ContentPack, parseContentPack, readContentPackFile } from "../../../content-pack";
import { DEEPSEEK_SERVICE } from "../../../deepseek/client";
import { parseWorldContent } from "../../../game/world-definition";
import type { World } from "../../../game/world-definition/types";
import {
  closeGameOp,
  createGameOp,
  deleteGameOp,
  readGameMessage,
  readGameMessages,
  readGameState,
  readStageMap,
} from "../../../game-ops/play";
import { restoreSnapshotOp } from "../../../game-ops/restore";
import { recapOp, snapshotOp } from "../../../game-ops/var-file-ops";
import { readActorLog, readActorView } from "../../../game-ops/view";
import { ADMIN_USER } from "../../../identity";
import { gameOption, optionalOption, requiredOption } from "../../args";
import { UsageError } from "../../errors";
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "建局与读取";

const createInput = z.object({
  /** 局主：缺省是开发者。 */
  user: z.string().trim().min(1).optional(),
  seed: z.string().trim().min(1).optional(),
  contentFile: z.string().trim().min(1).optional(),
  worldFile: z.string().trim().min(1).optional(),
  world: z.string().optional(),
  name: z.string().trim().min(1).optional(),
  slug: z.string().trim().min(1).optional(),
});

type CreateInput = z.infer<typeof createInput>;

function parseJson(raw: string, source: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new UsageError(`${source} 不是合法 JSON`);
  }
}

type LoadedCreateContent = {
  world: World;
  knowledge?: ContentPack["knowledge"];
  personalKnowledge?: ContentPack["personalKnowledge"];
  speechExamples?: ContentPack["speechExamples"];
  knowledgeSource?: string;
};

/** 内容来源四选一；种子与内容包带知识库，只给 world 的来源没有知识库。 */
async function loadCreateContent(input: CreateInput): Promise<LoadedCreateContent> {
  const sources = [input.seed, input.contentFile, input.worldFile, input.world].filter(
    (value) => value !== undefined,
  );
  if (sources.length === 0) {
    throw new UsageError("create 需要 --seed、--content-file、--world-file 或 --world 之一");
  }
  if (sources.length > 1) {
    throw new UsageError("create 的 --seed、--content-file、--world-file、--world 只能四选一");
  }
  if (input.seed !== undefined) {
    const pack = parseContentPack(getContentPack(input.seed));
    return {
      world: pack.world,
      knowledge: pack.knowledge,
      ...(pack.personalKnowledge === undefined
        ? {}
        : { personalKnowledge: pack.personalKnowledge }),
      ...(pack.speechExamples === undefined ? {} : { speechExamples: pack.speechExamples }),
      knowledgeSource: `seed:${input.seed}`,
    };
  }
  if (input.contentFile !== undefined) {
    const pack = await readContentPackFile(input.contentFile);
    return {
      world: pack.world,
      knowledge: pack.knowledge,
      ...(pack.personalKnowledge === undefined
        ? {}
        : { personalKnowledge: pack.personalKnowledge }),
      ...(pack.speechExamples === undefined ? {} : { speechExamples: pack.speechExamples }),
      knowledgeSource: `file:${input.contentFile}`,
    };
  }
  const raw =
    input.worldFile !== undefined
      ? parseJson(await readFile(input.worldFile, "utf8"), `--world-file ${input.worldFile}`)
      : parseJson(input.world ?? "", "--world");
  return { world: parseWorldContent(raw) };
}

export function registerGameCommands(program: Command, ctx: CommandContext): void {
  addCommand(program, ctx, {
    name: "create",
    group: GROUP,
    summary: "用种子 / 内容包 / world JSON 建一局",
    options: [
      optionalOption("--user <username>", "局主用户名，默认用开发者身份"),
      optionalOption("--seed <name>", `内置内容包：${Object.keys(CONTENT_PACKS).join(" / ")}`),
      optionalOption("--content-file <path>", "内容包 JSON（含 world 与 knowledge）"),
      optionalOption("--world-file <path>", "只含 world 的 JSON 文件"),
      optionalOption("--world <json>", "内联 world JSON"),
      optionalOption("--name <gameName>", "局名"),
      optionalOption("--slug <slug>", "局 slug"),
    ],
    schema: createInput,
    run: async (input, ctx) => {
      const content = await loadCreateContent(input);
      return ctx.db((db) =>
        createGameOp(
          db,
          {
            username: input.user ?? DEFAULT_DEVELOPER_USERNAME,
            ...content,
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.slug === undefined ? {} : { slug: input.slug }),
          },
          { logger: ctx.log() },
        ),
      );
    },
  });

  addCommand(program, ctx, {
    name: "close",
    group: GROUP,
    summary: "运维关闭一局（开发期直接写库；对局主静默，可重试）",
    options: [
      gameOption(),
      requiredOption("--reason <text>", "运维关闭原因，写进 games.close_reason"),
    ],
    schema: z.object({
      game: z.string(),
      reason: z.string().trim().min(1, "需要 --reason <text>"),
    }),
    run: async (input, ctx) =>
      ctx.db((db) =>
        closeGameOp(db, input.game, {
          reason: input.reason,
          closedBy: ADMIN_USER.username,
        }),
      ),
  });

  addCommand(program, ctx, {
    name: "delete",
    group: GROUP,
    summary: "删除一局（级联清场，不可恢复）",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, ctx) => ctx.db((db) => deleteGameOp(db, input.game)),
  });

  addCommand(program, ctx, {
    name: "status",
    group: GROUP,
    summary: "读取一局的完整状态",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, ctx) => ctx.db((db) => readGameState(db, input.game)),
  });

  addCommand(program, ctx, {
    name: "view",
    group: GROUP,
    summary: "读取一局的观看者投影（默认看默认可控角色）",
    options: [gameOption(), optionalOption("--actor <ref>", "换一个观看者，默认用默认可控角色")],
    schema: z.object({ game: z.string(), actor: z.string().trim().min(1).optional() }),
    run: async (input, ctx) => ctx.db((db) => readActorView(db, input.game, input.actor)),
  });

  addCommand(program, ctx, {
    name: "log",
    group: GROUP,
    summary: "读取一局的感知日志（默认看默认可控角色）",
    options: [gameOption(), optionalOption("--actor <ref>", "换一个观看者，默认用默认可控角色")],
    schema: z.object({ game: z.string(), actor: z.string().trim().min(1).optional() }),
    run: async (input, ctx) => ctx.db((db) => readActorLog(db, input.game, input.actor)),
  });

  addCommand(program, ctx, {
    name: "message",
    group: GROUP,
    summary: "按序号读一条公共事件（带受众）",
    options: [gameOption(), requiredOption("--sequence <n>", "事件序号，从 1 开始")],
    schema: z.object({ game: z.string(), sequence: z.coerce.number().int().min(1) }),
    run: async (input, ctx) => ctx.db((db) => readGameMessage(db, input.game, input.sequence)),
  });

  addCommand(program, ctx, {
    name: "messages",
    group: GROUP,
    summary: "按序号增量读公共事件流",
    options: [
      gameOption(),
      optionalOption("--after <sequence>", "只读序号大于它的消息，默认从头"),
      optionalOption("--limit <count>", "单次条数上限"),
    ],
    schema: z.object({
      game: z.string(),
      after: z.coerce.number().int().min(0).optional(),
      limit: z.coerce.number().int().min(1).optional(),
    }),
    run: async (input, ctx) =>
      ctx.db((db) =>
        readGameMessages(db, input.game, {
          ...(input.after === undefined ? {} : { after: input.after }),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
        }),
      ),
  });

  addCommand(program, ctx, {
    name: "stage-map",
    group: GROUP,
    summary: "按舞台列出 actor 名字",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, ctx) => ctx.db((db) => readStageMap(db, input.game)),
  });

  addCommand(program, ctx, {
    name: "snapshot",
    group: GROUP,
    summary: "把当前局落成文件快照",
    options: [gameOption(), optionalOption("--root <dir>", "快照根目录，默认仓库 var 下")],
    schema: z.object({ game: z.string(), root: z.string().trim().min(1).optional() }),
    run: async (input, ctx) =>
      ctx.db((db) =>
        snapshotOp(db, input.game, input.root === undefined ? {} : { root: input.root }),
      ),
  });

  addCommand(program, ctx, {
    name: "snapshot-restore",
    group: GROUP,
    summary: "从一份快照分叉出一局新游戏（源局自动放弃隐藏）",
    options: [
      gameOption(),
      requiredOption(
        "--snapshot <snapshotId>",
        "快照 id，即 snapshot 命令返回的 manifest.snapshotId",
      ),
      optionalOption("--name <gameName>", "新局名，默认用快照里的局名"),
      optionalOption("--slug <slug>", "新局 slug，默认由局名与 gameId 派生"),
      optionalOption("--user <username>", "新局局主，默认用快照里的局主"),
      optionalOption("--root <dir>", "快照根目录，默认仓库 var 下"),
    ],
    schema: z.object({
      game: z.string(),
      snapshot: z.string().trim().min(1, "需要 --snapshot <snapshotId>"),
      name: z.string().trim().min(1).optional(),
      slug: z.string().trim().min(1).optional(),
      user: z.string().trim().min(1).optional(),
      root: z.string().trim().min(1).optional(),
    }),
    run: async (input, ctx) =>
      ctx.db((db) =>
        restoreSnapshotOp(
          db,
          input.game,
          input.snapshot,
          {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.slug === undefined ? {} : { slug: input.slug }),
            ...(input.user === undefined ? {} : { username: input.user }),
          },
          input.root === undefined ? {} : { root: input.root },
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "recap",
    group: GROUP,
    summary: "跑一次本局回顾并落盘",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, ctx) =>
      ctx.db((db) => recapOp(db, input.game, { service: DEEPSEEK_SERVICE })),
  });
}
