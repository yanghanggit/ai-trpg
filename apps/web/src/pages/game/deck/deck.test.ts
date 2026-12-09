import { describe, expect, it } from "vitest";
import { defaultRows, insertionIndex, moveCard, pinFirstRow, reconcile, resolveDrop } from "./deck";

const cards = [{ id: "拾骨钩" }, { id: "旧斗篷" }, { id: "半截蜡烛" }, { id: "塔门钥匙" }];

describe("defaultRows", () => {
  it("不分类：全部放进第一行", () => {
    expect(defaultRows(cards)).toEqual([["拾骨钩", "旧斗篷", "半截蜡烛", "塔门钥匙"], [], []]);
  });

  it("空牌库也有三行", () => {
    expect(defaultRows([])).toEqual([[], [], []]);
  });
});

describe("reconcile", () => {
  it("保留玩家的行与顺序，移除消失的，新卡追加到第一行", () => {
    const rows = [["拾骨钩", "旧斗篷"], ["半截蜡烛"], ["塔门钥匙"]];
    expect(
      reconcile(rows, [{ id: "拾骨钩" }, { id: "旧斗篷" }, { id: "新的护甲" }, { id: "塔门钥匙" }]),
    ).toEqual([["拾骨钩", "旧斗篷", "新的护甲"], [], ["塔门钥匙"]]);
  });

  it("同一张卡只留第一次出现的位置", () => {
    expect(reconcile([["拾骨钩"], ["拾骨钩"], []], [{ id: "拾骨钩" }])).toEqual([
      ["拾骨钩"],
      [],
      [],
    ]);
  });

  it("行数不足时补到三行", () => {
    expect(reconcile([["拾骨钩"]], [{ id: "拾骨钩" }])).toEqual([["拾骨钩"], [], []]);
  });
});

describe("pinFirstRow", () => {
  it("动作牌被拖到别的行：收回来接在第一行末尾", () => {
    expect(pinFirstRow([["刀"], ["action:say"], []], new Set(["action:say"]))).toEqual([
      ["刀", "action:say"],
      [],
      [],
    ]);
  });

  it("本来就在第一行：原地不动，顺序照玩家排的", () => {
    const rows = [["action:say", "刀"], [], []];
    expect(pinFirstRow(rows, new Set(["action:say"]))).toBe(rows);
  });

  it("没有钉住的牌：原样返回", () => {
    const rows = [["刀"], [], []];
    expect(pinFirstRow(rows, new Set())).toBe(rows);
  });
});

describe("moveCard", () => {
  const rows = [["a", "b", "c"], ["d", "e"], []];

  it("跨行移动：从原行移除，插到目标位置", () => {
    expect(moveCard(rows, "b", 1, 1)).toEqual([["a", "c"], ["d", "b", "e"], []]);
  });

  it("同一行往后挪：下标按移除后的行算", () => {
    expect(moveCard(rows, "a", 0, 2)).toEqual([["b", "a", "c"], ["d", "e"], []]);
  });

  it("同一行往前挪", () => {
    expect(moveCard(rows, "c", 0, 0)).toEqual([["c", "a", "b"], ["d", "e"], []]);
  });

  it("落到行末与夹取越界位置", () => {
    expect(moveCard(rows, "a", 1, 99)).toEqual([["b", "c"], ["d", "e", "a"], []]);
  });

  it("找不到这张卡时原样返回", () => {
    expect(moveCard(rows, "不存在", 0, 0)).toBe(rows);
  });
});

describe("insertionIndex", () => {
  const centers = [100, 300];

  it("按卡片中心分三段：B 前、B/C 之间、C 后", () => {
    expect(insertionIndex(centers, 50)).toBe(0);
    expect(insertionIndex(centers, 150)).toBe(1);
    expect(insertionIndex(centers, 350)).toBe(2);
  });

  it("中心压线时留 6px 回滞，不让占位来回跳", () => {
    expect(insertionIndex(centers, 103, 0)).toBe(0);
    expect(insertionIndex(centers, 107, 0)).toBe(1);
    expect(insertionIndex(centers, 298, 2)).toBe(2);
    expect(insertionIndex(centers, 294, 2)).toBe(1);
  });
});

describe("resolveDrop", () => {
  const rows = [["a", "b"], ["c"], []];

  it("落在行容器：追加到行末", () => {
    expect(resolveDrop(rows, "row-1")).toEqual({ row: 1, index: 1 });
    expect(resolveDrop(rows, "row-2")).toEqual({ row: 2, index: 0 });
  });

  it("落在卡片：插到它前面", () => {
    expect(resolveDrop(rows, "b")).toEqual({ row: 0, index: 1 });
  });

  it("越界或找不到：null", () => {
    expect(resolveDrop(rows, "row-9")).toBeNull();
    expect(resolveDrop(rows, "不存在")).toBeNull();
  });
});
