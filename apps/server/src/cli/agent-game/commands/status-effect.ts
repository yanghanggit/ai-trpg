/**
 * 开发期维护：`status-effect-add` 绕开舞台回合与开场简报，直接给 actor 挂一条状态效果，
 * 让结算流程能单独走查。正式施予仍是舞台的 `add_status_effect`。
 */

import type { Command } from "commander";
import { DEEPSEEK_SERVICE } from "../../../deepseek/client";
import { grantStatusEffect } from "../../../game-ops/status-effects";
import {
  statusEffectAddOptions,
  statusEffectAddSchema,
  statusEffectInputOf,
} from "../../status-effect";
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "状态效果";

export function registerStatusEffectCommands(program: Command, ctx: CommandContext): void {
  addCommand(program, ctx, {
    name: "status-effect-add",
    group: GROUP,
    summary: "开发期：直接给 actor 挂一条状态效果（同 key 覆盖定义）",
    options: statusEffectAddOptions(),
    schema: statusEffectAddSchema,
    run: async (input, ctx) =>
      ctx.db(async (db) => {
        const result = await grantStatusEffect(
          db,
          input.game,
          input.actor,
          statusEffectInputOf(input),
          { inferenceService: DEEPSEEK_SERVICE },
        );
        return { result };
      }),
  });
}
