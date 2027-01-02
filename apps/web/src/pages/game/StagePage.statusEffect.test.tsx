import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { handCard } from "../../test/stagePage";
import StagePage from "./StagePage";

describe("StagePage：手牌里的状态效果", () => {
  function renderYard(view = innFixtures.yard) {
    return render(<StagePage view={view} renderActions={() => null} renderHistory={() => null} />);
  }

  it("主角的状态效果做成手牌：点开同层详情，角色详情不再重复", () => {
    renderYard();

    const card = handCard(/^状态效果 淋湿$/);
    expect(card).toHaveAttribute("data-hand-card", "status-effect:drenched");
    expect(card).not.toHaveTextContent("还剩 4 回合");

    fireEvent.click(card);
    const detail = screen.getByRole("dialog", { name: "淋湿" });
    expect(detail).toHaveClass("status-effect-detail");
    expect(detail.closest("dialog")).toBeNull();
    expect(detail).toHaveTextContent("还剩 4 回合");
    expect(detail).toHaveTextContent("雨水顺着领口往里灌");
    expect(detail).toHaveTextContent("可见外观");
    expect(detail).toHaveTextContent("斗篷下摆滴着水");
    expect(card).toHaveClass("hand-card--active");
    expect(document.querySelectorAll("[data-hand-card]").length).toBeGreaterThan(0);

    fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "淋湿" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const self = screen.getByRole("dialog", { name: "角色" });
    expect(within(self).queryByText("状态效果")).not.toBeInTheDocument();
    expect(within(self).queryByText("淋湿")).not.toBeInTheDocument();
  });

  it("状态效果也进牌库，和动作牌共用同一份卡片视图", () => {
    renderYard();

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "牌库" });
    expect(within(deck).getByRole("button", { name: "状态效果 淋湿" })).toBeInTheDocument();
  });

  it("状态效果按 key 排序，点另一张切换同层详情", () => {
    const statusEffect = innFixtures.yard.viewer.statusEffects[0];
    if (statusEffect === undefined) {
      throw new Error("后院的投影里应当有一条淋湿");
    }
    renderYard({
      ...innFixtures.yard,
      viewer: {
        ...innFixtures.yard.viewer,
        statusEffects: [
          { ...statusEffect, key: "b-effect", name: "乙效果" },
          { ...statusEffect, key: "a-effect", name: "甲效果" },
        ],
      },
    });

    const hand = document.querySelector(".board__seats");
    if (!(hand instanceof HTMLElement)) {
      throw new Error("找不到手牌带");
    }
    const labels = within(hand)
      .getAllByRole("button", { name: /^状态效果/ })
      .map((button) => button.getAttribute("aria-label"));
    expect(labels).toEqual(["状态效果 甲效果", "状态效果 乙效果"]);

    const first = handCard(/^状态效果 甲效果$/);
    const second = handCard(/^状态效果 乙效果$/);
    fireEvent.click(first);
    expect(screen.getByRole("dialog", { name: "甲效果" })).toBeInTheDocument();
    expect(first).toHaveClass("hand-card--active");

    fireEvent.click(second);
    expect(screen.queryByRole("dialog", { name: "甲效果" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "乙效果" })).toBeInTheDocument();
    expect(second).toHaveClass("hand-card--active");
    expect(first).not.toHaveClass("hand-card--active");
  });
});
