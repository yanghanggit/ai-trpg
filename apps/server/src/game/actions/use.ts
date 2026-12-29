import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { UseAction } from "../kernel/actor-action";
import { type AddressLookup, actionRef } from "../kernel/addressing/projection";
import {
  parseItemSeq,
  parseSignatureSeq,
  parseStageSeq,
  type SignatureSeq,
  type StageSeq,
} from "../kernel/addressing/refs";
import { type AffixesByTriggerKind, hasAffixesFor, staticAffixes } from "../kernel/affixes";
import type { ItemChoice } from "../kernel/item-state";
import { resolveActorItemBySeq, resolveStageSceneryBySeq } from "../lookup";
import { appendItemObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { RuleSnapshot } from "../values/rule-snapshot";
import { applyItemAction } from "./item-action";
import { itemSeqSchema, parseItemSeqArg } from "./item-targets";
import { targetSeqSchema } from "./targets";
import { ACTION_TOOL_NAMES } from "./tool-names";
import type { ResolvedUse } from "./types";

export function buildUseTool(
  availableItems: readonly ItemChoice[],
  targetSignatureSeqs: readonly SignatureSeq[],
  currentStageSeq: StageSeq,
  stageAnchorKeys: readonly string[] = [],
  sceneryItems: readonly ItemChoice[] = [],
): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.use,
      description:
        "把一次使用道具加入计划：使用一件自己带在身上的道具，作用于一个角色或当前舞台（二选一）。",
      parameters: {
        type: "object",
        properties: {
          itemSeq: itemSeqSchema(availableItems, "要使用的自己持有的道具序号"),
          targetSignatureSeq: targetSeqSchema(
            targetSignatureSeqs,
            "道具作用的对象角色的目标序号；可以是自己，也可以是尸体",
          ),
          targetStageSeq: {
            type: "integer",
            description: "道具作用的当前舞台序号",
            enum: [currentStageSeq],
          },
          ...(stageAnchorKeys.length > 0
            ? {
                targetAnchorKey: {
                  type: "string",
                  description:
                    "当前舞台的可交互锚点 key（仅配合 targetStageSeq，与 targetItemSeq 二选一）",
                  enum: [...stageAnchorKeys],
                },
              }
            : {}),
          ...(sceneryItems.length > 0
            ? {
                targetItemSeq: itemSeqSchema(
                  sceneryItems,
                  "当前舞台上的布景道具序号（仅配合 targetStageSeq，与 targetAnchorKey 二选一）",
                ),
              }
            : {}),
        },
        required: ["itemSeq"],
      },
    },
  };
}

export function parseUse(args: Record<string, unknown>): UseAction {
  const itemSeq = parseItemSeqArg(args, ACTION_TOOL_NAMES.use);
  const rawTargetSeq = args.targetSignatureSeq;
  const targetSignatureSeq =
    rawTargetSeq === undefined
      ? undefined
      : parseSignatureSeq(rawTargetSeq, `${ACTION_TOOL_NAMES.use} 的 targetSignatureSeq`);
  const rawTargetStageSeq = args.targetStageSeq;
  const targetStageSeq =
    rawTargetStageSeq === undefined
      ? undefined
      : parseStageSeq(rawTargetStageSeq, `${ACTION_TOOL_NAMES.use} 的 targetStageSeq`);
  const targetAnchorKey =
    typeof args.targetAnchorKey === "string" ? args.targetAnchorKey.trim() : "";
  const targetItemSeq =
    args.targetItemSeq === undefined
      ? undefined
      : parseItemSeq(args.targetItemSeq, `${ACTION_TOOL_NAMES.use} 的 targetItemSeq`);
  if ((targetSignatureSeq === undefined) === (targetStageSeq === undefined)) {
    throw new GameError(
      "invalid_action",
      `${ACTION_TOOL_NAMES.use} 需要 targetSignatureSeq 或 targetStageSeq 二选一`,
    );
  }
  if (targetAnchorKey.length > 0 && targetItemSeq !== undefined) {
    throw new GameError("invalid_action", "targetAnchorKey 与 targetItemSeq 只能二选一");
  }
  if ((targetAnchorKey.length > 0 || targetItemSeq !== undefined) && targetStageSeq === undefined) {
    throw new GameError(
      "invalid_action",
      "targetAnchorKey / targetItemSeq 只能与 targetStageSeq 一起使用",
    );
  }
  return {
    kind: "use",
    itemSeq,
    ...(targetSignatureSeq === undefined ? {} : { targetSignatureSeq }),
    ...(targetStageSeq === undefined ? {} : { targetStageSeq }),
    ...(targetAnchorKey.length > 0 ? { targetAnchorKey } : {}),
    ...(targetItemSeq === undefined ? {} : { targetItemSeq }),
  };
}

/** 静态词缀里是否有伤害 op；`use` 指向舞台时不成立。 */
function hasDamageOp(item: { affixes: AffixesByTriggerKind }): boolean {
  return staticAffixes(item, "use").some((affix) =>
    (affix.ops ?? []).some((op) => op.kind === "damage"),
  );
}

export async function resolveUse(
  executor: Executor,
  stage: ResolvedUse["stage"],
  actorRow: ActorWithStageRow,
  action: UseAction,
  targetActor?: ResolvedUse["target"],
): Promise<ResolvedUse> {
  const transferItem = await resolveActorItemBySeq(executor, actorRow.actor.id, action.itemSeq);
  // 在不在槽里不影响：只认那件道具自己的词缀。
  if (!hasAffixesFor(transferItem, "use")) {
    throw new GameError("invalid_action", `道具没有可用的使用词缀: ${transferItem.name}`);
  }
  const targetAnchorKey = action.targetAnchorKey?.trim();
  if (targetAnchorKey && action.targetStageSeq === undefined) {
    throw new GameError("invalid_action", "targetAnchorKey 只能与 targetStageSeq 一起使用");
  }
  if (action.targetItemSeq !== undefined && action.targetStageSeq === undefined) {
    throw new GameError("invalid_action", "targetItemSeq 只能与 targetStageSeq 一起使用");
  }
  if (targetAnchorKey && action.targetItemSeq !== undefined) {
    throw new GameError("invalid_action", "targetAnchorKey 与 targetItemSeq 只能二选一");
  }

  let target: ResolvedUse["target"];
  let targetAnchor: { name: string } | undefined;
  let targetScenery: { name: string } | undefined;
  let targetsStage = false;

  if (action.targetStageSeq !== undefined) {
    if (action.targetStageSeq !== stage.seq) {
      throw new GameError("invalid_action", "只能对当前所在舞台使用道具");
    }
    const anchor = targetAnchorKey
      ? stage.anchors.find((candidate) => candidate.key === targetAnchorKey)
      : undefined;
    if (targetAnchorKey !== undefined && !anchor) {
      throw new GameError("invalid_action", "当前舞台没有这个可交互锚点");
    }
    targetAnchor = anchor;
    if (action.targetItemSeq !== undefined) {
      targetScenery = await resolveStageSceneryBySeq(executor, stage.id, action.targetItemSeq);
    }
    if (hasDamageOp(transferItem)) {
      throw new GameError("invalid_action", "伤害词缀需要角色目标，不能作用于舞台、锚点或布景");
    }
    targetsStage = true;
  } else {
    if (!targetActor) {
      throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.use} 缺少目标`);
    }
    // 目标不要求存活：对尸体使用道具同样合法（例如未来的复活类玩法）。
    target = targetActor;
  }

  return {
    kind: "use",
    action,
    stage,
    transferItem,
    ...(target ? { target } : {}),
    ...(targetsStage ? { targetsStage: true } : {}),
    ...(targetAnchor ? { targetAnchorName: targetAnchor.name } : {}),
    ...(targetScenery ? { targetItemName: targetScenery.name } : {}),
  };
}

/**
 * `use` 的基础事件：引擎行为，不依赖词缀。
 *
 * 没有词缀的道具也可能被“使用”（例如把钟舌放回祭坛），这条记录保证动作在世界里
 * 留下痕迹；可见后果由观察模板追加。
 */
async function recordUseEvent(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedUse,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<string> {
  const { stage, transferItem, target, targetsStage } = resolved;
  const targetAnchor = targetsStage ? resolved.targetAnchorName : undefined;
  const targetScenery = targetsStage ? resolved.targetItemName : undefined;
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  const targetRef = target ? actionRef(address(target.id)) : undefined;
  const targetLabel = targetsStage ? stage.name : (targetRef ?? target?.name ?? "目标");
  const stageTargetName = targetAnchor ?? targetScenery;
  const stageAnchorText = stageTargetName ? `的${stageTargetName}` : "";
  const content = targetsStage
    ? `${actor.name}在${stage.name}${stageAnchorText}使用了${transferItem.name}。`
    : `${actor.name}对${targetLabel}使用了${transferItem.name}。`;

  await appendPublicMessage(executor, gameId, actor.id, {
    kind: "use",
    stageId: stage.id,
    ...(target ? { targetActorId: target.id } : {}),
    content,
  });
  await appendItemObservations(
    executor,
    gameId,
    stage,
    {
      actor,
      itemName: transferItem.name,
      event: "use",
      ...(target ? { target: { id: target.id } } : {}),
      ...(targetsStage ? { targetStageName: stage.name } : {}),
      ...(targetAnchor ? { targetAnchor } : {}),
      ...(targetScenery ? { targetItem: targetScenery } : {}),
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    stage.id,
    `# 舞台事件\n${content}`,
    {
      eventKind: "use",
      ...(target ? { targetActorId: target.id } : {}),
      ...(targetsStage ? { targetStageId: stage.id } : {}),
    },
    trace,
  );

  return targetsStage
    ? `你在${targetLabel}${stageAnchorText}使用了${transferItem.name}。`
    : `你对${targetLabel}使用了${transferItem.name}。`;
}

export async function applyUse(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedUse,
  now: Date,
  address: AddressLookup,
  ambush = false,
  rules: RuleSnapshot,
  trace?: TraceContext,
) {
  const targetAnchor = resolved.targetsStage ? resolved.targetAnchorName : undefined;
  const targetScenery = resolved.targetsStage ? resolved.targetItemName : undefined;
  const baseFeedback = await recordUseEvent(executor, gameId, actorRow, resolved, address, trace);
  const applied = await applyItemAction({
    executor,
    gameId,
    stage: resolved.stage,
    actorRow,
    item: resolved.transferItem,
    action: "use",
    ...(resolved.target ? { target: resolved.target } : {}),
    ...(targetAnchor ? { targetAnchor } : {}),
    ...(targetScenery ? { targetScenery } : {}),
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
