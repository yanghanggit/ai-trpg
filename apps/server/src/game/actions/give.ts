import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import { participatesInAppearance, withoutEquippedItem } from "../item-state";
import { type AddressLookup, actionRef } from "../kernel/addressing";
import type { GiveAction } from "../kernel/types";
import { assertNotSelf, resolveActorItem } from "../lookup";
import { appendItemObservations, appendStageMemory } from "../observations";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import { transferItemToActor } from "../persistence/items";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedGive } from "../settle-plan/types";
import type { ActionResult } from "./registry";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildGiveTool(targetActorHandles: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.give,
      description:
        "把一次给予加入计划：把自己持有的一件道具交给同舞台的一个角色，舞台内其他角色也能看见。",
      parameters: {
        type: "object",
        properties: {
          targetActorHandle: {
            type: "string",
            description: "接收道具的同舞台角色的引用（名字 或 #编号）；尸体也可以",
            ...(targetActorHandles.length > 0 ? { enum: [...targetActorHandles] } : {}),
          },
          itemName: {
            type: "string",
            description: "要交出的自己持有的道具名",
          },
        },
        required: ["targetActorHandle", "itemName"],
      },
    },
  };
}

export function parseGive(args: Record<string, unknown>): GiveAction {
  const targetActorHandle =
    typeof args.targetActorHandle === "string" ? args.targetActorHandle.trim() : "";
  const itemName = typeof args.itemName === "string" ? args.itemName.trim() : "";
  if (targetActorHandle.length === 0 || itemName.length === 0) {
    throw new GameError(
      "invalid_action",
      `${ACTION_TOOL_NAMES.give} 需要非空 targetActorHandle 与 itemName`,
    );
  }
  return { kind: "give", targetActorHandle, itemName };
}

/** 校验 give：目标不是自己，自己确实持有该道具；尸体也可以是接收方。 */
export async function resolveGive(
  executor: Executor,
  stage: ResolvedGive["stage"],
  actorId: string,
  action: GiveAction,
  target: ResolvedGive["target"],
): Promise<ResolvedGive> {
  assertNotSelf(target, actorId);
  const transferItem = await resolveActorItem(executor, actorId, action.itemName);
  return { kind: "give", action, stage, target, transferItem };
}

export async function applyGive(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedGive,
  now: Date,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<ActionResult> {
  const giver = { id: actorRow.actor.id, name: actorRow.actor.name };
  const target = { id: resolved.target.id, name: resolved.target.name };
  const item = resolved.transferItem;
  // 交出的可能正是身上那件：索引会跟着变，外观输入也跟着变。
  const wasWorn = Object.values(actorRow.actor.equipment).includes(item.name);

  await transferItemToActor(executor, item, target.id);
  await setActorEquipment(
    executor,
    giver.id,
    withoutEquippedItem(actorRow.actor.equipment, item.name),
    now,
  );

  const content = `${giver.name}把${item.name}交给了${target.name}。`;
  await appendPublicMessage(executor, gameId, giver.id, {
    kind: "give",
    stageId: resolved.stage.id,
    targetActorId: target.id,
    visibility: "stage",
    content,
  });
  await appendItemObservations(
    executor,
    gameId,
    resolved.stage,
    {
      actor: giver,
      itemName: item.name,
      event: "give",
      target,
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${content}`,
    {
      eventKind: "give",
      targetActorId: target.id,
    },
    trace,
  );
  return {
    feedback: `你把${item.name}交给了${actionRef(address(target.id))}。`,
    affectsAppearance: wasWorn && participatesInAppearance(item),
  };
}
