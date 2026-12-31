import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { participatesInAppearance } from "../item-state/project";
import { equippedSlotOf, withoutEquippedItem } from "../item-state/slots";
import type { GiveAction } from "../kernel/actor-action";
import { type AddressLookup, actionRef } from "../kernel/addressing/projection";
import type { SignatureSeq } from "../kernel/addressing/refs";
import type { ItemChoice } from "../kernel/item-state";
import { assertNotSelf, isAlive, resolveActorItemBySeq } from "../lookup";
import { appendItemObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import { transferItemToActor, transferItemToDroppedItem } from "../persistence/items";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import { itemSeqSchema, parseItemSeqArg } from "./item-targets";
import type { ActionResult } from "./registry";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import { ACTION_TOOL_NAMES } from "./tool-names";
import type { ResolvedGive } from "./types";

export function buildGiveTool(
  targetSignatureSeqs: readonly SignatureSeq[],
  ownItems: readonly ItemChoice[] = [],
): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.give,
      description: "把自己持有的一件道具交给同舞台的一个角色，旁人也能看见。",
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: targetSeqSchema(
            targetSignatureSeqs,
            "接收道具的同舞台角色的目标序号；尸体也可以",
          ),
          itemSeq: itemSeqSchema(ownItems, "要交出的自己持有的道具序号"),
        },
        required: ["targetSignatureSeq", "itemSeq"],
      },
    },
  };
}

export function parseGive(args: Record<string, unknown>): GiveAction {
  const targetSignatureSeq = parseTargetSeq(args, ACTION_TOOL_NAMES.give);
  const itemSeq = parseItemSeqArg(args, ACTION_TOOL_NAMES.give);
  return { kind: "give", targetSignatureSeq, itemSeq };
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
  const transferItem = await resolveActorItemBySeq(executor, actorId, action.itemSeq);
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
  const wasWorn = equippedSlotOf(actorRow.actor.equipment, item.seq) !== undefined;

  // 死者不随身携带：交给死者的道具直接落进掉落道具。
  if (isAlive(resolved.target)) {
    await transferItemToActor(executor, item, target.id);
  } else {
    await transferItemToDroppedItem(executor, item, target.id);
  }
  await setActorEquipment(
    executor,
    giver.id,
    withoutEquippedItem(actorRow.actor.equipment, item.seq),
    now,
  );

  const content = `${giver.name}把${item.name}交给了${target.name}。`;
  await appendPublicMessage(executor, gameId, giver.id, {
    kind: "give",
    stageId: resolved.stage.id,
    targetActorId: target.id,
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
