import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { PickupAction } from "../kernel/types";
import { resolveStageItemByName } from "../lookup";
import { appendItemObservations, appendStageMemory } from "../observations";
import { appendPublicMessage } from "../persistence/game-messages";
import { moveStageItemToActor } from "../persistence/items";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedPickup } from "../settle-plan/types";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildPickupTool(
  availableAnchorKeys: readonly string[] = [],
  availableItemNames: readonly string[] = [],
): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.pickup,
      description:
        "把一次拾取加入计划：从当前舞台的某个锚点上取下一件道具，放进自己的背包。锚点与道具必须匹配。",
      parameters: {
        type: "object",
        properties: {
          targetAnchorKey: {
            type: "string",
            description: "道具所在的锚点 key",
            ...(availableAnchorKeys.length > 0 ? { enum: [...availableAnchorKeys] } : {}),
          },
          itemName: {
            type: "string",
            description: "要拾取的、挂在该锚点上的道具名",
            ...(availableItemNames.length > 0 ? { enum: [...new Set(availableItemNames)] } : {}),
          },
        },
        required: ["targetAnchorKey", "itemName"],
      },
    },
  };
}

export function parsePickup(args: Record<string, unknown>): PickupAction {
  const targetAnchorKey =
    typeof args.targetAnchorKey === "string" ? args.targetAnchorKey.trim() : "";
  const itemName = typeof args.itemName === "string" ? args.itemName.trim() : "";
  if (targetAnchorKey.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.pickup} 需要非空 targetAnchorKey`);
  }
  if (itemName.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.pickup} 需要非空 itemName`);
  }
  return { kind: "pickup", targetAnchorKey, itemName };
}

export async function resolvePickup(
  executor: Executor,
  stage: ResolvedPickup["stage"],
  action: PickupAction,
): Promise<ResolvedPickup> {
  const anchor = stage.anchors.find((candidate) => candidate.key === action.targetAnchorKey);
  if (!anchor) {
    throw new GameError("invalid_action", `当前舞台没有这个可交互锚点: ${action.targetAnchorKey}`);
  }
  const stageItem = await resolveStageItemByName(executor, stage.id, anchor, action.itemName);
  return { kind: "pickup", action, stage, stageItem, anchorName: anchor.name };
}

export async function applyPickup(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedPickup,
  trace?: TraceContext,
): Promise<string> {
  const actor = { id: actorRow.actor.id, name: actorRow.actor.name };
  const stageItem = resolved.stageItem;

  await moveStageItemToActor(executor, stageItem, actor.id);

  const content = `${actor.name}从${resolved.anchorName}上拾取了${stageItem.name}。`;
  await appendPublicMessage(executor, gameId, actor.id, {
    kind: "pickup",
    stageId: resolved.stage.id,
    content,
  });
  await appendItemObservations(
    executor,
    gameId,
    resolved.stage,
    {
      actor,
      itemName: stageItem.name,
      event: "pickup",
      anchorName: resolved.anchorName,
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${content}`,
    {
      eventKind: "pickup",
    },
    trace,
  );
  return `你从${resolved.anchorName}上拾取了${stageItem.name}。`;
}
