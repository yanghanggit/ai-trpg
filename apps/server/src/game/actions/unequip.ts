import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { UnequipAction } from "../kernel/types";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedUnequip } from "../settle-plan/types";
import { parseSlot } from "./equip";
import type { ActionResult } from "./registry";
import { applyWearChange, resolveUnequipChange } from "./wear";

/**
 * 脱下：模型只按道具名寻址。
 *
 * 槽位那一形留给 HTTP / CLI（它们可能只知道槽），不进工具表——多一个能填错的字段，
 * 只会多一条「名字与槽对不上」的拒绝。
 */
export function buildUnequipTool(wornItemNames: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: "unequip",
      description: "脱下身上穿着的一件道具。脱下的道具仍留在背包里。这算一个行动。",
      parameters: {
        type: "object",
        properties: {
          itemName: {
            type: "string",
            ...(wornItemNames.length > 0 ? { enum: [...wornItemNames] } : {}),
            description: "要脱下的道具名（穿着中的那件）",
          },
        },
        required: ["itemName"],
      },
    },
  };
}

/** 道具名与槽位至少给一个；两个都给时由解析期校验一致。 */
export function parseUnequip(args: Record<string, unknown>): UnequipAction {
  const itemName = typeof args.itemName === "string" ? args.itemName.trim() : "";
  if (itemName.length === 0 && args.slot === undefined) {
    throw new GameError("invalid_action", "unequip 需要道具名或槽位");
  }
  return {
    kind: "unequip",
    ...(itemName.length === 0 ? {} : { itemName }),
    ...(args.slot === undefined ? {} : { slot: parseSlot(args.slot) }),
  };
}

export async function resolveUnequip(
  executor: Executor,
  actorRow: ActorWithStageRow,
  action: UnequipAction,
): Promise<ResolvedUnequip> {
  const wear = await resolveUnequipChange(executor, actorRow, {
    ...(action.slot === undefined ? {} : { slot: action.slot }),
    ...(action.itemName === undefined ? {} : { itemName: action.itemName }),
  });
  const change = wear.change;
  if (change.kind !== "unequip") {
    throw new GameError("invalid_state", `unequip 解析结果不成立: ${action.itemName ?? ""}`);
  }
  return { kind: "unequip", action, stage: actorRow.stage, itemName: change.itemName, wear };
}

export async function applyUnequip(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedUnequip,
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
