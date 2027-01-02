import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import { type ActionGrant, selectActionGrant } from "../../item-state/slots";
import type { FitAction } from "../../kernel/actor-action";
import type { AddressLookup } from "../../kernel/addressing/projection";
import { parseItemSeq } from "../../kernel/addressing/refs";
import { hasAffixesFor } from "../../kernel/affixes";
import type { ItemChoice } from "../../kernel/item-state";
import { resolveActorItemBySeq, resolveStageSceneryBySeq } from "../../lookup";
import { appendItemObservations } from "../../observations/broadcast";
import { appendStageMemory } from "../../observations/direct";
import { appendPublicMessage } from "../../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../../persistence/rows";
import type { RuleSnapshot } from "../../values/rule-snapshot";
import { ACTION_TOOL_NAMES } from "../tool-names";
import { applyItemAction } from "./item-action";
import { itemSeqSchema, parseItemSeqArg } from "./item-targets";
import type { ResolvedFit } from "./types";

export function buildFitTool(
  availableItems: readonly ItemChoice[],
  sceneryItems: readonly ItemChoice[] = [],
): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.fit,
      description: "把自己带着的一件道具对上当前舞台内的一件道具，测试匹配。",
      parameters: {
        type: "object",
        properties: {
          itemSeq: itemSeqSchema(availableItems, "自己带着的道具序号"),
          ...(sceneryItems.length > 0
            ? {
                targetItemSeq: itemSeqSchema(sceneryItems, "当前舞台内要对上的道具序号"),
              }
            : {}),
        },
        required: sceneryItems.length > 0 ? ["itemSeq", "targetItemSeq"] : ["itemSeq"],
      },
    },
  };
}

export function parseFit(args: Record<string, unknown>): FitAction {
  const itemSeq = parseItemSeqArg(args, ACTION_TOOL_NAMES.fit);
  if (args.targetItemSeq === undefined) {
    throw new GameError(
      "invalid_action",
      `${ACTION_TOOL_NAMES.fit} 需要 targetItemSeq 指向当前舞台内的一件道具`,
    );
  }
  const targetItemSeq = parseItemSeq(
    args.targetItemSeq,
    `${ACTION_TOOL_NAMES.fit} 的 targetItemSeq`,
  );
  return { kind: "fit", itemSeq, targetItemSeq };
}

export async function resolveFit(
  executor: Executor,
  stage: ResolvedFit["stage"],
  actorRow: ActorWithStageRow,
  action: FitAction,
  actionGrants: readonly ActionGrant[],
): Promise<ResolvedFit> {
  const scenery = await resolveStageSceneryBySeq(executor, stage.id, action.targetItemSeq);
  const transferItem = await resolveActorItemBySeq(executor, actorRow.actor.id, action.itemSeq);
  // 配不配得上由内容判断；引擎只要求这件道具声明了 `affixes.fit`。
  if (!hasAffixesFor(transferItem, "fit")) {
    throw new GameError("invalid_action", `这件道具没有可以拿去对上的词缀: ${transferItem.name}`);
  }
  selectActionGrant(actionGrants, "fit", action.itemSeq, actorRow.actor.name);
  return {
    kind: "fit",
    action,
    stage,
    transferItem,
    targetItemName: scenery.name,
  };
}

/** 对上的基础事件：引擎行为，不依赖词缀。 */
async function recordFitEvent(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedFit,
  trace?: TraceContext,
): Promise<string> {
  const { stage, transferItem } = resolved;
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  const content = `${actor.name}把${transferItem.name}对上${resolved.targetItemName}。`;

  await appendPublicMessage(executor, gameId, actor.id, {
    kind: "fit",
    stageId: stage.id,
    content,
  });
  await appendItemObservations(
    executor,
    gameId,
    stage,
    {
      actor,
      itemName: transferItem.name,
      event: "fit",
      targetItem: resolved.targetItemName,
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    stage.id,
    `# 舞台事件\n${content}`,
    { eventKind: "fit" },
    trace,
  );
  return `你在${stage.name}的${resolved.targetItemName}把${transferItem.name}对上了。`;
}

export async function applyFit(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedFit,
  now: Date,
  address: AddressLookup,
  ambush = false,
  rules: RuleSnapshot,
  trace?: TraceContext,
) {
  const baseFeedback = await recordFitEvent(executor, gameId, actorRow, resolved, trace);
  const applied = await applyItemAction({
    executor,
    gameId,
    stage: resolved.stage,
    actorRow,
    item: resolved.transferItem,
    action: "fit",
    targetScenery: resolved.targetItemName,
    now,
    address,
    rules,
    ...(ambush ? { ambush: true } : {}),
    ...(trace ? { trace } : {}),
  });
  return {
    feedback: [baseFeedback, applied.feedback].filter((line) => line.length > 0).join("\n"),
    staticResult: { entries: [applied.staticEntry] },
    ...(applied.hit ? { outcomes: [applied.hit] } : {}),
  };
}
