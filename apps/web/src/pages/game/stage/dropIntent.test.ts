import { describe, expect, it } from "vitest";
import { innFixtures } from "../../../mock/fixtures/brokenBridgeInn";
import { gameViewFixtures } from "../../../test/gameViews";
import { actionCard, itemCard } from "../deck/card";
import { HAND_ROW_DROP_ID, HAND_ROW_DROP_PREFIX } from "../deck/deck";
import {
  ACTOR_PORTRAIT_DROP_ID,
  actorEquipSlotDropId,
  actorTargetDropId,
  announceDropIntent,
  coverDropIntent,
  type DropFrame,
  dialogueDropIntent,
  dropIntent,
  framesUnder,
  isEquipSlotDrop,
  isGeneralDrop,
  SELF_CARD_DROP_ID,
  STAGE_SURFACE_DROP_ID,
  selfCardUnder,
  wornDropIntent,
} from "./dropIntent";

const wearableItem = innFixtures.active.viewer.items.find(
  (item) => item.wearableSlot !== undefined,
);
const plainItem = gameViewFixtures.active.viewer.items.find(
  (item) => item.wearableSlot === undefined,
);
if (wearableItem === undefined || plainItem === undefined) {
  throw new Error("fixture 里缺一件能穿的和一件不能穿的道具");
}
/** 两张牌：一件能穿、一件不能穿。 */
const wearable = itemCard(wearableItem);
const plain = itemCard(plainItem);

/** 一张落在哪儿都不算拾取的牌：它只测落点，不管意图。 */
const pickup = actionCard(
  {
    kind: "pickup",
    name: "拾取",
    summary: "拾起舞台道具",
    sources: [{ kind: "innate" }],
    maxTargets: 1,
  },
  { kind: "innate" },
);
/** 宣告牌：唯一的落点是画布底面。 */
const announce = actionCard(
  {
    kind: "announce",
    name: "宣告",
    summary: "不指定目标地公开说话",
    sources: [{ kind: "innate" }],
    maxTargets: 1,
  },
  { kind: "innate" },
);
/** 说话牌：唯一的落点是一张在场卡。 */
const say = actionCard(
  {
    kind: "say",
    name: "说话",
    summary: "对目标公开说话",
    sources: [{ kind: "innate" }],
    maxTargets: 1,
  },
  { kind: "innate" },
);
/** 指针底下那张在场卡：`signatureSeq` 是可提交的目标序号。 */
const told = { signatureSeq: 2 };

/** 指针底下的那一件：容器只用于读数，提交只认道具序号。 */
const stageItem = {
  containerKind: "zone" as const,
  containerName: "柜台",
  itemSeq: 5,
  itemName: "短刀",
};

/** 一顶「没被门禁挡住」的默认；只测「这一下落在哪儿」时用它。 */
const open = {
  blocked: false,
  overStageItem: null,
  overDialogue: null,
  overEquipSlot: null,
  planBlocked: false,
  announceBlocked: false,
  emanateBlocked: false,
  dialogueBlocked: false,
};

describe("dropIntent", () => {
  it("拖到自己身上：能穿就是穿上", () => {
    // 画布上自己那张卡与角色详情里的立绘是同一个意思。
    expect(dropIntent({ overId: SELF_CARD_DROP_ID, card: wearable, ...open })).toBe("equip");
    expect(dropIntent({ overId: ACTOR_PORTRAIT_DROP_ID, card: wearable, ...open })).toBe("equip");
  });

  it("不能穿的东西落到身上，和落到空白处一样：作废", () => {
    expect(dropIntent({ overId: SELF_CARD_DROP_ID, card: plain, ...open })).toBe("discard");
  });

  it("拖进匹配的装备槽：穿上；拖进别的槽：作废", () => {
    const slot = wearableItem.wearableSlot?.key;
    if (slot === undefined) {
      throw new Error("能穿的那件没有槽位");
    }
    expect(
      dropIntent({
        overId: actorEquipSlotDropId(slot),
        card: wearable,
        ...open,
        overEquipSlot: slot,
      }),
    ).toBe("equip");
    expect(
      dropIntent({
        overId: actorEquipSlotDropId("other-slot"),
        card: wearable,
        ...open,
        overEquipSlot: "other-slot",
      }),
    ).toBe("discard");
    expect(
      dropIntent({
        overId: actorEquipSlotDropId(slot),
        card: plain,
        ...open,
        overEquipSlot: slot,
      }),
    ).toBe("discard");
  });

  it("门禁挡住时装备槽同样作废", () => {
    const slot = wearableItem.wearableSlot?.key;
    if (slot === undefined) {
      throw new Error("能穿的那件没有槽位");
    }
    expect(
      dropIntent({
        overId: actorEquipSlotDropId(slot),
        card: wearable,
        ...open,
        overEquipSlot: slot,
        blocked: true,
      }),
    ).toBe("discard");
  });

  it("装备槽是普通落点，但不是手牌行", () => {
    const id = actorEquipSlotDropId("armor");
    expect(isEquipSlotDrop(id)).toBe(true);
    expect(isGeneralDrop(id)).toBe(true);
  });

  it("门禁挡住时不给假入口：照样作废", () => {
    // 不是自己的回合 / 正在提交 / 内容没声明换装，都由调用方算进 blocked。
    expect(dropIntent({ overId: SELF_CARD_DROP_ID, card: wearable, ...open, blocked: true })).toBe(
      "discard",
    );
  });

  it("拖进画布但没落到卡上：放弃，不当成重排", () => {
    expect(dropIntent({ overId: STAGE_SURFACE_DROP_ID, card: wearable, ...open })).toBe("discard");
    // 松在没有任何落点的地方同理。
    expect(dropIntent({ overId: null, card: wearable, ...open })).toBe("discard");
  });

  it("落在手牌行的落点上：交给重排那套", () => {
    expect(dropIntent({ overId: "hand-row", card: wearable, ...open })).toBe("hand");
    expect(dropIntent({ overId: "hand-row-2", card: plain, ...open })).toBe("hand");
  });

  it("拾取牌落到容器里的那一件上：写一条计划", () => {
    expect(
      dropIntent({
        overId: "stage-item:zone:counter:5",
        card: pickup,
        ...open,
        overStageItem: stageItem,
      }),
    ).toBe("plan-pickup");
  });

  it("非对话动作位已被占用时，拾取落不下来", () => {
    expect(
      dropIntent({
        overId: "stage-item:zone:counter:5",
        card: pickup,
        ...open,
        overStageItem: stageItem,
        planBlocked: true,
      }),
    ).toBe("discard");
  });

  it("宣告牌落到画布上：放下那一句", () => {
    expect(dropIntent({ overId: STAGE_SURFACE_DROP_ID, card: announce, ...open })).toBe(
      "plan-announce",
    );
  });

  it("宣告牌落不到别处：抽屉、行键、立绘都不算放下", () => {
    for (const overId of [
      "stage-item:zone:counter:5",
      SELF_CARD_DROP_ID,
      ACTOR_PORTRAIT_DROP_ID,
      null,
    ]) {
      expect(dropIntent({ overId, card: announce, ...open })).toBe("discard");
    }
  });

  it("在手牌行里排得动：哪一张都一样，动作牌只排第一行由 `pinned` 管", () => {
    for (const card of [announce, say, pickup]) {
      expect(dropIntent({ overId: HAND_ROW_DROP_ID, card, ...open })).toBe("hand");
      expect(dropIntent({ overId: `${HAND_ROW_DROP_PREFIX}1`, card, ...open })).toBe("hand");
    }
  });

  it("门禁挡住时放下不作数：画布上也一样", () => {
    expect(
      dropIntent({ overId: STAGE_SURFACE_DROP_ID, card: announce, ...open, announceBlocked: true }),
    ).toBe("discard");
  });

  it("别的牌落到容器道具上不写计划", () => {
    // 道具拖到那一件上不是拾取；它也不该被当成重排（那边不认这个落点）。
    expect(dropIntent({ overId: "stage-item:zone:counter:5", card: plain, ...open })).not.toBe(
      "plan-pickup",
    );
  });
});

describe("dropIntent：对话", () => {
  it("说话牌落到在场卡上：写一条对话", () => {
    expect(
      dropIntent({
        overId: actorTargetDropId("a2"),
        card: say,
        ...open,
        overDialogue: told,
      }),
    ).toBe("plan-dialogue");
  });

  it("落到自己那张卡上不接：目标名单里没有自己，牌回手牌", () => {
    // 自己的卡是换装的落点，不声明对话落点，所以 `overDialogue` 是空的。
    expect(dropIntent({ overId: SELF_CARD_DROP_ID, card: say, ...open })).toBe("discard");
  });

  it("落在画布别处：牌回手牌", () => {
    for (const overId of [STAGE_SURFACE_DROP_ID, ACTOR_PORTRAIT_DROP_ID, null]) {
      expect(dropIntent({ overId, card: say, ...open })).toBe("discard");
    }
  });

  it("门禁挡住时不写：手还是回到手牌", () => {
    expect(
      dropIntent({
        overId: actorTargetDropId("a2"),
        card: say,
        ...open,
        overDialogue: told,
        dialogueBlocked: true,
      }),
    ).toBe("discard");
  });
});

describe("dialogueDropIntent", () => {
  /** 拖的是挂在序号 2 身上的那一份，此刻动得了。 */
  const dragging = { from: 2, blocked: false };

  it("落到别人身上：换目标", () => {
    expect(
      dialogueDropIntent({
        overId: actorTargetDropId("a3"),
        overDialogue: { signatureSeq: 3 },
        ...dragging,
      }),
    ).toBe("retarget");
  });

  it("落回他自己身上：等于没动", () => {
    expect(
      dialogueDropIntent({ overId: actorTargetDropId("a2"), overDialogue: told, ...dragging }),
    ).toBe("cancel");
  });

  it("拖回手牌：撤回", () => {
    expect(dialogueDropIntent({ overId: HAND_ROW_DROP_ID, overDialogue: null, ...dragging })).toBe(
      "withdraw",
    );
    expect(
      dialogueDropIntent({ overId: `${HAND_ROW_DROP_PREFIX}1`, overDialogue: null, ...dragging }),
    ).toBe("withdraw");
  });

  it("落在别处都作废：牌留在原处", () => {
    for (const overId of [null, STAGE_SURFACE_DROP_ID, SELF_CARD_DROP_ID]) {
      expect(dialogueDropIntent({ overId, overDialogue: null, ...dragging })).toBe("cancel");
    }
  });

  it("此刻被挡住：哪儿都不去", () => {
    expect(
      dialogueDropIntent({
        overId: actorTargetDropId("a3"),
        overDialogue: { signatureSeq: 3 },
        from: 2,
        blocked: true,
      }),
    ).toBe("cancel");
  });
});

describe("announceDropIntent", () => {
  /** 桌上那张牌被拖起来：默认此刻动得了。 */
  const droppable = { blocked: false };

  it("拖回手牌：撤回这一句", () => {
    expect(announceDropIntent({ overId: HAND_ROW_DROP_ID, ...droppable })).toBe("withdraw");
    expect(announceDropIntent({ overId: `${HAND_ROW_DROP_PREFIX}2`, ...droppable })).toBe(
      "withdraw",
    );
  });

  it("落在画布上：换个位置", () => {
    expect(announceDropIntent({ overId: STAGE_SURFACE_DROP_ID, ...droppable })).toBe("move");
  });

  it("落在别处都作废：牌留在原处", () => {
    for (const overId of [null, SELF_CARD_DROP_ID, ACTOR_PORTRAIT_DROP_ID, "stage-item:zone:a:5"]) {
      expect(announceDropIntent({ overId, ...droppable })).toBe("cancel");
    }
  });

  it("此刻被挡住：哪儿都不去", () => {
    expect(announceDropIntent({ overId: HAND_ROW_DROP_ID, blocked: true })).toBe("cancel");
    expect(announceDropIntent({ overId: STAGE_SURFACE_DROP_ID, blocked: true })).toBe("cancel");
  });
});

describe("coverDropIntent", () => {
  it("盖牌拖到另一件道具上：改拾那一件", () => {
    expect(coverDropIntent({ overStageItem: stageItem })).toBe("replan");
  });

  it("拖到没有接收点的地方：撤回（那一张本来就在手牌里）", () => {
    expect(coverDropIntent({ overStageItem: null })).toBe("unplan");
  });
});

describe("wornDropIntent", () => {
  it("身上的一件落在手牌行：脱下", () => {
    expect(wornDropIntent({ overId: HAND_ROW_DROP_ID, ...open })).toBe("unequip");
  });

  it("落在别处都作废：画布、立绘、行键都不是「回手牌」", () => {
    for (const overId of [
      null,
      STAGE_SURFACE_DROP_ID,
      SELF_CARD_DROP_ID,
      ACTOR_PORTRAIT_DROP_ID,
      // 行键是「切到哪一行」，与脱下无关：落到它上面不能顺手脱一件。
      `${HAND_ROW_DROP_PREFIX}2`,
    ]) {
      expect(wornDropIntent({ overId, ...open })).toBe("cancel");
    }
  });

  it("门禁挡住时不给假入口：落到手牌行也不脱", () => {
    expect(wornDropIntent({ overId: HAND_ROW_DROP_ID, blocked: true })).toBe("cancel");
  });
});

describe("isGeneralDrop", () => {
  it("在场卡只接对话：拾取、盖牌、身上的一件都不能让它亮", () => {
    expect(isGeneralDrop(actorTargetDropId("a2"))).toBe(false);
  });

  it("画布底面与自己那张卡另有处理，也不在这一档", () => {
    expect(isGeneralDrop(STAGE_SURFACE_DROP_ID)).toBe(false);
    expect(isGeneralDrop(SELF_CARD_DROP_ID)).toBe(false);
  });

  it("容器道具、行键这些照旧能落", () => {
    expect(isGeneralDrop("stage-item:zone:counter:5")).toBe(true);
    expect(isGeneralDrop(HAND_ROW_DROP_ID)).toBe(true);
    expect(isGeneralDrop(`${HAND_ROW_DROP_PREFIX}1`)).toBe(true);
    expect(isGeneralDrop(ACTOR_PORTRAIT_DROP_ID)).toBe(true);
  });
});

describe("framesUnder", () => {
  /** 一张 100×100 的落点。 */
  const frame = (id: string, left: number, top: number): DropFrame => ({
    id,
    rect: { left, top, right: left + 100, bottom: top + 100 },
  });

  it("牌心落在框里就是它；落在框外就不是", () => {
    expect(framesUnder([frame("a", 0, 0)], { x: 50, y: 50 }, 0).map((hit) => hit.id)).toEqual([
      "a",
    ]);
    expect(framesUnder([frame("a", 0, 0)], { x: 150, y: 50 }, 0)).toEqual([]);
  });

  it("放宽这一段：压到边再让一点也算", () => {
    // 牌心在框外 10px：不放宽什么都不算，放宽 24 就算压到了。
    expect(framesUnder([frame("a", 0, 0)], { x: 110, y: 50 }, 0)).toEqual([]);
    expect(framesUnder([frame("a", 0, 0)], { x: 110, y: 50 }, 24).map((hit) => hit.id)).toEqual([
      "a",
    ]);
  });

  it("两个都中：近的那个先", () => {
    const frames = [frame("far", 0, 0), frame("near", 80, 0)];
    expect(framesUnder(frames, { x: 100, y: 50 }, 24).map((hit) => hit.id)).toEqual([
      "near",
      "far",
    ]);
  });
});

describe("selfCardUnder", () => {
  /** 一张量好了的卡：矩形由测试给死，不依赖布局引擎。 */
  function containerOf(rect: Partial<DOMRect>) {
    const node = document.createElement("button");
    node.getBoundingClientRect = () =>
      ({ left: 0, right: 0, top: 0, bottom: 0, ...rect }) as DOMRect;
    return { id: SELF_CARD_DROP_ID, node: { current: node } };
  }

  it("按玩家看见的那块矩形判：指针在里面才算落到卡上", () => {
    const card = containerOf({ left: 988, right: 1132, top: 12, bottom: 218 });

    expect(selfCardUnder([card], { x: 1060, y: 115 })).toBe(card);
    expect(selfCardUnder([card], { x: 900, y: 115 })).toBeNull();
    expect(selfCardUnder([card], { x: 1060, y: 400 })).toBeNull();
    // 指针坐标由 dnd-kit 给；没有指针（键盘拖动）就不算落在卡上。
    expect(selfCardUnder([card], null)).toBeNull();
  });

  it("画布上还有别的落点：只认主角卡那一个", () => {
    const other = containerOf({ left: 0, right: 1400, top: 0, bottom: 900 });
    other.id = "stage-surface";
    const card = containerOf({ left: 988, right: 1132, top: 12, bottom: 218 });

    expect(selfCardUnder([other, card], { x: 1060, y: 115 })).toBe(card);
  });
});
