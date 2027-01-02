import { describe, expect, it } from "vitest";
import { requireActions } from "../../../mock/fixtures/actions";
import { gameViewFixtures } from "../../../test/gameViews";
import {
  actionCardOf,
  actionSourceKey,
  actionSourceLabel,
  actionSourcesLabel,
  actionSourceWithCapLabel,
  cardLabel,
  cardsOf,
  itemCard,
  statusEffectCard,
  wearableSlotOf,
} from "./card";

const items = gameViewFixtures.active.viewer.items;
const plain = items.find((item) => item.wearableSlot === undefined);
const wearable = items.find((item) => item.wearableSlot !== undefined);
const worn = items.find((item) => item.wornSlot !== undefined);
if (plain === undefined || wearable === undefined || worn === undefined) {
  throw new Error("fixture 里缺一件能穿的、一件不能穿的、一件穿着中的道具");
}

describe("cardsOf", () => {
  it("只有未穿着的道具：穿着中的那件由角色详情摆，不在这里占位置", () => {
    const ids = cardsOf(items).items.map((card) => card.id);
    expect(ids).not.toContain(worn.name);
    expect(ids).toHaveLength(items.filter((item) => item.wornSlot === undefined).length);
  });

  it("id 就是道具名：行里存的就是它", () => {
    expect(itemCard(plain).id).toBe(plain.name);
  });

  it("按 id 索引：行里的 id 取回的是同一张牌", () => {
    const cards = cardsOf(items);
    for (const card of cards.items) {
      expect(cards.byId.get(card.id)).toBe(card);
    }
  });
});

describe("cardLabel", () => {
  it("类别 + 名字：卡面上那两行，也是无障碍名字", () => {
    expect(cardLabel(itemCard(plain))).toBe(`${plain.kindLabel} ${plain.name}`);
  });
});

describe("wearableSlotOf", () => {
  it("能穿给槽，不能穿给 undefined，没有这张牌也是 undefined", () => {
    expect(wearableSlotOf(itemCard(wearable))).toBe(wearable.wearableSlot);
    expect(wearableSlotOf(itemCard(plain))).toBeUndefined();
    expect(wearableSlotOf(null)).toBeUndefined();
    expect(wearableSlotOf(undefined)).toBeUndefined();
  });
});

describe("动作牌", () => {
  // 炉厅那一份最全：固有、武器借出的挥击、拾取都在。
  const actions = requireActions("dark-fantasy:broken-bridge-inn", "active");

  it("除了四个已有别的表达的动作，其余都做成牌", () => {
    const ids = cardsOf([], actions).actions.map((card) => card.id);
    // 移动是拖角色卡、空过是圆键、穿脱是拖手牌：这四个不占一个牌位。
    for (const kind of ["move", "wait", "equip", "unequip"]) {
      expect(ids.some((id) => id.startsWith(`action:${kind}:`))).toBe(false);
    }
    expect(ids).toContain("action:say:innate");
    expect(ids).toContain("action:pickup:innate");
    expect(ids).toHaveLength(actions.length - 4);
  });

  it("动作不进整理，顺序照清单来", () => {
    const cards = cardsOf(items, actions);
    expect(cards.items.every((card) => !card.id.startsWith("action:"))).toBe(true);
    expect(cards.actions.map((card) => card.action.kind)).toEqual([
      "say",
      "whisper",
      "announce",
      "strike",
      "brawl",
      "pickup",
    ]);
    for (const card of [...cards.items, ...cards.actions]) {
      expect(cards.byId.get(card.id)).toBeDefined();
    }
  });

  it("动作穿不上：落到身上一律作废", () => {
    const say = cardsOf([], actions).byId.get("action:say:innate");
    if (say === undefined) {
      throw new Error("清单里没有 say");
    }
    expect(wearableSlotOf(say)).toBeUndefined();
  });

  it("卡面读短名与来源，说明留给详情", () => {
    const say = cardsOf([], actions).byId.get("action:say:innate");
    if (say === undefined) {
      throw new Error("清单里没有 say");
    }
    expect(cardLabel(say)).toBe("动作 说话 · 固有");
  });

  it("同一动作的每个来源各占一张牌，牌 id 带来源", () => {
    const strike = actions.find((action) => action.kind === "strike");
    if (strike === undefined) {
      throw new Error("fixture 里没有挥击");
    }
    const dual = {
      ...strike,
      sources: [
        {
          kind: "slot" as const,
          slot: "weapon" as const,
          slotLabel: "武器",
          itemSeq: 5,
          item: "短刀",
          maxTargets: 1,
        },
        {
          kind: "slot" as const,
          slot: "accessory" as const,
          slotLabel: "饰品",
          itemSeq: 6,
          item: "骨戒",
          maxTargets: 3,
        },
      ],
      maxTargets: 3,
    };
    const cards = cardsOf([], [dual]).actions;
    expect(cards.map((card) => card.id)).toEqual([
      "action:strike:slot:weapon:5",
      "action:strike:slot:accessory:6",
    ]);
    expect(cards.map((card) => actionSourceKey(card.source))).toEqual([
      "slot:weapon:5",
      "slot:accessory:6",
    ]);
    expect(cards.map((card) => cardLabel(card))).toEqual([
      "动作 挥击 · 武器 · 短刀",
      "动作 挥击 · 饰品 · 骨戒（一次最多 3 个）",
    ]);
    expect(actionCardOf([dual], "strike", "slot:accessory:6")?.source).toEqual(dual.sources[1]);
    expect(actionCardOf([dual], "strike", "slot:weapon:9")).toBeNull();
    // 单一来源仍然只有一张牌。
    expect(cardsOf([], [strike]).actions).toHaveLength(1);
  });

  it("卡面与详情读同一句来源", () => {
    const strike = actions.find((action) => action.kind === "strike");
    if (strike === undefined) {
      throw new Error("fixture 里没有挥击");
    }
    const source = strike.sources[0];
    if (source === undefined) {
      throw new Error("fixture 里缺少挥击来源");
    }
    expect(actionSourceLabel(source)).toBe("武器 · 短刀");
    expect(actionSourceLabel({ kind: "innate" })).toBe("固有");
    expect(actionSourceLabel({ kind: "held", itemSeq: 2, item: "旧骨哨", maxTargets: 1 })).toBe(
      "随身 · 旧骨哨",
    );
    expect(
      actionSourcesLabel([
        {
          kind: "slot",
          slot: "weapon",
          slotLabel: "武器",
          itemSeq: 5,
          item: "短刀",
          maxTargets: 1,
        },
        {
          kind: "slot",
          slot: "accessory",
          slotLabel: "饰品",
          itemSeq: 6,
          item: "骨戒",
          maxTargets: 3,
        },
      ]),
    ).toBe("武器 · 短刀、饰品 · 骨戒");
    expect(
      actionSourceWithCapLabel({
        kind: "slot",
        slot: "accessory",
        slotLabel: "饰品",
        itemSeq: 6,
        item: "骨戒",
        maxTargets: 3,
      }),
    ).toBe("饰品 · 骨戒（一次最多 3 个）");
  });
});

describe("状态效果牌", () => {
  const statusEffect = {
    key: "chalk-dust",
    name: "石灰粉",
    content: "袖口一抖就落下一层白灰。",
    duration: 2,
    appearance: "围裙上落了一层白灰。",
    mode: "static" as const,
    participatesInAppearance: true,
    stats: [{ label: "敏捷", value: -1 }],
    turnReads: [],
  };

  it("按 key 进牌库，id 带前缀，和动作牌一样钉在第一行", () => {
    const cards = cardsOf([], [], [statusEffect]);
    expect(cards.statusEffects.map((card) => card.id)).toEqual(["status-effect:chalk-dust"]);
    expect(cards.byId.get("status-effect:chalk-dust")).toBe(cards.statusEffects[0]);
    expect(cards.pinned).toEqual(["status-effect:chalk-dust"]);
    expect(cards.all.map((card) => card.id)).toEqual(["status-effect:chalk-dust"]);
  });

  it("卡面读类别与名字，穿不上", () => {
    const card = statusEffectCard(statusEffect);
    expect(cardLabel(card)).toBe("状态效果 石灰粉");
    expect(wearableSlotOf(card)).toBeUndefined();
  });
});
