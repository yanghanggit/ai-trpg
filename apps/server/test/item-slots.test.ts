import { describe, expect, it } from "vitest";
import { equippedSlotOf, equipSlot, slotForItemKind } from "../src/game/item-state/slots";
import type { EquipmentSlots } from "../src/game/kernel/item-kinds";

const blade = { seq: 1, name: "裂齿短刃", look: "崩了口的短刃。", kind: "weapon" as const };

describe("item-state：穿戴索引", () => {
  it("槽由大类推出：三个可穿戴大类各自对应同名的槽，其余没有槽", () => {
    expect(slotForItemKind("weapon")).toBe("weapon");
    expect(slotForItemKind("armor")).toBe("armor");
    expect(slotForItemKind("accessory")).toBe("accessory");
    expect(slotForItemKind("material")).toBeUndefined();
    expect(slotForItemKind("currency")).toBeUndefined();
  });

  it("放进槽：同槽那件被顶下来，索引只剩新的一件", () => {
    const equipment: EquipmentSlots = { weapon: 1 };
    expect(equipSlot(equipment, "weapon", { ...blade, seq: 2, name: "新刀" })).toEqual({
      weapon: 2,
    });
    // 不改入参：索引是值，不是可变对象。
    expect(equipment).toEqual({ weapon: 1 });
  });

  it("槽与大类对不上时拒绝：这是「一个槽放什么」的唯一一行规则", () => {
    expect(() => equipSlot({}, "armor", blade)).toThrow("不能放进护甲槽");
  });

  it("按序号反查槽：没穿着就是 undefined", () => {
    expect(equippedSlotOf({ weapon: 1 }, 1)).toBe("weapon");
    expect(equippedSlotOf({ weapon: 1 }, 2)).toBeUndefined();
  });
});
