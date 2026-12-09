import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { gameOrders } from "../../mock/fixtures/game";
import { gameViewFixtures } from "../../test/gameViews";
import { chooseFromMenu, equipmentFor, orderAt, orderOnMe, renderGame } from "../../test/stagePage";
import StagePage from "./StagePage";

describe("StagePage：回合与按键", () => {
  it("运行键的字永远是「谁 + 做什么」：名字取自本舞台，取不到写 ??", () => {
    const play = { pending: false, onStep: vi.fn() };
    const crow = gameOrders["dark-fantasy:crow-grave"]?.graveyard;
    const { rerender } = render(
      <StagePage
        view={gameViewFixtures.active}
        order={orderAt(crow, "a2")}
        play={play}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    // 轮到别人：主语是他在本舞台的名字与称呼。只剩右下角那一颗。
    const next = screen.getByRole("button", { name: "收尸人卡尔 行动" });
    expect(next).toHaveClass("play-fab--next");

    rerender(
      <StagePage
        view={gameViewFixtures.active}
        order={orderAt(crow, "a1")}
        play={play}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    // 轮到自己：主语是我，动词是等待；键换成暖金。
    const mine = screen.getByRole("button", { name: "拾骨人伊莱 · 等待" });
    expect(mine).toHaveClass("play-fab--mine");
    expect(mine).not.toHaveClass("play-fab--next");

    rerender(
      <StagePage
        view={gameViewFixtures.active}
        order={null}
        play={play}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    // 顺位还没跑起来：实话实说，用中性灰。
    expect(screen.getByRole("button", { name: "顺位没跑起来" })).toHaveClass("play-fab--idle");
  });

  it("一次按下就是一步：轮到我自己时写「我 + 要做什么」", () => {
    const onStep = vi.fn();
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        order={orderOnMe()}
        play={{ pending: false, onStep }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "无名旅人 · 等待" }));
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "无名旅人 · 等待" })).toBeInTheDocument();
  });

  it("点播放键有按下反馈：每点一下冒一圈涟漪", () => {
    const onStep = vi.fn();
    render(
      <StagePage
        view={gameViewFixtures.active}
        play={{ pending: false, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    const key = screen.getByRole("button", { name: "顺位没跑起来" });
    expect(document.querySelector(".play-fab__ripple")).toBeNull();
    fireEvent.click(key);
    expect(document.querySelector(".play-fab__ripple")).not.toBeNull();
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it("不是自己的回合：角色详情只读，点已装备件不提交", async () => {
    const equipment = equipmentFor();
    render(
      <StagePage
        view={innFixtures.active}
        order={orderAt(gameOrders["dark-fantasy:broken-bridge-inn"]?.active, "w1")}
        equipment={equipment}
        play={{ pending: false, onStep: vi.fn() }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    const worn = within(detail).getByRole("button", { name: /旧斗篷/ });
    // 不在自己的回合：装备操作全部冻结，但面板不解释「为什么」——没轮到自己不是错。
    expect(worn).toHaveAttribute("aria-disabled", "true");
    expect(document.querySelector(".actor-hint")).toBeNull();
    fireEvent.click(worn);
    const item = screen.getByRole("dialog", { name: "旧斗篷" });
    expect(within(item).getByRole("button", { name: "卸下" })).toBeDisabled();
    expect(equipment.onUnequip).not.toHaveBeenCalled();
  });

  it("角色内容没声明换装：入口挡住，理由说的是能力而不是回合", () => {
    const equipment = equipmentFor({ allowed: { equip: false, unequip: false } });
    render(
      <StagePage
        view={innFixtures.active}
        order={orderOnMe()}
        equipment={equipment}
        play={{ pending: false, onStep: vi.fn() }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    // 轮到我了，只是这个角色不会换装：门禁读引擎那份动作清单，不按道具大类猜。
    expect(screen.getByText("这个角色不会换装：内容里没声明这个动作")).toBeInTheDocument();
    const worn = within(detail).getByRole("button", { name: /旧斗篷/ });
    expect(worn).toHaveAttribute("aria-disabled", "true");
    expect(worn).toHaveAttribute("title", "这个角色不会换装：内容里没声明这个动作");
    fireEvent.click(worn);
    // 明细里那颗键说的是同一句：能力不在，不是回合没到。
    const item = screen.getByRole("dialog", { name: "旧斗篷" });
    const button = within(item).getByRole("button", { name: "卸下" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "这个角色不会换装：内容里没声明这个动作");
    expect(equipment.onUnequip).not.toHaveBeenCalled();
  });
});

describe("StagePage：动作入口", () => {
  it("菜单里的「当前可用动作」打开注入的动作浮窗，内容由外层给", () => {
    renderGame();

    // 页面自己不取数：浮窗里出现什么完全由注入决定。
    chooseFromMenu("当前可用动作");
    expect(screen.getByRole("button", { name: "提交这一回合" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "提交这一回合" }));
    expect(screen.queryByRole("button", { name: "提交这一回合" })).not.toBeInTheDocument();
  });
});
