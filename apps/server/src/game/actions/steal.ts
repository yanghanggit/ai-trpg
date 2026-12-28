import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import { equippedSlotOf, withoutEquippedItem } from "../item-state/slots";
import type { StealAction } from "../kernel/actor-action";
import { type AddressLookup, actionRef } from "../kernel/addressing/projection";
import type { SignatureSeq } from "../kernel/addressing/refs";
import { assertNotSelf, isAlive, resolveActorItemBySeq } from "../lookup";
import { appendItemObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { setActorEquipment } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import { transferItemToActor } from "../persistence/items";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedSteal } from "../settle-plan/types";
import { itemSeqSchema, parseItemSeqArg } from "./item-targets";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildStealTool(targetSignatureSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.steal,
      description:
        "把一次窃取加入计划：从同舞台的活人身上取走一件背包里的道具，拿不走目标穿戴中的东西。动手一定留下痕迹，目标会察觉。尸体不能偷，用 loot。",
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: targetSeqSchema(
            targetSignatureSeqs,
            "被取走道具的同舞台角色的目标序号",
          ),
          itemSeq: itemSeqSchema([], "要取走的道具序号；先用 inspect 看清目标有哪些道具"),
        },
        required: ["targetSignatureSeq", "itemSeq"],
      },
    },
  };
}

export function parseSteal(args: Record<string, unknown>): StealAction {
  const targetSignatureSeq = parseTargetSeq(args, ACTION_TOOL_NAMES.steal);
  const itemSeq = parseItemSeqArg(args, ACTION_TOOL_NAMES.steal);
  return { kind: "steal", targetSignatureSeq, itemSeq };
}

/**
 * 偷窃只看活人：死者的东西走 loot，两边的拒绝文案互相指路。
 *
 * 这里只做结构校验（不能偷自己、不能偷穿戴中的东西）；察觉与否不判定，一律留痕。
 */
export async function resolveSteal(
  executor: Executor,
  stage: ResolvedSteal["stage"],
  actorRow: ActorWithStageRow,
  action: StealAction,
  target: ResolvedSteal["target"],
): Promise<ResolvedSteal> {
  assertNotSelf(target, actorRow.actor.id);
  if (!isAlive(target)) {
    throw new GameError("invalid_action", `${target.name}已经死了，搜刮尸体用 loot`);
  }
  const transferItem = await resolveActorItemBySeq(executor, target.id, action.itemSeq);
  if (equippedSlotOf(target.equipment, transferItem.seq) !== undefined) {
    throw new GameError(
      "invalid_action",
      `${target.name}还活着，拿不走已装备的道具: ${transferItem.name}`,
    );
  }
  return { kind: "steal", action, stage, target, transferItem };
}

export async function applySteal(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedSteal,
  now: Date,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<string> {
  const thief = { id: actorRow.actor.id, name: actorRow.actor.name };
  const target = { id: resolved.target.id, name: resolved.target.name };
  const item = resolved.transferItem;

  await transferItemToActor(executor, item, thief.id);
  await setActorEquipment(
    executor,
    target.id,
    withoutEquippedItem(resolved.target.equipment, item.seq),
    now,
  );

  const content = `${thief.name}从${target.name}身上取走了${item.name}。`;
  await appendPublicMessage(executor, gameId, thief.id, {
    kind: "steal",
    stageId: resolved.stage.id,
    targetActorId: target.id,
    content,
  });
  await appendItemObservations(
    executor,
    gameId,
    resolved.stage,
    {
      actor: thief,
      itemName: item.name,
      event: "steal",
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
      eventKind: "steal",
      targetActorId: target.id,
    },
    trace,
  );
  return `你从${actionRef(address(target.id))}身上取走了${item.name}；${actionRef(
    address(target.id),
  )}察觉到了。`;
}
