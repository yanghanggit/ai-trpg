/** 状态效果：与 `agent-game` 的 `status-effect-add` 同名同参数，走 HTTP 开发调试端点。 */

import type { Command } from "commander";
import {
  statusEffectAddOptions,
  statusEffectAddSchema,
  statusEffectInputOf,
} from "../../status-effect";
import { addApiCommand } from "../command";

const GROUP = "状态效果";

export function registerStatusEffectCommands(program: Command): void {
  addApiCommand(program, {
    name: "status-effect-add",
    group: GROUP,
    summary: "开发期：直接给 actor 挂一条状态效果（同 key 覆盖定义）",
    options: statusEffectAddOptions(),
    schema: statusEffectAddSchema,
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/status-effects`,
        body: statusEffectInputOf(input),
      })) as Record<string, unknown>,
  });
}
