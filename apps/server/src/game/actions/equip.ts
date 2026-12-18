import type { TraceContext } from "../../debug/trace";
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
import { parseNameList } from "./names";
import type { ActionResult } from "./registry";
import { ACTION_TOOL_NAMES } from "./tool-names";
import { applyWearChanges, resolveEquipChanges } from "./wear";

const SLOT_LABELS = EQUIPMENT_SLOTS.map((slot) => `${slot}（${EQUIPMENT_SLOT_LABELS[slot]}）`).join(
  " / ",
);

/** 一次最多穿几件：槽只有三个，多给的件必然有一件无处可放。 */
const MAX_EQUIP_ITEMS = EQUIPMENT_SLOTS.length;

/**
 * 穿上：模型只按道具名寻址，一次可以给多件。
 *
 * 槽位由大类推出（`${SLOT_LABELS}`），所以工具里没有槽位参数：一个槽一件，
 * 给了多件就按数组顺序占槽，没有第二套寻址方式可填错。
 */
export function buildEquipTool(wearableItemNames: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.equip,
      description:
        `把背包里的道具穿上：穿到哪个槽由大类决定（${SLOT_LABELS}），不用指定。` +
        `一次可以给多件（最多 ${MAX_EQUIP_ITEMS} 件，一个槽一件）；同槽原本那件会被换下来，仍留在背包里。`,
      parameters: {
        type: "object",
        properties: {
          itemNames: {
            type: "array",
            items: {
              type: "string",
              ...(wearableItemNames.length > 0 ? { enum: [...wearableItemNames] } : {}),
            },
            minItems: 1,
            maxItems: MAX_EQUIP_ITEMS,
            description: "背包里要换上的道具名（此刻没穿着的那些），按这个顺序占槽",
          },
        },
        required: ["itemNames"],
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

/** 穿上只有一种寻址：道具名，一件或多件；槽位一律由大类推出。 */
export function parseEquip(args: Record<string, unknown>): EquipAction {
  const itemNames = parseNameList(args.itemNames, "equip");
  if (itemNames.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.equip} 的 itemNames 不能为空`);
  }
  if (itemNames.length > MAX_EQUIP_ITEMS) {
    throw new GameError(
      "invalid_action",
      `equip 一次最多 ${MAX_EQUIP_ITEMS} 件，实际给了 ${itemNames.length} 件`,
    );
  }
  return { kind: "equip", itemNames };
}

export async function resolveEquip(
  executor: Executor,
  actorRow: ActorWithStageRow,
  action: EquipAction,
): Promise<ResolvedEquip> {
  const wear = await resolveEquipChanges(executor, actorRow, action.itemNames);
  return { kind: "equip", action, stage: actorRow.stage, wear };
}

export async function applyEquip(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedEquip,
  now: Date,
  trace?: TraceContext,
): Promise<ActionResult> {
  const { feedback, affectsAppearance } = await applyWearChanges(
    executor,
    gameId,
    actorRow,
    resolved.wear,
    now,
    trace,
  );
  return { feedback, affectsAppearance };
}
