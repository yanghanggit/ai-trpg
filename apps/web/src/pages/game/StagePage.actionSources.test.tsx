import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import { requireActions } from "../../mock/fixtures/actions";
import { handCard, renderGame } from "../../test/stagePage";

const dualStrike: ViewerAction = {
  kind: "strike",
  name: "挥击",
  summary: "用提供挥击的装备攻击同舞台目标",
  sources: [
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
  ],
  maxTargets: 3,
  targets: [{ signatureSeq: 2, label: "收尸人卡尔" }],
};

function hand(): HTMLElement {
  const row = document.querySelector(".board__seats");
  if (row === null) {
    throw new Error("找不到手牌带");
  }
  return row as HTMLElement;
}

describe("StagePage：动作手牌按来源实例化", () => {
  it("武器与饰品各提供挥击时出现两张牌，各自显示来源与上限", () => {
    renderGame("active", { actions: [dualStrike] });

    expect(within(hand()).getByRole("button", { name: "动作 挥击 · 武器 · 短刀" })).toHaveAttribute(
      "data-hand-card",
      "action:strike:slot:weapon:5",
    );
    expect(
      within(hand()).getByRole("button", { name: "动作 挥击 · 饰品 · 骨戒（一次最多 3 个）" }),
    ).toHaveAttribute("data-hand-card", "action:strike:slot:accessory:6");
  });

  it("点开每张牌，详情只写这个来源的类别、来源与上限", () => {
    renderGame("active", { actions: [dualStrike] });

    fireEvent.click(handCard(/^动作 挥击 · 武器 · 短刀/));
    const weaponDetail = screen.getByRole("dialog", { name: "挥击" });
    expect(weaponDetail).toHaveTextContent("类别");
    expect(weaponDetail).toHaveTextContent("动作");
    expect(weaponDetail).toHaveTextContent("武器 · 短刀");
    expect(weaponDetail).not.toHaveTextContent("骨戒");

    fireEvent.click(handCard(/^动作 挥击 · 饰品 · 骨戒/));
    expect(screen.getByRole("dialog", { name: "挥击" })).toHaveTextContent(
      "饰品 · 骨戒（一次最多 3 个）",
    );
  });

  it("单一来源仍然只有一张动作牌", () => {
    renderGame("active", {
      actions: requireActions("dark-fantasy:broken-bridge-inn", "active"),
    });
    expect(within(hand()).getAllByRole("button", { name: /^动作 挥击/ })).toHaveLength(1);
  });
});
