import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import {
  EQUIPMENT_SLOT_LABELS,
  EQUIPMENT_SLOTS,
  type EquipAction,
  type EquipmentSlot,
} from "../kernel/types";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedEquip } from "../settle-plan/types";
import type { ActionResult } from "./registry";
import { applyWearChanges, resolveWearChanges } from "./wear";

const SLOT_LABELS = EQUIPMENT_SLOTS.map((slot) => `${slot}（${EQUIPMENT_SLOT_LABELS[slot]}）`).join(
  " / ",
);

export function buildEquipTool(wearableItemNames: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: "equip",
      description: `把背包里的一件道具穿到槽位：${SLOT_LABELS}。同槽原有道具会被替换并留在背包。`,
      parameters: {
        type: "object",
        properties: {
          itemName: {
            type: "string",
            ...(wearableItemNames.length > 0 ? { enum: [...wearableItemNames] } : {}),
            description: "背包里要穿戴的道具名",
          },
          slot: {
            type: "string",
            enum: [...EQUIPMENT_SLOTS],
            description: "目标槽位（必须接受该道具的大类）",
          },
        },
        required: ["itemName", "slot"],
      },
    },
  };
}

export function parseSlot(value: unknown): EquipmentSlot {
  const slot = typeof value === "string" ? value.trim() : "";
  if (!EQUIPMENT_SLOTS.includes(slot as EquipmentSlot)) {
    throw new GameError("invalid_action", `未知的装备槽位: ${slot}`);
  }
  return slot as EquipmentSlot;
}

export function parseEquip(args: Record<string, unknown>): EquipAction {
  const itemName = typeof args.itemName === "string" ? args.itemName.trim() : "";
  if (itemName.length === 0) {
    throw new GameError("invalid_action", "equip 需要非空 itemName");
  }
  return { kind: "equip", itemName, slot: parseSlot(args.slot) };
}

/**
 * 单件换装只是批量换装的一条：解析与落账都走 `wear.ts`，这里只把结果摆成动作形状。
 */
export async function resolveEquip(
  executor: Executor,
  actorRow: ActorWithStageRow,
  action: EquipAction,
): Promise<ResolvedEquip> {
  const wear = await resolveWearChanges(executor, actorRow, [
    { kind: "equip", itemName: action.itemName, slot: action.slot },
  ]);
  const change = wear.changes[0];
  if (change === undefined || change.kind !== "equip") {
    throw new GameError("invalid_state", `equip 解析结果不成立: ${action.itemName}`);
  }
  return {
    kind: "equip",
    action,
    stage: actorRow.stage,
    item: change.item,
    ...(change.replaced === undefined ? {} : { replaced: change.replaced }),
    wear,
  };
}

export async function applyEquip(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedEquip,
  now: Date,
): Promise<ActionResult> {
  // 公共事件流是上帝视角：穿什么、穿在哪个槽，是一条世界事实，与别的动作一样落一行。
  // 旁人能否据此知道发生了什么，是读法的事——角色记忆走各自的外观观察，与这行无关。
  const { feedback, affectsAppearance } = await applyWearChanges(
    executor,
    gameId,
    actorRow,
    resolved.wear,
    now,
  );
  return { feedback, affectsAppearance };
}
