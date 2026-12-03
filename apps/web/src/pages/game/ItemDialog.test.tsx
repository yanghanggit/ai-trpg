import { cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GameView } from "../../features/games/useGameView";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { crowGraveFixtures } from "../../mock/fixtures/game";
import ItemDialog from "./ItemDialog";

type Item = GameView["viewer"]["items"][number];

/** 按名字取 fixture 里的一件：穿着的、没穿的、穿不上的各一件。 */
function itemOf(name: string): Item {
  const item = innFixtures.active.viewer.items.find((entry) => entry.name === name);
  if (item === undefined) {
    throw new Error(`fixture 里没有 ${name}`);
  }
  return item;
}

function renderDialog(item: Item, overrides: Partial<Parameters<typeof ItemDialog>[0]> = {}) {
  render(<ItemDialog item={item} onClose={() => undefined} {...overrides} />);
}

describe("道具详情", () => {
  it("穿着的那件：状态说穿在哪；详情不摆操作按钮", () => {
    renderDialog(itemOf("湿透的旧斗篷"));

    expect(screen.getByRole("dialog", { name: "湿透的旧斗篷" })).toBeInTheDocument();
    expect(screen.getByText("装备")).toBeInTheDocument(); // 大类
    // 穿在哪跟在名字后面当标记，不再占一行。
    expect(screen.getByRole("dialog", { name: "湿透的旧斗篷" })).toHaveTextContent("护甲 · 穿着");
    // 穿脱只有手牌拖拽与角色详情槽位两条路；详情只读。
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("没穿的那件：状态说能穿到哪；详情不摆操作按钮", () => {
    renderDialog(itemOf("干羊毛斗篷"));

    expect(screen.getByRole("dialog", { name: "干羊毛斗篷" })).toHaveTextContent("护甲");
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("穿不上的东西：直说穿不上，也没有槽位标记", () => {
    renderDialog({ ...itemOf("干羊毛斗篷"), wearableSlot: undefined, wornSlot: undefined });

    // 不可穿戴已经写在「大类」里了。
    expect(screen.queryByText("穿戴")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("同层详情给立绘留位置：和角色详情同一套框", () => {
    renderDialog(itemOf("干羊毛斗篷"), { layer: true });

    const art = screen.getByRole("img", { name: "立绘预留" });
    expect(art).toBeInTheDocument();
    expect(art).toHaveTextContent("干羊毛斗篷");
    expect(art).toHaveTextContent("装备");
    expect(screen.getByRole("dialog", { name: "干羊毛斗篷" })).toContainElement(art);
  });

  it("护甲读出来的是格挡", () => {
    renderDialog(itemOf("干羊毛斗篷"));

    expect(screen.getByText("读数")).toBeInTheDocument();
    expect(screen.getByText("格挡 2")).toBeInTheDocument();
  });

  it("饰品没有数值：那行整个不出现，不留一条空的", () => {
    renderDialog(itemOf("贴身的骨符"));
    expect(screen.queryByText("读数")).not.toBeInTheDocument();
  });

  it("武器读出来的是伤害；长柄的还多一条「最多目标」", () => {
    const hook = crowGraveFixtures.active.viewer.items.find((entry) => entry.name === "拾骨钩");
    if (hook === undefined) {
      throw new Error("fixture 里没有拾骨钩");
    }

    renderDialog(hook);
    expect(screen.getByText("伤害 5")).toBeInTheDocument();

    // 多条读数排在同一行，顺序就是服务端给的顺序。
    cleanup();
    renderDialog({
      ...hook,
      name: "封尸锤",
      reads: [
        { label: "伤害", value: 10 },
        { label: "最多目标", value: 2 },
      ],
    });
    expect(screen.getByText("伤害 10 · 最多目标 2")).toBeInTheDocument();
  });
});
