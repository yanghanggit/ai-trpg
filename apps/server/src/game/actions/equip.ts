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
import { applyWearChange, resolveEquipChange } from "./wear";

const SLOT_LABELS = EQUIPMENT_SLOTS.map((slot) => `${slot}（${EQUIPMENT_SLOT_LABELS[slot]}）`).join(
  " / ",
);

/**
 * 穿上：模型只按道具名寻址。
 *
 * 槽位由大类推出（`${SLOT_LABELS}`），所以工具里没有槽位参数；显式槽留给 HTTP / CLI，
 * 只用于把「大类对不上槽」说清楚。
 */
export function buildEquipTool(wearableItemNames: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: "equip",
      description:
        `把背包里的一件道具穿上：穿到哪个槽由大类决定（${SLOT_LABELS}），不用指定。` +
        "同槽原本那件会被换下来，仍留在背包里。这算一个行动。",
      parameters: {
        type: "object",
        properties: {
          itemName: {
            type: "string",
            ...(wearableItemNames.length > 0 ? { enum: [...wearableItemNames] } : {}),
            description: "背包里要换上的道具名（此刻没穿着的那件）",
          },
        },
        required: ["itemName"],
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

/** 槽位可省略：省略后由道具大类推出，解析期不碰数据库。 */
export function parseEquip(args: Record<string, unknown>): EquipAction {
  const itemName = typeof args.itemName === "string" ? args.itemName.trim() : "";
  if (itemName.length === 0) {
    throw new GameError("invalid_action", "equip 需要非空 itemName");
  }
  return {
    kind: "equip",
    itemName,
    ...(args.slot === undefined ? {} : { slot: parseSlot(args.slot) }),
  };
}

export async function resolveEquip(
  executor: Executor,
  actorRow: ActorWithStageRow,
  action: EquipAction,
): Promise<ResolvedEquip> {
  const wear = await resolveEquipChange(executor, actorRow, action.itemName, action.slot);
  const change = wear.change;
  if (change.kind !== "equip") {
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
  const { feedback, affectsAppearance } = await applyWearChange(
    executor,
    gameId,
    actorRow,
    resolved.wear,
    now,
  );
  return { feedback, affectsAppearance };
}
