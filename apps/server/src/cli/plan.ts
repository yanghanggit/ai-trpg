/** 计划命令共用的参数形状、选项与输入整理（agent:game 与 agent:api 同参数）。 */

import { z } from "zod";
import { type PlayerTurnRequest, playerTurnSchema } from "../game/player/request";
import { gameOption, gameRef, optionalOption, requiredOption } from "./args";
import { UsageError } from "./errors";

export type CliPlanCreateInput =
  | { kind: "actor"; actor: string; control: "agent" }
  | { kind: "actor"; actor: string; control: "player"; turn: PlayerTurnRequest }
  | { kind: "stage"; stage: string }
  | { kind: "world" };

const planTargetFields = {
  actor: z.string().trim().min(1).optional(),
  stage: z.string().trim().min(1).optional(),
  world: z.boolean().optional(),
  actions: z.string().optional(),
};

export const planCreateSchema = z
  .object({
    game: gameRef,
    ...planTargetFields,
    expectedVersion: z.coerce.number().int().min(0).optional(),
  })
  .superRefine((value, ctx) => {
    const targets = [
      value.actor !== undefined,
      value.stage !== undefined,
      value.world === true,
    ].filter((present) => present).length;
    if (targets !== 1) {
      ctx.addIssue({
        code: "custom",
        message: "需要 --actor、--stage 或 --world 之一（且只能一个）",
      });
    }
    if (value.actions !== undefined && value.actor === undefined) {
      ctx.addIssue({ code: "custom", message: "--actions 只能与 --actor 一起用" });
    }
  });

export const planGetSchema = z.object({
  game: gameRef,
  plan: z.string().trim().min(1, "需要 --plan <id>"),
});

export const planListSchema = z
  .object({
    game: gameRef,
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

export const planExecuteSchema = z.object({
  game: gameRef,
  plan: z.string().trim().min(1, "需要 --plan <id>"),
  expectedVersion: z.coerce.number().int().min(0).optional(),
});

export const planCreateOptions = () => [
  gameOption(),
  optionalOption("--actor <name>", "actor 名称：建 agent 回合计划；配 --actions 则为玩家提交"),
  optionalOption("--stage <ref>", "舞台 id 或名称"),
  optionalOption("--world", "为 world 建计划"),
  optionalOption("--actions <json>", "玩家动作 JSON 数组；只与 --actor 一起用"),
  optionalOption("--expected-version <n>", "你读到的那份视图的版本；给了就要求一致"),
];

export const planListOptions = () => [
  gameOption(),
  optionalOption("--status <planning|ready>", "按状态筛"),
  optionalOption("--kind <actor|stage|world>", "按回合层筛（actor / stage / world）"),
  optionalOption("--actor <name>", "只看这一位 actor 的计划"),
  optionalOption("--stage <ref>", "只看这一处舞台的计划"),
  optionalOption("--limit <n>", "最多返回多少条（1–100）"),
];

export const planGetOptions = () => [gameOption(), requiredOption("--plan <id>", "计划 id")];

export const planExecuteOptions = () => [
  gameOption(),
  requiredOption("--plan <id>", "计划 id"),
  optionalOption("--expected-version <n>", "你读到的那份视图的版本；给了就要求一致"),
];

function parsePlanActions(raw: string): PlayerTurnRequest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UsageError("--actions 不是合法 JSON");
  }
  if (!Array.isArray(parsed)) {
    throw new UsageError("--actions 需要 JSON 数组");
  }
  const result = playerTurnSchema.safeParse({ actions: parsed });
  if (!result.success) {
    throw new UsageError(result.error.issues[0]?.message ?? "玩家动作不合法");
  }
  return result.data;
}

export function planCreateInputOf(input: {
  actor?: string;
  stage?: string;
  world?: boolean;
  actions?: string;
}): CliPlanCreateInput {
  if (input.actor !== undefined) {
    if (input.actions !== undefined) {
      return {
        kind: "actor",
        actor: input.actor,
        control: "player",
        turn: parsePlanActions(input.actions),
      };
    }
    return { kind: "actor", actor: input.actor, control: "agent" };
  }
  if (input.stage !== undefined) {
    return { kind: "stage", stage: input.stage };
  }
  return { kind: "world" };
}
