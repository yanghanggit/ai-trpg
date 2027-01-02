import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import type { PickupAction } from "../../kernel/actor-action";
import type { ItemChoice } from "../../kernel/item-state";
import { type StageContainerKind, stageContainerLabel } from "../../kernel/stage-container";
import { resolveStageItemBySeqOnStage } from "../../lookup";
import { appendItemObservations } from "../../observations/broadcast";
import { appendStageMemory } from "../../observations/direct";
import { appendPublicMessage } from "../../persistence/game-messages";
import { moveStageItemToActor } from "../../persistence/items";
import type { ActorWithStageRow, Executor } from "../../persistence/rows";
import { ACTION_TOOL_NAMES } from "../tool-names";
import { itemSeqSchema, parseItemSeqArg } from "./item-targets";
import type { ResolvedPickup } from "./types";

export function buildPickupTool(availableItems: readonly ItemChoice[] = []): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.pickup,
      description: "拾取当前舞台内的一件道具。",
      parameters: {
        type: "object",
        properties: {
          itemSeq: itemSeqSchema(availableItems, "要拾取的道具序号"),
        },
        required: ["itemSeq"],
      },
    },
  };
}

export function parsePickup(args: Record<string, unknown>): PickupAction {
  return { kind: "pickup", itemSeq: parseItemSeqArg(args, ACTION_TOOL_NAMES.pickup) };
}

/** 从道具行反查它挂在区域还是通路上；读模型已保证二选一且容器存在。 */
function containerOfStageItem(
  stage: ResolvedPickup["stage"],
  stageItem: ResolvedPickup["stageItem"],
): { kind: StageContainerKind; name: string } {
  if (stageItem.zoneKey !== null) {
    const zone = stage.zones.find((candidate) => candidate.key === stageItem.zoneKey);
    if (zone === undefined) {
      throw new GameError("invalid_state", `道具挂在未声明的区域上: ${stageItem.zoneKey}`);
    }
    return { kind: "zone", name: zone.name };
  }
  if (stageItem.gateKey !== null) {
    const gate = stage.gates.find((candidate) => candidate.key === stageItem.gateKey);
    if (gate === undefined) {
      throw new GameError("invalid_state", `道具挂在未声明的通路上: ${stageItem.gateKey}`);
    }
    return { kind: "gate", name: gate.name };
  }
  throw new GameError("invalid_state", "舞台道具的作用域不合法：zone_key 与 gate_key 必须二选一");
}

export async function resolvePickup(
  executor: Executor,
  stage: ResolvedPickup["stage"],
  action: PickupAction,
): Promise<ResolvedPickup> {
  const stageItem = await resolveStageItemBySeqOnStage(executor, stage.id, action.itemSeq);
  const container = containerOfStageItem(stage, stageItem);
  return {
    kind: "pickup",
    action,
    stage,
    stageItem,
    containerKind: container.kind,
    containerName: container.name,
  };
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

  const container = stageContainerLabel(resolved.containerKind, resolved.containerName);
  const content = `${actor.name}从${container}上拾取了${stageItem.name}。`;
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
      containerKind: resolved.containerKind,
      containerName: resolved.containerName,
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
  return `你从${container}上拾取了${stageItem.name}。`;
}
