import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import {
  type ActionGrant,
  describeActionGrant,
  grantsForKind,
  selectActionGrant,
} from "../../item-state/slots";
import type { StrikeAction } from "../../kernel/actor-action";
import type { AddressLookup } from "../../kernel/addressing/projection";
import { itemSeqOf, parseItemSeq, type SignatureSeq } from "../../kernel/addressing/refs";
import { hasAffixesFor } from "../../kernel/affixes";
import { assertNotSelf, resolveActorItemBySeq } from "../../lookup";
import type { ActorWithStageRow, Executor } from "../../persistence/rows";
import type { RuleSnapshot } from "../../values/rule-snapshot";
import { ACTION_TOOL_NAMES } from "../tool-names";
import { applyItemAction } from "./item-action";
import { itemSeqSchema } from "./item-targets";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import type { ResolvedStrike } from "./types";

/**
 * 挥击工具：来源来自道具授予，不再隐含 `weapon` 槽。
 *
 * 单一来源时 `itemSeq` 可省略；多来源时必须从候选里选一件，选中道具的数值与词缀生效。
 */
export function buildStrikeTool(
  targetSignatureSeqs: readonly SignatureSeq[],
  actionGrants: readonly ActionGrant[] = [],
): ToolDefinition {
  const sources = grantsForKind(actionGrants, "strike");
  const itemSeq =
    sources.length === 0
      ? undefined
      : itemSeqSchema(
          sources.map((grant) => ({ seq: itemSeqOf(grant.itemSeq), name: grant.itemName })),
          sources.length > 1
            ? "用来挥击的道具序号（有多件提供挥击的道具时必填）"
            : "用来挥击的道具序号（可省略，当前来源唯一）",
        );
  const only = sources.length === 1 ? sources[0] : undefined;
  const description =
    only !== undefined
      ? `用${describeActionGrant(only)}攻击同舞台的一个角色。`
      : sources.length > 1
        ? "从多件提供挥击的道具中选择一件，攻击同舞台的一个角色；不同道具的数值与词缀各自生效。"
        : "用提供挥击的装备攻击同舞台的一个角色。";
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.strike,
      description,
      parameters: {
        type: "object",
        properties: {
          ...(itemSeq === undefined ? {} : { itemSeq }),
          targetSignatureSeq: targetSeqSchema(
            targetSignatureSeqs,
            "要攻击的同舞台角色目标序号；尸体也可以",
          ),
        },
        required: sources.length > 1 ? ["itemSeq", "targetSignatureSeq"] : ["targetSignatureSeq"],
      },
    },
  };
}

export function parseStrike(args: Record<string, unknown>): StrikeAction {
  const itemSeq =
    args.itemSeq === undefined
      ? undefined
      : parseItemSeq(args.itemSeq, `${ACTION_TOOL_NAMES.strike} 的 itemSeq`);
  return {
    kind: "strike",
    targetSignatureSeq: parseTargetSeq(args, ACTION_TOOL_NAMES.strike),
    ...(itemSeq === undefined ? {} : { itemSeq }),
  };
}

/**
 * 目标不要求存活：尸体也能被攻击，伤害结算会在 `isAlive` 处空转；
 * 唯一的存活要求是行动者自己。来源由授予源选定，且该道具必须声明 `affixes.strike`。
 */
export async function resolveStrike(
  executor: Executor,
  stage: ResolvedStrike["stage"],
  actorRow: ActorWithStageRow,
  action: StrikeAction,
  target: ResolvedStrike["target"],
  actionGrants: readonly ActionGrant[],
): Promise<ResolvedStrike> {
  assertNotSelf(target, actorRow.actor.id);
  const grant = selectActionGrant(actionGrants, "strike", action.itemSeq, actorRow.actor.name);
  const item = await resolveActorItemBySeq(executor, actorRow.actor.id, grant.itemSeq);
  if (!hasAffixesFor(item, "strike")) {
    throw new GameError("invalid_action", `道具 ${item.name} 没有挥击词缀`);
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
  rules: RuleSnapshot,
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
