/**
 * 行动轮：开一轮 / 读当前 / 收轮 / 移除。
 *
 * 四个命令都只动这一轮，不推进回合——推进仍归 `agent`。回合顺位由服务端算，命令行不传
 * 顺序也不传敏捷：`round-create` 只回答「现在开一轮」。
 */

import type { Command } from "commander";
import { z } from "zod";
import {
  completeRoundOp,
  createRoundOp,
  readRoundOp,
  removeRoundOp,
} from "../../../game-ops/round";
import { gameOption, gameRef, optionalOption, requiredOption } from "../../args";
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "行动轮";

const createInput = z.object({
  game: gameRef,
  layout: z.enum(["line", "lanes"]).optional(),
});

const showInput = z.object({
  game: gameRef,
  round: z.string().trim().min(1).optional(),
});

const roundInput = z.object({
  game: gameRef,
  round: z.string().trim().min(1, "需要 --round <id>"),
});

export function registerRoundCommands(program: Command, ctx: CommandContext): void {
  addCommand(program, ctx, {
    name: "round-create",
    group: GROUP,
    summary: "开一轮：服务端按敏捷现值排序并写下回合顺位",
    options: [
      gameOption(),
      optionalOption("--layout <line|lanes>", "布局：line 单列 / lanes 按舞台分车道"),
    ],
    schema: createInput,
    run: async (input, ctx) => ctx.db((db) => createRoundOp(db, input.game, input.layout)),
  });

  addCommand(program, ctx, {
    name: "round-show",
    group: GROUP,
    summary: "读当前行动轮（或指定 --round）",
    options: [
      gameOption(),
      optionalOption("--round <id>", "指定行动轮 id，省略则读进行中的那一轮"),
    ],
    schema: showInput,
    run: async (input, ctx) => ctx.db((db) => readRoundOp(db, input.game, input.round)),
  });

  addCommand(program, ctx, {
    name: "round-complete",
    group: GROUP,
    summary: "收轮：标记行动轮完成",
    options: [gameOption(), requiredOption("--round <id>", "行动轮 id")],
    schema: roundInput,
    run: async (input, ctx) => ctx.db((db) => completeRoundOp(db, input.game, input.round)),
  });

  addCommand(program, ctx, {
    name: "round-remove",
    group: GROUP,
    summary: "移除一个行动轮：删行，条目级联",
    options: [gameOption(), requiredOption("--round <id>", "行动轮 id")],
    schema: roundInput,
    run: async (input, ctx) => ctx.db((db) => removeRoundOp(db, input.game, input.round)),
  });
}
