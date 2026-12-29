import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { FitAction } from "../kernel/actor-action";
import type { AddressLookup } from "../kernel/addressing/projection";
import { parseItemSeq } from "../kernel/addressing/refs";
import { hasAffixesFor } from "../kernel/affixes";
import type { ItemChoice } from "../kernel/item-state";
import { resolveActorItemBySeq, resolveStageSceneryBySeq } from "../lookup";
import { appendItemObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { RuleSnapshot } from "../values/rule-snapshot";
import { applyItemAction } from "./item-action";
import { itemSeqSchema, parseItemSeqArg } from "./item-targets";
import { ACTION_TOOL_NAMES } from "./tool-names";
import type { ResolvedFit } from "./types";

export function buildFitTool(
  availableItems: readonly ItemChoice[],
  availableAnchorKeys: readonly string[] = [],
  sceneryItems: readonly ItemChoice[] = [],
): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.fit,
      description:
        "把一次动手加入计划：把自己带着的一件道具对上当前舞台的一个具象物（锚点或布景），试它配不配、能不能让那处地方动起来。抽象通路不是目标；会不会这门手艺看角色，会发生什么看道具。",
      parameters: {
        type: "object",
        properties: {
          itemSeq: itemSeqSchema(availableItems, "要拿去对上的道具序号；必须是自己带着的"),
          ...(availableAnchorKeys.length > 0
            ? {
                targetAnchorKey: {
                  type: "string",
                  description: "要对上的锚点 key（与 targetItemSeq 二选一）",
                  enum: [...availableAnchorKeys],
                },
              }
            : {}),
          ...(sceneryItems.length > 0
            ? {
                targetItemSeq: itemSeqSchema(
                  sceneryItems,
                  "要对上的布景道具序号（与 targetAnchorKey 二选一）",
                ),
              }
            : {}),
        },
        required: ["itemSeq"],
      },
    },
  };
}

export function parseFit(args: Record<string, unknown>): FitAction {
  const itemSeq = parseItemSeqArg(args, ACTION_TOOL_NAMES.fit);
  const targetAnchorKey =
    typeof args.targetAnchorKey === "string" ? args.targetAnchorKey.trim() : "";
  const targetItemSeq =
    args.targetItemSeq === undefined
      ? undefined
      : parseItemSeq(args.targetItemSeq, `${ACTION_TOOL_NAMES.fit} 的 targetItemSeq`);
  if ((targetAnchorKey.length === 0) === (targetItemSeq === undefined)) {
    throw new GameError(
      "invalid_action",
      `${ACTION_TOOL_NAMES.fit} 需要 targetAnchorKey 或 targetItemSeq 二选一`,
    );
  }
  return {
    kind: "fit",
    itemSeq,
    ...(targetAnchorKey.length > 0 ? { targetAnchorKey } : {}),
    ...(targetItemSeq === undefined ? {} : { targetItemSeq }),
  };
}

export async function resolveFit(
  executor: Executor,
  stage: ResolvedFit["stage"],
  actorRow: ActorWithStageRow,
  action: FitAction,
): Promise<ResolvedFit> {
  const targetAnchorKey = action.targetAnchorKey?.trim();
  if ((targetAnchorKey !== undefined) === (action.targetItemSeq !== undefined)) {
    throw new GameError(
      "invalid_action",
      `${ACTION_TOOL_NAMES.fit} 需要 targetAnchorKey 或 targetItemSeq 二选一`,
    );
  }
  let targetAnchorName: string | undefined;
  let targetItemName: string | undefined;
  if (targetAnchorKey !== undefined) {
    const anchor = stage.anchors.find((candidate) => candidate.key === targetAnchorKey);
    if (!anchor) {
      throw new GameError("invalid_action", `当前舞台没有这个可交互锚点: ${targetAnchorKey}`);
    }
    targetAnchorName = anchor.name;
  } else if (action.targetItemSeq !== undefined) {
    const scenery = await resolveStageSceneryBySeq(executor, stage.id, action.targetItemSeq);
    targetItemName = scenery.name;
  }
  const transferItem = await resolveActorItemBySeq(executor, actorRow.actor.id, action.itemSeq);
  // 配不配得上由内容判断；引擎只要求这件道具声明了对应触发词的词缀。
  if (!hasAffixesFor(transferItem, "fit")) {
    throw new GameError("invalid_action", `这件道具没有可以拿去对上的词缀: ${transferItem.name}`);
  }
  return {
    kind: "fit",
    action,
    stage,
    transferItem,
    ...(targetAnchorName === undefined ? {} : { targetAnchorName }),
    ...(targetItemName === undefined ? {} : { targetItemName }),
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
  const targetName = resolved.targetAnchorName ?? resolved.targetItemName ?? "目标";
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  const content = `${actor.name}把${transferItem.name}对上${targetName}。`;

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
      ...(resolved.targetAnchorName ? { targetAnchor: resolved.targetAnchorName } : {}),
      ...(resolved.targetItemName ? { targetItem: resolved.targetItemName } : {}),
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
  return `你在${stage.name}的${targetName}把${transferItem.name}对上了。`;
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
    ...(resolved.targetAnchorName ? { targetAnchor: resolved.targetAnchorName } : {}),
    ...(resolved.targetItemName ? { targetScenery: resolved.targetItemName } : {}),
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
