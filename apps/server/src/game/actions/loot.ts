import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import { type AddressLookup, actionRef } from "../kernel/addressing";
import type { LootAction } from "../kernel/types";
import { assertNotSelf, isAlive, listActorItems } from "../lookup";
import { appendItemObservations, appendStageMemory } from "../observations";
import { appendPublicMessage } from "../persistence/game-messages";
import { transferItemToActor } from "../persistence/items";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedLoot } from "../settle-plan/types";

/**
 * 搜刮尸体：与 `pickup` 平行的取物入口，对象只能是同舞台的尸体。
 *
 * 与 `steal` 的分工由对象决定：活人走 `steal`（私密），尸体走 `loot`（公开）。
 * 穿戴保护与活人一致：正穿在身上的武器、护甲与饰品同样拿不走——搜刮只动未穿着的那部分。
 * 不传道具名即搜刮其余全部：背包没有上限，逐件取走只是噪声。
 */
export function buildLootTool(targetActorHandles: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: "loot",
      description:
        "把一次搜刮加入计划：从同舞台的尸体上取走道具，在场的人都看得见。尸体身上正穿着的武器、护甲与饰品拿不走，与活人一致。省略 itemNames 就取走其余全部。只能对尸体，活人用 steal。",
      parameters: {
        type: "object",
        properties: {
          targetActorHandle: {
            type: "string",
            description: "被搜刮的同舞台尸体的引用（名字 或 #编号）",
            ...(targetActorHandles.length > 0 ? { enum: [...targetActorHandles] } : {}),
          },
          itemNames: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            description:
              "要取走的道具名列表；省略或留空表示把尸体身上没穿着的道具全拿走，按列表顺序结算",
          },
        },
        required: ["targetActorHandle"],
      },
    },
  };
}

/** 省略与空列表等价：都表示搜刮全部；给了名字就必须非空且不重复。 */
export function parseLoot(args: Record<string, unknown>): LootAction {
  const targetActorHandle =
    typeof args.targetActorHandle === "string" ? args.targetActorHandle.trim() : "";
  if (targetActorHandle.length === 0) {
    throw new GameError("invalid_action", "loot 需要非空 targetActorHandle");
  }
  const raw = args.itemNames;
  if (raw === undefined) {
    return { kind: "loot", targetActorHandle };
  }
  if (!Array.isArray(raw)) {
    throw new GameError("invalid_action", "loot 的 itemNames 必须是道具名数组");
  }
  const itemNames = raw.map((value) => (typeof value === "string" ? value.trim() : ""));
  if (itemNames.some((name) => name.length === 0)) {
    throw new GameError("invalid_action", "loot 的 itemNames 不能含空名字");
  }
  if (new Set(itemNames).size !== itemNames.length) {
    throw new GameError("invalid_action", "loot 的 itemNames 不能重复");
  }
  if (itemNames.length === 0) {
    return { kind: "loot", targetActorHandle };
  }
  return { kind: "loot", targetActorHandle, itemNames };
}

/**
 * 尸体没有检索豁免：武器、护甲与材料都能搜，但穿戴保护与活人一致——
 * 正穿在尸体身上的那一件拿不走。默认搜刮只展开未穿着的部分，因此不会因为
 * 尸体穿着装备而整次不成立；点名点到了穿戴中的一件，整批都不成立。
 * 活人不是搜刮对象——那条路留给 steal，两边的拒绝文案互相指路。
 */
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
  const owned = await listActorItems(executor, target.id);
  const byName = new Map(owned.map((row) => [row.name, row] as const));
  const worn = new Set(Object.values(target.equipment));
  if (action.itemNames === undefined) {
    const lootable = owned.filter((row) => !worn.has(row.name));
    if (lootable.length === 0) {
      throw new GameError(
        "invalid_action",
        owned.length === 0
          ? `${target.name}身上没有可搜刮的道具`
          : `${target.name}身上剩下的道具都还穿着，搜不走: ${owned.map((row) => row.name).join("、")}`,
      );
    }
    return { kind: "loot", action, stage, target, items: lootable };
  }
  const missing = action.itemNames.filter((name) => !byName.has(name));
  if (missing.length > 0) {
    throw new GameError("invalid_action", `${target.name}身上没有这些道具: ${missing.join("、")}`);
  }
  const stillWorn = action.itemNames.filter((name) => worn.has(name));
  if (stillWorn.length > 0) {
    throw new GameError(
      "invalid_action",
      `${target.name}身上还穿着这些道具，拿不走: ${stillWorn.join("、")}`,
    );
  }
  const items = action.itemNames.map((name) => {
    const item = byName.get(name);
    if (!item) {
      // 上面已整批校验过，这里只防同一事务里被写走。
      throw new GameError("invalid_action", `${target.name}身上没有这件道具: ${name}`);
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

  // 解析期已经排除穿戴中的道具，所以这里只搬行，尸体身上的穿戴槽不需要动。
  for (const item of resolved.items) {
    await transferItemToActor(executor, item, looter.id);
  }

  // 搜刮是公开行为：与 pickup 同级，不沿用 steal 的私密可见性。
  const content = `${looter.name}从${corpse.name}的尸体上搜走了${itemNames.join("、")}。`;
  await appendPublicMessage(executor, gameId, looter.id, {
    kind: "loot",
    stageId: resolved.stage.id,
    targetActorId: corpse.id,
    visibility: "stage",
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
