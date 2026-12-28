import { MEMORY_KINDS } from "../../memory/kinds";
import { type AddressLookup, mentionOf } from "../addressing/projection";
import type { EquipmentSlot } from "../item-kinds";
import { withAppearances } from "./text";
import type { ObservationView, StageRef, WearObservation } from "./types";

/** 槽位动词表：观察不暴露道具名。 */
const WEAR_PHRASES: Record<EquipmentSlot, { equip: string; unequip: string }> = {
  weapon: { equip: "拿起了武器", unequip: "收起了武器" },
  armor: { equip: "穿上了护甲", unequip: "脱下了护甲" },
  accessory: { equip: "佩戴了饰品", unequip: "摘下了饰品" },
};

export function wearPhrase(slot: EquipmentSlot, action: "equip" | "unequip"): string {
  return WEAR_PHRASES[slot][action];
}

/** 换装观察：只写槽位大类与对应动词，不写道具名。 */
export function renderWear(
  stage: StageRef,
  observation: WearObservation,
  address: AddressLookup,
): ObservationView {
  const actorAddress = address(observation.actor.id);
  const clauses = observation.changes.map(({ slot, action }) => wearPhrase(slot, action));
  return {
    content: withAppearances(`# 舞台动态\n${mentionOf(actorAddress)}${clauses.join("，")}。`, [
      actorAddress,
    ]),
    metadata: {
      kind: MEMORY_KINDS.actionObservation,
      stageId: stage.id,
      equipmentSlots: observation.changes.map(({ slot }) => slot),
    },
  };
}
