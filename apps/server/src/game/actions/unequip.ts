import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import {
  EQUIPMENT_SLOT_LABELS,
  EQUIPMENT_SLOTS,
  type EquipmentSlot,
  type UnequipAction,
} from "../kernel/types";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedUnequip } from "../settle-plan/types";
import { parseSlot } from "./equip";
import type { ActionResult } from "./registry";
import { applyWearChanges, resolveWearChanges } from "./wear";

const SLOT_LABELS = EQUIPMENT_SLOTS.map((slot) => `${slot}（${EQUIPMENT_SLOT_LABELS[slot]}）`).join(
  " / ",
);

export function buildUnequipTool(occupiedSlots: readonly EquipmentSlot[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: "unequip",
      description: `卸下某个槽位的装备：${SLOT_LABELS}。卸下的道具仍留在背包里。`,
      parameters: {
        type: "object",
        properties: {
          slot: {
            type: "string",
            ...(occupiedSlots.length > 0 ? { enum: [...occupiedSlots] } : {}),
            description: "要卸下的槽位",
          },
        },
        required: ["slot"],
      },
    },
  };
}

export function parseUnequip(args: Record<string, unknown>): UnequipAction {
  return { kind: "unequip", slot: parseSlot(args.slot) };
}

/** 单件卸装只是批量换装的一条：解析与落账都走 `wear.ts`。 */
export async function resolveUnequip(
  executor: Executor,
  actorRow: ActorWithStageRow,
  action: UnequipAction,
): Promise<ResolvedUnequip> {
  const wear = await resolveWearChanges(executor, actorRow, [
    { kind: "unequip", slot: action.slot },
  ]);
  const change = wear.changes[0];
  if (change === undefined || change.kind !== "unequip") {
    throw new GameError("invalid_state", `unequip 解析结果不成立: ${action.slot}`);
  }
  return {
    kind: "unequip",
    action,
    stage: actorRow.stage,
    itemName: change.itemName,
    wear,
  };
}

export async function applyUnequip(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedUnequip,
  now: Date,
): Promise<ActionResult> {
  const { feedback, affectsAppearance } = await applyWearChanges(
    executor,
    gameId,
    actorRow,
    resolved.wear,
    now,
  );
  return { feedback, affectsAppearance };
}
