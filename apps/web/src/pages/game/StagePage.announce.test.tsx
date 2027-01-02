import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { gameViewFixtures } from "../../test/gameViews";
import { roundOnMeInView } from "../../test/stagePage";
import StagePage from "./StagePage";

/** 手牌里那张「宣告」：点开是只读详情，写那一句在桌上那张牌上（见 `AnnounceDialog`）。 */
describe("StagePage：手牌里的宣告", () => {
  const announceActions = [
    {
      kind: "announce" as const,
      name: "宣告",
      summary: "不指定目标地公开说话，舞台内所有角色都会听见",
      sources: [{ kind: "innate" as const }],
      maxTargets: 1,
    },
  ];

  function handCard(): HTMLElement {
    const hand = document.querySelector(".board__seats");
    if (hand === null) {
      throw new Error("找不到手牌带");
    }
    return within(hand as HTMLElement).getByRole("button", { name: "动作 宣告 · 固有" });
  }

  function renderPage() {
    render(
      <StagePage
        view={gameViewFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        round={roundOnMeInView()}
        play={{ pending: false, onStep: vi.fn() }}
        actions={announceActions}
        planAnnounce={vi.fn()}
      />,
    );
  }

  it("点开是动作的只读详情：没有输入框", () => {
    renderPage();
    fireEvent.click(handCard());

    const detail = screen.getByRole("dialog", { name: "宣告" });
    expect(within(detail).getByText("固有")).toBeInTheDocument();
    expect(within(detail).getByText(/不指定目标地公开说话/)).toBeInTheDocument();
    expect(within(detail).queryByRole("textbox")).toBeNull();
  });

  it("桌上还没这张牌：画布上没有宣告", () => {
    renderPage();
    const canvas = screen.getByRole("region", { name: "当前舞台" });
    expect(within(canvas).queryByRole("button", { name: /^宣告/ })).toBeNull();
  });
});
