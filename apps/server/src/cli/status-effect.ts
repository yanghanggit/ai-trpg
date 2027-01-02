/** 状态效果开发命令共用的参数形状与校验：`agent-game` 与 `agent-api` 用同一份。 */

import { SOURCE_STAT_KEYS } from "@ai-trpg/engine/stats";
import type { Option } from "commander";
import { z } from "zod";
import type { StatusEffectInput } from "../game/kernel/status-effects";
import {
  actorOption,
  actorRef,
  gameOption,
  gameRef,
  nonEmptyText,
  optionalOption,
  requiredOption,
} from "./args";
import { UsageError } from "./errors";

export const statusEffectAddSchema = z.object({
  game: gameRef,
  actor: actorRef,
  key: nonEmptyText("--key"),
  name: nonEmptyText("--name"),
  content: nonEmptyText("--content"),
  duration: z.coerce.number().int().min(-1).default(-1),
  mode: z.enum(["static", "agent"]).optional(),
  appearance: z.string().trim().min(1).optional(),
  op: z.array(z.string().trim().min(1)).optional(),
  stat: z.array(z.string().trim().min(1)).optional(),
});

export type StatusEffectAddInput = z.infer<typeof statusEffectAddSchema>;

export function statusEffectAddOptions(): Option[] {
  return [
    gameOption(),
    actorOption(),
    requiredOption("--key <key>", "效果 key，角色内唯一"),
    requiredOption("--name <name>", "效果名字"),
    requiredOption("--content <text>", "规则文本；agent 模式下这就是推理端读的规则"),
    optionalOption("--duration <n>", "剩余 actor 回合数，-1 表示永久（默认）"),
    optionalOption("--mode <mode>", "static 或 agent；省略等于 static"),
    optionalOption("--appearance <text>", "一句可见文本，参与外观公式"),
    optionalOption("--op <values...>", "静态每回合后果：damage:2 / heal:3，可给多个"),
    optionalOption("--stat <values...>", "属性调整：strength=1，可给多个"),
  ];
}

/** `--op damage:2`：静态每回合后果；可重复，按给出的顺序执行。 */
function parseOps(raw: readonly string[] | undefined): StatusEffectInput["ops"] {
  if (raw === undefined) {
    return undefined;
  }
  return raw.map((item) => {
    const [kind, rawValue] = item.split(":");
    const value = Number(rawValue);
    if ((kind !== "damage" && kind !== "heal") || !Number.isInteger(value) || value <= 0) {
      throw new UsageError(`--op 需要 <damage|heal>:<正整数>，收到 ${item}`);
    }
    return kind === "damage" ? { kind, damageAmount: value } : { kind, healAmount: value };
  });
}

/** `--stat strength=1`：先收源属性；是否在本局白名单里由服务端校验。 */
function parseStats(raw: readonly string[] | undefined): StatusEffectInput["stats"] {
  if (raw === undefined) {
    return undefined;
  }
  const stats: Record<string, number> = {};
  for (const item of raw) {
    const [key, value] = item.split("=");
    const numeric = Number(value);
    if (
      key === undefined ||
      !(SOURCE_STAT_KEYS as readonly string[]).includes(key) ||
      !Number.isFinite(numeric)
    ) {
      throw new UsageError(
        `--stat 需要 <源属性>=<数值>，属性限 ${SOURCE_STAT_KEYS.join("/")}；收到 ${item}`,
      );
    }
    stats[key] = numeric;
  }
  return stats as StatusEffectInput["stats"];
}

export function statusEffectInputOf(input: StatusEffectAddInput): StatusEffectInput {
  return {
    key: input.key,
    name: input.name,
    content: input.content,
    duration: input.duration,
    ...(input.mode === undefined ? {} : { mode: input.mode }),
    ...(input.appearance === undefined ? {} : { appearance: input.appearance }),
    ...(input.op === undefined ? {} : { ops: parseOps(input.op) }),
    ...(input.stat === undefined ? {} : { stats: parseStats(input.stat) }),
  };
}
