import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { StrikeAction } from "../kernel/actor-action";
import type { AddressLookup } from "../kernel/addressing/projection";
import type { SignatureSeq } from "../kernel/addressing/refs";
import { hasAffixesFor } from "../kernel/affixes";
import { assertNotSelf, resolveEquippedItems } from "../lookup";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedStrike } from "../settle-plan/types";
import { applyItemAction } from "../settlement/action";
import type { ResolvedRules } from "../settlement/types";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import { ACTION_TOOL_NAMES } from "./tool-names";

/**
 * 武器动作：动作本身不带道具参数，武器隐式来自 `weapon` 槽。
 *
 * 这个工具只在武器穿戴中、且那把武器声明了 `affixes.strike` 时才会被装配进工具列表，
 * 所以模型看到它时就已经有武器可用；结算端仍要独立复核一次。
 */
export function buildStrikeTool(targetSignatureSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.strike,
      description:
        "把一次挥击加入计划：用 weapon 槽里装备的武器攻击同舞台的一个角色；不判定命中与闪避，伤害由静态词缀直接结算。",
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: targetSeqSchema(
            targetSignatureSeqs,
            "要攻击的同舞台角色的目标序号；尸体也可以（伤害结算会空转）",
          ),
        },
        required: ["targetSignatureSeq"],
      },
    },
  };
}

export function parseStrike(args: Record<string, unknown>): StrikeAction {
  return { kind: "strike", targetSignatureSeq: parseTargetSeq(args, ACTION_TOOL_NAMES.strike) };
}

/**
 * 目标不要求存活：尸体也能被攻击，伤害结算会在 `isAlive` 处空转；
 * 唯一的存活要求是行动者自己。
 *
 * 武器只来自 `weapon` 槽，而且必须声明 `affixes.strike`；没有就不成立。
 */
export async function resolveStrike(
  executor: Executor,
  stage: ResolvedStrike["stage"],
  actorRow: ActorWithStageRow,
  action: StrikeAction,
  target: ResolvedStrike["target"],
): Promise<ResolvedStrike> {
  assertNotSelf(target, actorRow.actor.id);
  const weaponSeq = actorRow.actor.equipment.weapon;
  const equipped = await resolveEquippedItems(executor, actorRow.actor);
  const weapon = equipped.find((row) => row.seq === weaponSeq);
  const item = equipped.find((row) => row.seq === weaponSeq && row.actions.includes("strike"));
  if (!item) {
    throw new GameError(
      "invalid_action",
      weaponSeq === undefined
        ? "没有装备武器，无法挥击"
        : `weapon 槽的武器没有提供 strike: ${weapon?.name ?? weaponSeq}`,
    );
  }
  if (!hasAffixesFor(item, "strike")) {
    throw new GameError("invalid_action", `weapon 槽的武器没有挥击词缀: ${item.name}`);
  }
  return { kind: "strike", action, stage, target, item };
}

export async function applyStrike(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedStrike,
  now: Date,
  address: AddressLookup,
  ambush = false,
  rules: ResolvedRules,
  trace?: TraceContext,
) {
  const applied = await applyItemAction({
    executor,
    gameId,
    stage: resolved.stage,
    actorRow,
    item: resolved.item,
    action: "strike",
    target: resolved.target,
    now,
    address,
    rules,
    ...(ambush ? { ambush: true } : {}),
    ...(trace ? { trace } : {}),
  });
  return {
    feedback: applied.feedback,
    staticResult: { entries: [applied.staticEntry] },
    ...(applied.hit ? { outcomes: [applied.hit] } : {}),
  };
}
