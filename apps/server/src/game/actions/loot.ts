import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { LootAction } from "../kernel/actor-action";
import { type AddressLookup, actionRef } from "../kernel/addressing/projection";
import type { SignatureSeq } from "../kernel/addressing/refs";
import { assertNotSelf, isAlive, listDropBagItems } from "../lookup";
import { appendItemObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import { moveDropBagItemToActor } from "../persistence/items";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedLoot } from "../settle-plan/types";
import { parseItemSeqList } from "./item-seqs";
import { itemSeqListSchema } from "./item-targets";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import { ACTION_TOOL_NAMES } from "./tool-names";

/**
 * 搜刮尸体：只能从尸体的掉落背包里取物，同舞台、公开，与活人的 `steal` 分工。
 * 装备类留在原背包，不在这条通道上；不传道具序号即搬空掉落背包。
 */
export function buildLootTool(targetSignatureSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.loot,
      description:
        "把一次搜刮加入计划：从同舞台尸体的掉落背包里取走道具，在场的人都看得见。省略 itemSeqs 就取走掉落背包全部。只能对尸体，活人用 steal。",
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: targetSeqSchema(targetSignatureSeqs, "被搜刮的同舞台尸体的目标序号"),
          itemSeqs: itemSeqListSchema(
            [],
            "要取走的道具序号列表；省略或留空表示把尸体掉落背包里的道具全拿走，按列表顺序结算",
            { minItems: 1 },
          ),
        },
        required: ["targetSignatureSeq"],
      },
    },
  };
}

/** 省略与空列表等价：都表示搜刮全部；给了序号就必须非空且不重复。 */
export function parseLoot(args: Record<string, unknown>): LootAction {
  const targetSignatureSeq = parseTargetSeq(args, ACTION_TOOL_NAMES.loot);
  const raw = args.itemSeqs;
  if (raw === undefined) {
    return { kind: "loot", targetSignatureSeq };
  }
  const itemSeqs = parseItemSeqList(raw, "loot");
  if (itemSeqs.length === 0) {
    return { kind: "loot", targetSignatureSeq };
  }
  return { kind: "loot", targetSignatureSeq, itemSeqs };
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
    throw new GameError("invalid_action", `${target.name}还活着，搜刮只对尸体；活人用 steal`);
  }
  const owned = await listDropBagItems(executor, target.id);
  const bySeq = new Map(owned.map((row) => [row.seq, row] as const));
  if (action.itemSeqs === undefined) {
    if (owned.length === 0) {
      throw new GameError("invalid_action", `${target.name}的掉落背包里没有可搜刮的道具`);
    }
    return { kind: "loot", action, stage, target, items: owned };
  }
  const missing = action.itemSeqs.filter((seq) => !bySeq.has(seq));
  if (missing.length > 0) {
    throw new GameError(
      "invalid_action",
      `${target.name}的掉落背包里没有这些道具序号: ${missing.join("、")}`,
    );
  }
  const items = action.itemSeqs.map((seq) => {
    const item = bySeq.get(seq);
    if (!item) {
      // 上面已整批校验过，这里只防同一事务里被写走。
      throw new GameError("invalid_action", `${target.name}的掉落背包里没有这件道具序号: ${seq}`);
    }
    return item;
  });
  return { kind: "loot", action, stage, target, items };
}

export async function applyLoot(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedLoot,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<string> {
  const looter = { id: actorRow.actor.id, name: actorRow.actor.name };
  const corpse = { id: resolved.target.id, name: resolved.target.name };
  const itemNames = resolved.items.map((item) => item.name);

  // 只从掉落背包搬行：装备类不在掉落背包里，尸体穿戴槽不需要动。
  for (const item of resolved.items) {
    await moveDropBagItemToActor(executor, item, looter.id);
  }

  // 搜刮是公开行为：与 pickup 同级，不沿用 steal 的私密可见性。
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
  return `你从${actionRef(address(corpse.id))}的尸体上搜走了${itemNames.join("、")}。`;
}
