import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GameView } from "../../../features/games/useGameView";
import { innFixtures } from "../../../mock/fixtures/brokenBridgeInn";
import { gameViewFixtures } from "../../../test/gameViews";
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
  it("穿着的那件：状态说穿在哪；不给卸下就不摆", () => {
    renderDialog(itemOf("旧斗篷"));

    expect(screen.getByRole("dialog", { name: "旧斗篷" })).toHaveTextContent("护甲 · 穿着");
    // 摆不摆由调用方决定：没有那两条（理由 + 动作）就只是一份只读详情。
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("详情同时展示外观与可选的描述", () => {
    renderDialog(itemOf("旧斗篷"));
    const dialog = screen.getByRole("dialog", { name: "旧斗篷" });
    expect(dialog).toHaveTextContent("外观");
    expect(dialog).toHaveTextContent("粗呢斗篷");
    expect(dialog).not.toHaveTextContent("描述");
    cleanup();

    renderDialog({ ...itemOf("旧斗篷"), description: "兜帽里缝着一道暗线。" });
    const withDescription = screen.getByRole("dialog", { name: "旧斗篷" });
    expect(withDescription).toHaveTextContent("描述");
    expect(withDescription).toHaveTextContent("兜帽里缝着一道暗线。");
  });

  it("身上那件的「卸下」：一次点击交出去，挡住时灰着并说同一句理由", () => {
    const onPick = vi.fn();
    renderDialog(itemOf("旧斗篷"), { unequip: { blockedReason: null, onPick } });

    fireEvent.click(screen.getByRole("button", { name: "卸下" }));
    expect(onPick).toHaveBeenCalledTimes(1);

    cleanup();
    renderDialog(itemOf("旧斗篷"), {
      unequip: { blockedReason: "还没轮到你：这一屏此刻只读", onPick },
    });

    // 拖动是主路，这一颗是键盘那条：两处读同一句理由。
    const blocked = screen.getByRole("button", { name: "卸下" });
    expect(blocked).toBeDisabled();
    expect(blocked).toHaveAttribute("title", "还没轮到你：这一屏此刻只读");
  });

  it("没穿的那件：只读，详情里不再摆穿上按钮", () => {
    renderDialog(itemOf("羊毛斗篷"));

    expect(screen.getByRole("dialog", { name: "羊毛斗篷" })).toHaveTextContent("护甲");
    expect(screen.queryByRole("button", { name: "穿上" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("穿不上的东西：直说穿不上，没有槽位标记，也没有操作按钮", () => {
    renderDialog({ ...itemOf("羊毛斗篷"), wearableSlot: undefined, wornSlot: undefined });

    // 不可穿戴已经写在「大类」里了。
    expect(screen.queryByText("穿戴")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "穿上" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("牌库上层：用宽详情面板，未穿的不摆按钮", () => {
    renderDialog(itemOf("羊毛斗篷"), { modal: true });

    const panel = document.querySelector(".item-detail--modal");
    expect(panel).not.toBeNull();
    expect(screen.queryByRole("button", { name: "穿上" })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "立绘预留" })).toBeInTheDocument();
    // 原生 dialog 只留一个 dialog 角色，面板自己不再抢一份。
    expect(screen.getAllByRole("dialog", { name: "羊毛斗篷" })).toHaveLength(1);
  });

  it("手牌同层详情：只读，不摆按钮", () => {
    renderDialog(itemOf("旧斗篷"), { layer: true });

    expect(screen.getByRole("dialog", { name: "旧斗篷" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "穿上" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("同层详情给立绘留位置：和角色详情同一套框", () => {
    renderDialog(itemOf("羊毛斗篷"), { layer: true });

    const art = screen.getByRole("img", { name: "立绘预留" });
    expect(art).toBeInTheDocument();
    expect(art).toHaveTextContent("羊毛斗篷");
    expect(art).toHaveTextContent("立绘预留");
    expect(screen.getByRole("dialog", { name: "羊毛斗篷" })).toContainElement(art);
  });

  it("护甲读出来的是格挡", () => {
    renderDialog(itemOf("羊毛斗篷"));

    expect(screen.getByText("读数")).toBeInTheDocument();
    expect(screen.getByText("格挡 2")).toBeInTheDocument();
  });

  it("饰品没有数值：那行整个不出现，不留一条空的", () => {
    renderDialog(itemOf("贴身的骨符"));
    expect(screen.queryByText("读数")).not.toBeInTheDocument();
  });

  it("武器读出来的是伤害；长柄的还多一条「最多目标」", () => {
    const hook = gameViewFixtures.active.viewer.items.find((entry) => entry.name === "拾骨钩");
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
