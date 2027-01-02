import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import type { UnequipAction } from "../../kernel/actor-action";
import type { ItemChoice } from "../../kernel/item-state";
import type { ActorWithStageRow, Executor } from "../../persistence/rows";
import { ACTION_TOOL_NAMES } from "../tool-names";
import { parseSlot } from "./equip";
import { parseItemSeqList } from "./item-seqs";
import { itemSeqListSchema } from "./item-targets";
import type { ActionResult } from "./registry";
import type { ResolvedUnequip } from "./types";
import { applyWearChanges, resolveUnequipChanges } from "./wear";

/**
 * 脱下：模型只按道具序号寻址，一次可以给多件。
 *
 * 槽位那一形留给 HTTP / CLI（它们可能只知道槽），不进工具表：模型手上就有穿着中的
 * 那几件序号，再给一个「用槽说」的第二形只会让它多一种能填错的方式。
 */
export function buildUnequipTool(wornItems: readonly ItemChoice[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.unequip,
      description: "脱下身上穿着的道具：一次可以给多件。脱下的道具仍留在随身道具里。",
      parameters: {
        type: "object",
        properties: {
          itemSeqs: itemSeqListSchema(wornItems, "要脱下的道具序号（穿着中的那些）", {
            minItems: 1,
          }),
        },
        required: ["itemSeqs"],
      },
    },
  };
}

/** 一组槽位；重复给的槽只是同一件事，去掉重复，顺序仍按槽位表。 */
function parseSlots(raw: unknown): UnequipAction["slots"] {
  if (!Array.isArray(raw)) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.unequip} 的 slots 必须是槽位数组`);
  }
  return [...new Set(raw.map((value) => parseSlot(value)))];
}

/** 道具序号与槽位至少给一个，可以混着给；两种写法都翻成槽，冲突不存在。 */
export function parseUnequip(args: Record<string, unknown>): UnequipAction {
  const itemSeqs =
    args.itemSeqs === undefined ? undefined : parseItemSeqList(args.itemSeqs, "unequip");
  const slots = args.slots === undefined ? undefined : parseSlots(args.slots);
  if ((itemSeqs?.length ?? 0) === 0 && (slots?.length ?? 0) === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.unequip} 需要道具序号或槽位`);
  }
  return {
    kind: "unequip",
    ...(itemSeqs === undefined || itemSeqs.length === 0 ? {} : { itemSeqs }),
    ...(slots === undefined || slots.length === 0 ? {} : { slots }),
  };
}

export async function resolveUnequip(
  executor: Executor,
  actorRow: ActorWithStageRow,
  action: UnequipAction,
): Promise<ResolvedUnequip> {
  const wear = await resolveUnequipChanges(executor, actorRow, {
    ...(action.slots === undefined ? {} : { slots: action.slots }),
    ...(action.itemSeqs === undefined ? {} : { itemSeqs: action.itemSeqs }),
  });
  return { kind: "unequip", action, stage: actorRow.stage, wear };
}

export async function applyUnequip(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedUnequip,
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
