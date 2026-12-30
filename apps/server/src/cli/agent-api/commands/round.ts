/**
 * 行动轮：与 `agent-game` 同名同参数；一次请求一件事。
 *
 * 回合顺位在服务端排序，命令行不传顺序也不传敏捷。
 */

import type { Command } from "commander";
import { z } from "zod";
import { gameOption, optionalOption, requiredOption } from "../../args";
import { addApiCommand } from "../command";

const GROUP = "行动轮";

const createInput = z.object({
  game: z.string(),
  layout: z.enum(["line", "lanes"]).optional(),
});

const showInput = z.object({
  game: z.string(),
  round: z.string().trim().min(1).optional(),
});

const roundInput = z.object({
  game: z.string(),
  round: z.string().trim().min(1, "需要 --round <id>"),
});

export function registerRoundCommands(program: Command): void {
  addApiCommand(program, {
    name: "round-create",
    group: GROUP,
    summary: "开一轮：服务端按敏捷现值排序并写下回合顺位",
    options: [
      gameOption(),
      optionalOption("--layout <line|lanes>", "布局：line 单列 / lanes 按舞台分车道"),
    ],
    schema: createInput,
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/rounds`,
        body: input.layout === undefined ? {} : { layout: input.layout },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "round-show",
    group: GROUP,
    summary: "读当前行动轮（或指定 --round）",
    options: [
      gameOption(),
      optionalOption("--round <id>", "指定行动轮 id，省略则读进行中的那一轮"),
    ],
    schema: showInput,
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path:
          input.round === undefined
            ? `/games/${encodeURIComponent(input.game)}/rounds/current`
            : `/games/${encodeURIComponent(input.game)}/rounds/${encodeURIComponent(input.round)}`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "round-complete",
    group: GROUP,
    summary: "收轮：标记行动轮完成",
    options: [gameOption(), requiredOption("--round <id>", "行动轮 id")],
    schema: roundInput,
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/rounds/${encodeURIComponent(input.round)}/complete`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "round-remove",
    group: GROUP,
    summary: "移除一个行动轮：删行，条目级联",
    options: [gameOption(), requiredOption("--round <id>", "行动轮 id")],
    schema: roundInput,
    run: async (input, client) =>
      (await client.call({
        method: "DELETE",
        path: `/games/${encodeURIComponent(input.game)}/rounds/${encodeURIComponent(input.round)}`,
      })) as Record<string, unknown>,
  });
}
