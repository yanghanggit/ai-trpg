import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { AddressLookup } from "../kernel/addressing";
import type { BrawlAction } from "../kernel/types";
import { assertNotSelf } from "../lookup";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedBrawl } from "../settle-plan/types";
import { applyUnarmedAction, type ResolvedRules } from "../settlement";
import { ACTION_TOOL_NAMES } from "./tool-names";

/**
 * 身体动作：不读任何道具，伤害只来自行动者自身 stats。
 *
 * 与 `strike` 分开是因为触发条件不同：挥击要求 `weapon` 槽有提供 strike 的武器，
 * 肉搏只要求角色自己的 actions 里有 `brawl`。
 */
export function buildBrawlTool(targetActorHandles: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.brawl,
      description:
        "把一次肉搏加入计划：用身体（拳脚等肢体）攻击同舞台的一个角色。不使用任何道具，武器数值不参与结算；不判定命中与闪避，伤害由结果直接结算。",
      parameters: {
        type: "object",
        properties: {
          targetActorHandle: {
            type: "string",
            description: "要攻击的同舞台角色的引用（名字 或 #编号）；尸体也可以（伤害结算会空转）",
            ...(targetActorHandles.length > 0 ? { enum: [...targetActorHandles] } : {}),
          },
        },
        required: ["targetActorHandle"],
      },
    },
  };
}

export function parseBrawl(args: Record<string, unknown>): BrawlAction {
  const targetActorHandle =
    typeof args.targetActorHandle === "string" ? args.targetActorHandle.trim() : "";
  if (targetActorHandle.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.brawl} 需要非空 targetActorHandle`);
  }
  return { kind: "brawl", targetActorHandle };
}

/** 目标不要求存活：尸体也能被攻击，伤害结算会在 `isAlive` 处空转。 */
export function resolveBrawl(
  stage: ResolvedBrawl["stage"],
  actorRow: ActorWithStageRow,
  action: BrawlAction,
  target: ResolvedBrawl["target"],
): ResolvedBrawl {
  assertNotSelf(target, actorRow.actor.id);
  return { kind: "brawl", action, stage, target };
}

/** 应用 brawl：不带道具，生成规则换成 unarmed，其余与武器动作走同一条结算。 */
export async function applyBrawl(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedBrawl,
  now: Date,
  address: AddressLookup,
  ambush = false,
  rules: ResolvedRules,
  trace?: TraceContext,
) {
  return applyUnarmedAction({
    executor,
    gameId,
    stage: resolved.stage,
    actorRow,
    target: resolved.target,
    now,
    address,
    rules,
    ...(ambush ? { ambush: true } : {}),
    ...(trace ? { trace } : {}),
  });
}
