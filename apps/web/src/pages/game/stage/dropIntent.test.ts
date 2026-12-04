import { describe, expect, it } from "vitest";
import { innFixtures } from "../../../mock/fixtures/brokenBridgeInn";
import { crowGraveFixtures } from "../../../mock/fixtures/game";
import {
  ACTOR_PORTRAIT_DROP_ID,
  dropIntent,
  SELF_CARD_DROP_ID,
  STAGE_SURFACE_DROP_ID,
  selfCardUnder,
} from "./dropIntent";

const wearable = innFixtures.active.viewer.items.find((item) => item.wearableSlot !== undefined);
// 那间屋子里全是能穿的；消耗品 / 贵重品 / 材料在另一份 fixture 里。
const plain = crowGraveFixtures.active.viewer.items.find((item) => item.wearableSlot === undefined);

/** 一顶「没被门禁挡住」的默认；只测「这一下落在哪儿」时用它。 */
const open = { blocked: false };

describe("dropIntent", () => {
  it("拖到自己身上：能穿就是穿上", () => {
    // 画布上的主角卡与角色详情里的立绘是同一个意思。
    expect(dropIntent({ overId: SELF_CARD_DROP_ID, item: wearable, ...open })).toBe("equip");
    expect(dropIntent({ overId: ACTOR_PORTRAIT_DROP_ID, item: wearable, ...open })).toBe("equip");
  });

  it("不能穿的东西落到身上，和落到空白处一样：作废", () => {
    expect(plain).toBeDefined();
    expect(dropIntent({ overId: SELF_CARD_DROP_ID, item: plain, ...open })).toBe("discard");
  });

  it("门禁挡住时不给假入口：照样作废", () => {
    // 不是自己的回合 / 正在提交 / 内容没声明换装，都由调用方算进 blocked。
    expect(dropIntent({ overId: SELF_CARD_DROP_ID, item: wearable, blocked: true })).toBe(
      "discard",
    );
  });

  it("拖进画布但没落到卡上：放弃，不当成重排", () => {
    expect(dropIntent({ overId: STAGE_SURFACE_DROP_ID, item: wearable, ...open })).toBe("discard");
    // 松在没有任何落点的地方同理。
    expect(dropIntent({ overId: null, item: wearable, ...open })).toBe("discard");
  });

  it("落在手牌行的落点上：交给重排那套", () => {
    expect(dropIntent({ overId: "hand-row", item: wearable, ...open })).toBe("hand");
    expect(dropIntent({ overId: "hand-row-2", item: plain, ...open })).toBe("hand");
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
