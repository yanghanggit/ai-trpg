import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import ItemDialog from "./ItemDialog";

type Item = (typeof innFixtures)["active"]["viewer"]["items"][number];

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
    expect(screen.getByText("穿在护甲上")).toBeInTheDocument();
    // 穿在身上的只有一条路：卸下。
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "卸下" }));
    expect(onUnequip).toHaveBeenCalledWith(itemOf("湿透的旧斗篷"));
    expect(onEquip).not.toHaveBeenCalled();
  });

  it("没穿的那件：状态说能穿到哪，按钮是装备", () => {
    const { onEquip, onUnequip } = renderDialog(itemOf("干羊毛斗篷"));

    expect(screen.getByText("可以穿到护甲")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "装备" }));
    expect(onEquip).toHaveBeenCalledWith(itemOf("干羊毛斗篷"));
    expect(onUnequip).not.toHaveBeenCalled();
  });

  it("穿不上的东西：直说穿不上，也就不给按钮", () => {
    // 素材与贵重品都不可穿戴：这一版只有「穿」这一种操作。
    renderDialog({ ...itemOf("干羊毛斗篷"), wearableSlot: undefined, wornSlot: undefined });

    expect(screen.getByText("不能穿戴")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
  });

  it("提交中按钮不可再点，失败就地把话写在浮窗里", () => {
    renderDialog(itemOf("干羊毛斗篷"), { pending: true, error: "护甲已经穿了一件" });

    expect(screen.getByRole("button", { name: "提交中…" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("护甲已经穿了一件");
  });
});
