import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { FitAction } from "../kernel/actor-action";
import type { AddressLookup } from "../kernel/addressing/projection";
import { hasAffixesFor } from "../kernel/affixes";
import type { ItemChoice } from "../kernel/item-state";
import { resolveActorItemBySeq } from "../lookup";
import { appendItemObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedFit } from "../settle-plan/types";
import { applyItemAction } from "../settlement/action";
import type { ResolvedRules } from "../settlement/types";
import { itemSeqSchema, parseItemSeqArg } from "./item-targets";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildFitTool(
  availableItems: readonly ItemChoice[],
  availableAnchorKeys: readonly string[] = [],
): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.fit,
      description:
        "把一次动手加入计划：把自己带着的一件道具对上当前舞台的某个锚点，试它配不配、能不能让那处地方动起来。会不会这门手艺看角色，会发生什么看道具。",
      parameters: {
        type: "object",
        properties: {
          itemSeq: itemSeqSchema(availableItems, "要拿去对上的道具序号；必须是自己带着的"),
          targetAnchorKey: {
            type: "string",
            description: "要对上的锚点 key",
            ...(availableAnchorKeys.length > 0 ? { enum: [...availableAnchorKeys] } : {}),
          },
        },
        required: ["itemSeq", "targetAnchorKey"],
      },
    },
  };
}

export function parseFit(args: Record<string, unknown>): FitAction {
  const itemSeq = parseItemSeqArg(args, ACTION_TOOL_NAMES.fit);
  const targetAnchorKey =
    typeof args.targetAnchorKey === "string" ? args.targetAnchorKey.trim() : "";
  if (targetAnchorKey.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.fit} 需要非空 targetAnchorKey`);
  }
  return { kind: "fit", itemSeq, targetAnchorKey };
}

export async function resolveFit(
  executor: Executor,
  stage: ResolvedFit["stage"],
  actorRow: ActorWithStageRow,
  action: FitAction,
): Promise<ResolvedFit> {
  const anchor = stage.anchors.find((candidate) => candidate.key === action.targetAnchorKey);
  if (!anchor) {
    throw new GameError("invalid_action", `当前舞台没有这个可交互锚点: ${action.targetAnchorKey}`);
  }
  const transferItem = await resolveActorItemBySeq(executor, actorRow.actor.id, action.itemSeq);
  // 配不配得上由内容判断；引擎只要求这件道具声明了对应锚点的词缀。
  if (!hasAffixesFor(transferItem, "fit")) {
    throw new GameError("invalid_action", `这件道具没有可以拿去对上的词缀: ${transferItem.name}`);
  }
  return { kind: "fit", action, stage, transferItem, anchorName: anchor.name };
}

/** 对上的基础事件：引擎行为，不依赖词缀。 */
async function recordFitEvent(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedFit,
  trace?: TraceContext,
): Promise<string> {
  const { stage, transferItem, anchorName } = resolved;
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  const content = `${actor.name}把${transferItem.name}对上${anchorName}。`;

  await appendPublicMessage(executor, gameId, actor.id, {
    kind: "fit",
    stageId: stage.id,
    content,
  });
  await appendItemObservations(
    executor,
    gameId,
    stage,
    { actor, itemName: transferItem.name, event: "fit", targetAnchor: anchorName },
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
  return `你在${stage.name}的${anchorName}把${transferItem.name}对上了。`;
}

export async function applyFit(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedFit,
  now: Date,
  address: AddressLookup,
  ambush = false,
  rules: ResolvedRules,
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
    targetAnchor: resolved.anchorName,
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
