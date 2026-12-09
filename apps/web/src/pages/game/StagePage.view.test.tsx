import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { gameViewFixtures } from "../../test/gameViews";
import { openMap, renderGame } from "../../test/stagePage";
import StagePage from "./StagePage";

describe("StagePage：视口", () => {
  /** 世界层此刻的平移：它就是画布「在看哪儿」。 */
  function viewport(): string {
    const world = screen
      .getByRole("region", { name: "当前舞台" })
      .querySelector<HTMLElement>(".stage-canvas__world");
    if (world === null) {
      throw new Error("画布上没有世界层");
    }
    return world.style.transform;
  }

  /** 在空白处拖一下：平移视口，不是拖卡（卡自己吃指针）。 */
  function panCanvas(dx: number, dy: number) {
    const canvas = screen.getByRole("region", { name: "当前舞台" });
    fireEvent.pointerDown(canvas, { pointerId: 3, clientX: 400, clientY: 300, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 3, clientX: 400 + dx, clientY: 300 + dy });
    fireEvent.pointerUp(canvas, { pointerId: 3, clientX: 400 + dx, clientY: 300 + dy });
  }

  it("平移活得比画布久；「复位」把视口与卡片一起拨回去", () => {
    renderGame();
    expect(viewport()).toBe("translate(0px, 0px)");

    panCanvas(40, 20);
    expect(viewport()).toBe("translate(40px, 20px)");

    // 切去看世界地图再回来：视口还在原处，和卡片位置同一个待遇。
    openMap();
    fireEvent.click(screen.getByRole("button", { name: "回到舞台" }));
    expect(viewport()).toBe("translate(40px, 20px)");

    // 视口、卡片排布、未提交的草稿一起复位。
    const card = screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ });
    fireEvent.pointerDown(card, { pointerId: 4, clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerMove(card, { pointerId: 4, clientX: 160, clientY: 100 });
    fireEvent.pointerUp(card, { pointerId: 4, clientX: 160, clientY: 100 });
    fireEvent.click(card);
    expect(card.style.left).toBe("364px");

    fireEvent.click(screen.getByRole("button", { name: /复位/ }));

    expect(viewport()).toBe("translate(0px, 0px)");
    expect(screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ }).style.left).toBe("304px");
  });

  it("换一间屋子：视口回到中央，上一间的没跟过来", () => {
    const { rerender } = render(
      <StagePage
        view={gameViewFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    panCanvas(40, 20);
    expect(viewport()).toBe("translate(40px, 20px)");

    // 另一间屋子（stage id 不同）：上一间的视口没有意义。
    rerender(
      <StagePage
        view={gameViewFixtures.sealed}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    expect(viewport()).toBe("translate(0px, 0px)");
  });
});
