/**
 * 建局与读取：与 `agent-game` 同名同参数，执行体换成 HTTP。
 *
 * `--content-file` / `--world-file` 在本地读取后内联成 `world` 发给服务端：
 * 服务端不读调用方的文件系统。
 */

import { readFile } from "node:fs/promises";
import type { Command } from "commander";
import { z } from "zod";
import { gameOption, optionalOption, positiveIntArg, requiredOption } from "../../args";
import { UsageError } from "../../errors";
import { addApiCommand } from "../command";
import { runJob } from "../jobs";

const GROUP = "建局与读取";

const createInput = z.object({
  seed: z.string().trim().min(1).optional(),
  contentFile: z.string().trim().min(1).optional(),
  worldFile: z.string().trim().min(1).optional(),
  world: z.string().optional(),
  name: z.string().trim().min(1).optional(),
  slug: z.string().trim().min(1).optional(),
});

const listGamesInput = z.object({
  status: z.enum(["active", "closed"]).optional(),
  limit: positiveIntArg("--limit").optional(),
});

const snapshotInput = z.object({
  game: z.string(),
  snapshot: z.string().trim().min(1, "需要 --snapshot <snapshotId>"),
});

const snapshotReadInput = snapshotInput.extend({
  part: z.string().trim().min(1).optional(),
});

type CreateInput = z.infer<typeof createInput>;

async function readJson(path: string, label: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    throw new UsageError(`${label} 读取或解析失败: ${path}（${String(error)}）`);
  }
}

/** 内容来源四选一；内容包连同知识库发送，由服务端按需同步。 */
async function createBody(input: CreateInput): Promise<Record<string, unknown>> {
  const sources = [input.seed, input.contentFile, input.worldFile, input.world].filter(
    (value) => value !== undefined,
  );
  if (sources.length === 0) {
    throw new UsageError("create 需要 --seed、--content-file、--world-file 或 --world 之一");
  }
  if (sources.length > 1) {
    throw new UsageError("create 的 --seed、--content-file、--world-file、--world 只能四选一");
  }
  if (input.contentFile !== undefined) {
    const pack = (await readJson(input.contentFile, "--content-file")) as {
      world?: unknown;
      knowledge?: unknown;
      personalKnowledge?: unknown;
      speechExamples?: unknown;
    };
    if (pack.world === undefined) {
      throw new UsageError("--content-file 缺少 world");
    }
    return {
      world: pack.world,
      ...(pack.knowledge === undefined ? {} : { knowledge: pack.knowledge }),
      ...(pack.personalKnowledge === undefined
        ? {}
        : { personalKnowledge: pack.personalKnowledge }),
      ...(pack.speechExamples === undefined ? {} : { speechExamples: pack.speechExamples }),
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.slug === undefined ? {} : { slug: input.slug }),
    };
  }
  if (input.worldFile !== undefined) {
    return {
      world: await readJson(input.worldFile, "--world-file"),
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.slug === undefined ? {} : { slug: input.slug }),
    };
  }
  if (input.world !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.world);
    } catch {
      throw new UsageError("--world 不是合法 JSON");
    }
    return {
      world: parsed,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.slug === undefined ? {} : { slug: input.slug }),
    };
  }
  return {
    seed: input.seed,
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.slug === undefined ? {} : { slug: input.slug }),
  };
}

export function registerGameCommands(program: Command): void {
  addApiCommand(program, {
    name: "create",
    group: GROUP,
    summary: "用种子 / world JSON 建一局",
    options: [
      optionalOption("--seed <name>", "内置内容包名；先跑 content-packs 看可用值"),
      optionalOption("--content-file <path>", "内容包 JSON（含 world 与 knowledge）"),
      optionalOption("--world-file <path>", "只含 world 的 JSON 文件"),
      optionalOption("--world <json>", "内联 world JSON"),
      optionalOption("--name <gameName>", "局名"),
      optionalOption("--slug <slug>", "局 slug"),
    ],
    schema: createInput,
    run: async (input, client) => {
      const body = await createBody(input);
      const created = (await client.call({ method: "POST", path: "/games", body })) as {
        view?: { game?: { slug?: string } };
      };
      const slug = created.view?.game?.slug;
      if (slug === undefined) {
        throw new Error("建局响应缺少 view.game.slug");
      }
      // 建局返回客户端投影；同一命令要与 agent-game 输出同样的 `{ state }`，所以再读一次控制面。
      return (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(slug)}/state`,
      })) as Record<string, unknown>;
    },
  });

  addApiCommand(program, {
    name: "content-packs",
    group: GROUP,
    summary: "列出服务端可用的内置内容包",
    schema: z.object({}),
    run: async (_input, client) =>
      (await client.call({ method: "GET", path: "/games/content-packs" })) as Record<
        string,
        unknown
      >,
  });

  addApiCommand(program, {
    name: "games",
    group: GROUP,
    summary: "列出当前身份可见的局（运维看全库，玩家只看自己名下）",
    options: [
      optionalOption("--status <active|closed>", "按生命周期筛选"),
      optionalOption("--limit <n>", "最多几条，默认服务端的 50"),
    ],
    schema: listGamesInput,
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: "/games",
        query: { status: input.status, limit: input.limit },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "abandon",
    group: GROUP,
    summary: "局主放弃存档（数据保留；有活跃作业时拒绝）",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/abandon`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "close",
    group: GROUP,
    summary: "运维关闭一局（需 admin 身份；对玩家静默，可重试）",
    options: [gameOption(), requiredOption("--reason <text>", "关闭原因，只对运维可见")],
    schema: z.object({
      game: z.string(),
      reason: z.string().trim().min(1, "需要 --reason <text>"),
    }),
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/close`,
        body: { reason: input.reason },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "delete",
    group: GROUP,
    summary: "删除一局（需 admin 身份；级联清场，不可恢复）",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, client) =>
      (await client.call({
        method: "DELETE",
        path: `/games/${encodeURIComponent(input.game)}`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "status",
    group: GROUP,
    summary: "读取一局的完整状态",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/state`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "view",
    group: GROUP,
    summary: "读取一局的观看者投影（默认看默认可控角色）",
    options: [gameOption(), optionalOption("--actor <ref>", "换一个观看者，默认用默认可控角色")],
    schema: z.object({ game: z.string(), actor: z.string().trim().min(1).optional() }),
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}`,
        query: { actor: input.actor },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "log",
    group: GROUP,
    summary: "读取一局的感知日志（默认看默认可控角色）",
    options: [gameOption(), optionalOption("--actor <ref>", "换一个观看者，默认用默认可控角色")],
    schema: z.object({ game: z.string(), actor: z.string().trim().min(1).optional() }),
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/log`,
        query: { actor: input.actor },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "message",
    group: GROUP,
    summary: "按序号读一条公共事件（带受众）",
    options: [gameOption(), requiredOption("--sequence <n>", "事件序号，从 1 开始")],
    schema: z.object({ game: z.string(), sequence: positiveIntArg("--sequence") }),
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/messages/${input.sequence}`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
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
      limit: positiveIntArg("--limit").optional(),
    }),
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/messages`,
        query: { after: input.after, limit: input.limit },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "stage-map",
    group: GROUP,
    summary: "按舞台列出 actor 名字",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/stage-map`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "snapshot",
    group: GROUP,
    summary: "把当前局落成服务端文件快照",
    options: [gameOption(), optionalOption("--root <dir>", "快照根目录，默认服务端仓库 var 下")],
    schema: z.object({ game: z.string(), root: z.string().trim().min(1).optional() }),
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/snapshot`,
        body: input.root === undefined ? {} : { root: input.root },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "snapshots",
    group: GROUP,
    summary: "列出这一局的快照（磁盘上的文件，新的在前）",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/snapshots`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "snapshot-read",
    group: GROUP,
    summary: "读一份快照的清单，或清单里某一份的原文",
    options: [
      gameOption(),
      requiredOption("--snapshot <snapshotId>", "快照 id"),
      optionalOption("--part <path>", "manifest.parts 里的文件名，例如 game.json"),
    ],
    schema: snapshotReadInput,
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/snapshots/${encodeURIComponent(input.snapshot)}`,
        query: { part: input.part },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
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
      optionalOption("--root <dir>", "快照根目录，默认服务端仓库 var 下"),
    ],
    schema: z.object({
      game: z.string(),
      snapshot: z.string().trim().min(1, "需要 --snapshot <snapshotId>"),
      name: z.string().trim().min(1).optional(),
      slug: z.string().trim().min(1).optional(),
      root: z.string().trim().min(1).optional(),
    }),
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/snapshots/${encodeURIComponent(input.snapshot)}/restore`,
        body: {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.slug === undefined ? {} : { slug: input.slug }),
          ...(input.root === undefined ? {} : { root: input.root }),
        },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "story",
    group: GROUP,
    summary: "入队一次故事总结并等到落盘（结果里有文件路径）",
    options: [gameOption()],
    schema: z.object({ game: z.string() }),
    run: async (input, client) => {
      const job = await runJob(client, input.game, "/story", {});
      return job as unknown as Record<string, unknown>;
    },
  });

  addApiCommand(program, {
    name: "me",
    group: GROUP,
    summary: "当前身份（开发期令牌解析出的用户）",
    schema: z.object({}),
    run: async (_input, client) =>
      (await client.call({ method: "GET", path: "/me" })) as Record<string, unknown>,
  });
}
