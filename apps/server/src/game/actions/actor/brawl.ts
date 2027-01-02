import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import type { BrawlAction } from "../../kernel/actor-action";
import type { AddressLookup } from "../../kernel/addressing/projection";
import type { SignatureSeq } from "../../kernel/addressing/refs";
import { assertNotSelf } from "../../lookup";
import type { ActorWithStageRow, Executor } from "../../persistence/rows";
import type { RuleSnapshot } from "../../values/rule-snapshot";
import { ACTION_TOOL_NAMES } from "../tool-names";
import { applyUnarmedAction } from "./item-action";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import type { ResolvedBrawl } from "./types";

/**
 * 身体动作：不读任何道具，伤害只来自行动者自身 stats。
 *
 * 与携带道具动作分开是因为触发条件不同：携带动作要求装备中有提供对应动作的道具，
 * 肉搏只要求角色自己的 actions 里有 `brawl`。
 */
export function buildBrawlTool(targetSignatureSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.brawl,
      description: "用身体攻击同舞台的一个角色，不使用武器。",
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: targetSeqSchema(
            targetSignatureSeqs,
            "要攻击的同舞台角色目标序号；尸体也可以",
          ),
        },
        required: ["targetSignatureSeq"],
      },
    },
  };
}

export function parseBrawl(args: Record<string, unknown>): BrawlAction {
  return { kind: "brawl", targetSignatureSeq: parseTargetSeq(args, ACTION_TOOL_NAMES.brawl) };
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

/** 应用 brawl：不带道具，生成规则换成 unarmed，其余与道具动作走同一条结算。 */
export async function applyBrawl(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedBrawl,
  now: Date,
  address: AddressLookup,
  ambush = false,
  rules: RuleSnapshot,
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
