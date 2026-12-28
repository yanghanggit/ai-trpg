/** 换装草稿命令共用的参数形状与校验。 */

import { z } from "zod";
import { EQUIPMENT_SLOTS, type EquipmentSlot } from "../game/kernel/item-kinds";
import type { PlayerWearActionRequest } from "../game/player/request";
import { actorRef, gameRef, itemSeqArg, optionalOption, requiredOption } from "./args";
import { UsageError } from "./errors";

const base = { game: gameRef, actor: actorRef };
const draftRef = z.string().trim().min(1, "需要 --draft <draftId>");

const actionFields = {
  equip: z.array(itemSeqArg).min(1).optional(),
  unequip: z.array(itemSeqArg).min(1).optional(),
  slot: z.array(z.enum(EQUIPMENT_SLOTS)).min(1).optional(),
};

const exclusive = (input: { equip?: unknown; unequip?: unknown; slot?: unknown }): boolean =>
  input.equip === undefined || (input.unequip === undefined && input.slot === undefined);

const hasAction = (input: { equip?: unknown; unequip?: unknown; slot?: unknown }): boolean =>
  input.equip !== undefined || input.unequip !== undefined || input.slot !== undefined;

export const wearDraftCreateSchema = z
  .object({ ...base, ...actionFields })
  .refine(exclusive, { message: "换装草稿的 --equip 不能与 --unequip / --slot 同时给" });

export const wearDraftEditSchema = z
  .object({ ...base, draft: draftRef, ...actionFields })
  .refine(exclusive, { message: "换装草稿的 --equip 不能与 --unequip / --slot 同时给" })
  .refine(hasAction, { message: "wear-draft-edit 需要 --equip、--unequip 或 --slot 之一" });

export const wearDraftDraftSchema = z.object({ ...base, draft: draftRef });

export const wearDraftConfirmSchema = z.object({
  ...base,
  draft: draftRef,
  actions: z.string().optional(),
});

export const wearDraftDraftOption = () => requiredOption("--draft <id>", "换装草稿 id");

export const wearDraftActionOptions = () => [
  optionalOption("--equip <seqs...>", "要穿上的道具序号；可重复用或一次给多个"),
  optionalOption("--unequip <seqs...>", "要脱下的道具序号；可重复用或一次给多个"),
  optionalOption("--slot <slots...>", "要脱下的槽位（weapon / armor / accessory），可重复"),
];

type WearDraftActionInput = {
  equip?: number[];
  unequip?: number[];
  slot?: EquipmentSlot[];
};

export function wearDraftAction(input: WearDraftActionInput): PlayerWearActionRequest | undefined {
  if (input.equip !== undefined) {
    return { kind: "equip", item: input.equip };
  }
  if (input.unequip !== undefined || input.slot !== undefined) {
    return {
      kind: "unequip",
      ...(input.unequip === undefined ? {} : { item: input.unequip }),
      ...(input.slot === undefined ? {} : { slot: input.slot }),
    };
  }
  return undefined;
}

export function wearDraftEditAction(input: WearDraftActionInput): PlayerWearActionRequest {
  const action = wearDraftAction(input);
  if (action === undefined) {
    throw new UsageError("wear-draft-edit 需要 --equip、--unequip 或 --slot 之一");
  }
  return action;
}

export function parseWearDraftActions(raw: string | undefined): unknown[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UsageError("--actions 不是合法 JSON");
  }
  if (!Array.isArray(parsed)) {
    throw new UsageError("--actions 需要 JSON 数组");
  }
  return parsed.length === 0 ? undefined : parsed;
}
