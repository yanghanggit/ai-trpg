import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
  const onEquip = vi.fn();
  const onUnequip = vi.fn();
  render(
    <ItemDialog
      item={item}
      onClose={() => undefined}
      onEquip={onEquip}
      onUnequip={onUnequip}
      {...overrides}
    />,
  );
  return { onEquip, onUnequip };
}

describe("道具浮窗", () => {
  it("穿着的那件：状态说穿在哪，按钮是卸下", () => {
    const { onEquip, onUnequip } = renderDialog(itemOf("湿透的旧斗篷"));

    expect(screen.getByRole("dialog", { name: "湿透的旧斗篷" })).toBeInTheDocument();
    expect(screen.getByText("装备")).toBeInTheDocument(); // 大类
    // 穿在哪跟在名字后面当标记，不再占一行。
    expect(screen.getByRole("dialog", { name: "湿透的旧斗篷" })).toHaveTextContent("护甲 · 穿着");
    // 穿在身上的只有一条路：卸下。
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "卸下" }));
    expect(onUnequip).toHaveBeenCalledWith(itemOf("湿透的旧斗篷"));
    expect(onEquip).not.toHaveBeenCalled();
  });

  it("没穿的那件：状态说能穿到哪，按钮是装备", () => {
    const { onEquip, onUnequip } = renderDialog(itemOf("干羊毛斗篷"));

    expect(screen.getByRole("dialog", { name: "干羊毛斗篷" })).toHaveTextContent("护甲");
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "装备" }));
    expect(onEquip).toHaveBeenCalledWith(itemOf("干羊毛斗篷"));
    expect(onUnequip).not.toHaveBeenCalled();
  });

  it("穿不上的东西：直说穿不上，也就不给按钮", () => {
    // 素材与贵重品都不可穿戴：这一版只有「穿」这一种操作。
    renderDialog({ ...itemOf("干羊毛斗篷"), wearableSlot: undefined, wornSlot: undefined });

    // 穿不上的没有标记：不可穿戴已经写在「大类」里了。
    expect(screen.queryByText("穿戴")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("护甲读出来的是格挡", () => {
    renderDialog(itemOf("干羊毛斗篷"));

    expect(screen.getByText("读数")).toBeInTheDocument();
    expect(screen.getByText("格挡 2")).toBeInTheDocument();
  });

  it("饰品没有数值：那行整个不出现，不留一条空的", () => {
    // 一件没有数的东西不需要一个「读数 —」的空行。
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

  it("提交中按钮不可再点，失败就地把话写在浮窗里", () => {
    renderDialog(itemOf("干羊毛斗篷"), { pending: true, error: "护甲已经穿了一件" });

    expect(screen.getByRole("button", { name: "提交中…" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("护甲已经穿了一件");
  });
});
