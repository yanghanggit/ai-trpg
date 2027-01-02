import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import { withoutEquippedItem } from "../../item-state/slots";
import type { LootAction } from "../../kernel/actor-action";
import { type AddressLookup, actionRef } from "../../kernel/addressing/projection";
import type { SignatureSeq } from "../../kernel/addressing/refs";
import { assertNotSelf, isAlive, listDroppedItems } from "../../lookup";
import { appendItemObservations } from "../../observations/broadcast";
import { appendStageMemory } from "../../observations/direct";
import { setActorEquipment } from "../../persistence/actors";
import { hasPendingCorpseTask } from "../../persistence/corpse-tasks";
import { appendPublicMessage } from "../../persistence/game-messages";
import { moveDroppedItemToActor } from "../../persistence/items";
import type { ActorWithStageRow, Executor } from "../../persistence/rows";
import { ACTION_TOOL_NAMES } from "../tool-names";
import type { ActionResult } from "./registry";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import type { ResolvedLoot } from "./types";

/**
 * 搜刮尸体：把同舞台尸体的掉落道具整批搬空，公开；
 * 正穿在尸体上的装备被拿走时同时脱装。
 */
export function buildLootTool(targetSignatureSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.loot,
      description: "把同舞台尸体的掉落道具全部取走，在场的人都看得见。",
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: targetSeqSchema(targetSignatureSeqs, "被搜刮的同舞台尸体的目标序号"),
        },
        required: ["targetSignatureSeq"],
      },
    },
  };
}

export function parseLoot(args: Record<string, unknown>): LootAction {
  return { kind: "loot", targetSignatureSeq: parseTargetSeq(args, ACTION_TOOL_NAMES.loot) };
}

export async function resolveLoot(
  executor: Executor,
  stage: ResolvedLoot["stage"],
  actorId: string,
  action: LootAction,
  target: ResolvedLoot["target"],
): Promise<ResolvedLoot> {
  assertNotSelf(target, actorId);
  if (isAlive(target)) {
    throw new GameError("invalid_action", `${target.name}还活着，搜刮只对尸体`);
  }
  // 收尾未完成的尸体不搜：保证尸体外观与掉落都已落定，不与收尾作业并发。
  if (await hasPendingCorpseTask(executor, target.id)) {
    throw new GameError("invalid_action", `${target.name}的尸体收尾还没完成，稍后再搜刮`);
  }
  const items = await listDroppedItems(executor, target.id);
  if (items.length === 0) {
    throw new GameError("invalid_action", `${target.name}的掉落道具里没有可搜刮的道具`);
  }
  return { kind: "loot", action, stage, target, items };
}

export async function applyLoot(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedLoot,
  now: Date,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<ActionResult> {
  const looter = { id: actorRow.actor.id, name: actorRow.actor.name };
  const corpse = { id: resolved.target.id, name: resolved.target.name };
  const itemNames = resolved.items.map((item) => item.name);

  for (const item of resolved.items) {
    await moveDroppedItemToActor(executor, item, looter.id);
  }
  // 拿走的若是尸体正穿着的装备，槽位引用同事务清掉。
  let corpseEquipment = resolved.target.equipment;
  for (const item of resolved.items) {
    corpseEquipment = withoutEquippedItem(corpseEquipment, item.seq);
  }
  const wornTaken = resolved.items.some((item) =>
    Object.values(resolved.target.equipment).includes(item.seq),
  );
  if (wornTaken) {
    await setActorEquipment(executor, corpse.id, corpseEquipment, now);
  }

  // 搜刮是公开行为：在场者都能看见。
  const content = `${looter.name}从${corpse.name}的尸体上搜走了${itemNames.join("、")}。`;
  await appendPublicMessage(executor, gameId, looter.id, {
    kind: "loot",
    stageId: resolved.stage.id,
    targetActorId: corpse.id,
    content,
  });
  await appendItemObservations(
    executor,
    gameId,
    resolved.stage,
    {
      actor: looter,
      event: "loot",
      target: corpse,
      itemNames,
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${content}`,
    {
      eventKind: "loot",
      targetActorId: corpse.id,
    },
    trace,
  );
  return {
    feedback: `你从${actionRef(address(corpse.id))}的尸体上搜走了${itemNames.join("、")}。`,
    ...(wornTaken ? { appearanceVictims: [corpse.id] } : {}),
  };
}
