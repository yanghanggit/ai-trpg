import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { GameView } from "../../features/games/useGameView";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { gameViewFixtures } from "../../test/gameViews";
import { equipmentFor, orderOnMe } from "../../test/stagePage";
import { draftWith } from "../../test/turnDrafts";
import StagePage from "./StagePage";

describe("StagePage：换装与提示", () => {
  it("点已装备的道具是开明细；里面那颗「卸下」才是一次真实提交", async () => {
    const equipment = equipmentFor();
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={equipment}
        order={orderOnMe()}
        play={{ pending: false, onStep: vi.fn() }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    const worn = within(detail).getByRole("button", { name: /旧斗篷/ });
    // 卡是拖拽源：拖动是脱下的主路。
    expect(worn).toHaveAttribute("data-worn-card", "旧斗篷");

    // 原地松手还是点击：明细叠在角色详情上。
    fireEvent.click(worn);
    expect(equipment.onUnequip).not.toHaveBeenCalled();
    const item = screen.getByRole("dialog", { name: "旧斗篷" });

    // 明细里那颗「卸下」走的是同一次提交：没有草稿，没提交前界面也不会自己先改一份。
    fireEvent.click(within(item).getByRole("button", { name: "卸下" }));
    await waitFor(() => {
      expect(equipment.onUnequip).toHaveBeenCalledWith("旧斗篷");
    });
    expect(equipment.onEquip).not.toHaveBeenCalled();
    // 关掉明细退回角色详情：它没被顶掉。
    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();
  });

  it("换装攒下之后：圆键变成「更新外观」，别的入口都挡住", () => {
    const equipment = equipmentFor();
    const dirty = {
      ...innFixtures.active,
      viewer: { ...innFixtures.active.viewer, appearanceStale: true },
    };
    render(
      <StagePage
        view={dirty}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={equipment}
        order={orderOnMe()}
        play={{ pending: false, onStep: vi.fn() }}
      />,
    );

    expect(screen.getByRole("button", { name: /更新外观/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    // 还能接着拨：编辑不烧回合，只有交出去那一下用掉这个回合。
    expect(within(detail).getByRole("button", { name: /旧斗篷/ })).toBeEnabled();
    // 立绘角上的「!」只是提示，不是第二个提交入口。
    expect(document.querySelector(".detail-art__pending")).not.toBeNull();
    expect(within(detail).queryByRole("button", { name: "!" })).toBeNull();

    // 攒下的东西都在键上，没有第二行小字。
    expect(document.querySelector(".play-fab__hint")).toBeNull();
  });

  it("这一回合定了要走：换装被拦，不给解释", () => {
    const equipment = equipmentFor();
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={equipment}
        order={orderOnMe()}
        play={{ pending: false, onStep: vi.fn() }}
        draft={draftWith({
          move: { anchorKey: "door", stageId: "st3", anchorLabel: "店门", name: null, ref: "#6" },
        })}
      />,
    );

    // 这不是错误：不弹红字，也不解释。
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    const worn = within(detail).getByRole("button", { name: /旧斗篷/ });
    // 拖不动（卡片不再是拖拽源），明细里那颗「卸下」也灰着——两条路都不给假入口。
    expect(worn).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(worn);
    const item = screen.getByRole("dialog", { name: "旧斗篷" });
    expect(within(item).getByRole("button", { name: "卸下" })).toBeDisabled();
    expect(equipment.onUnequip).not.toHaveBeenCalled();
  });

  it("换装与攒下的那一趟同时立着：键只说这一回合会发生的事", () => {
    const dirty = {
      ...innFixtures.active,
      viewer: { ...innFixtures.active.viewer, appearanceStale: true },
    };
    const planMove = vi.fn();
    render(
      <StagePage
        view={dirty}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={equipmentFor()}
        order={orderOnMe()}
        play={{ pending: false, onStep: vi.fn() }}
        draft={draftWith({
          move: { anchorKey: "door", stageId: "st3", anchorLabel: "店门", name: null, ref: "#6" },
        })}
        planMove={planMove}
      />,
    );

    // 键上只说这一回合会发生的事；那一趟交不出去由服务端封住。
    expect(screen.getByRole("button", { name: "无名旅人 · 更新外观" })).toBeInTheDocument();
    // 那一趟仍在门上挂着（待出发）：页面不替玩家撤掉草稿。
    expect(
      within(screen.getByRole("region", { name: "当前舞台" })).getByRole("button", {
        name: /联通点\s*店门.*待出发/,
      }),
    ).toBeInTheDocument();
    expect(planMove).not.toHaveBeenCalled();
  });

  it("规则拒绝落在画布上，可收掉；开着详情时不重复", () => {
    const equipment = equipmentFor();
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={{
          ...equipment,
          error: { message: "这个角色不会换装：内容里没声明这个动作", kind: "rejected" },
        }}
        order={orderOnMe()}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("这个角色不会换装");
    expect(alert).toHaveClass("game__notice-error--note");

    fireEvent.click(screen.getByRole("button", { name: "收掉这条提示" }));
    expect(equipment.onDismissError).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(detail).toContainElement(alerts[0] ?? null);
  });

  it("设施故障不给收掉：它不是玩家能解决的那件事", () => {
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={{
          ...equipmentFor(),
          error: { message: "无法连接服务端，请确认服务已启动且地址正确", kind: "unavailable" },
        }}
        order={orderOnMe()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("无法连接服务端");
    expect(screen.getByRole("alert")).not.toHaveClass("game__notice-error--note");
    expect(screen.queryByRole("button", { name: "收掉这条提示" })).toBeNull();
  });

  it("按「更新外观」只走一个回合，不替玩家再推一步", async () => {
    const equipment = equipmentFor();
    const onStep = vi.fn();
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={equipment}
        order={orderOnMe()}
        play={{ pending: false, onStep }}
      />,
    );

    // 一次按下就是一步：这一步是 wait，不是 equip。
    fireEvent.click(screen.getByRole("button", { name: "无名旅人 · 等待" }));
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(equipment.onEquip).not.toHaveBeenCalled();
  });

  it("干净时关闭：不弹确认，直接关", () => {
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={equipmentFor()}
        order={orderOnMe()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "装备有更改" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "角色详情" })).not.toBeInTheDocument();
  });

  it("卸下的卡落在手牌行尾时，把它滚进可视区", async () => {
    const original = Element.prototype.scrollIntoView;
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    try {
      const props = {
        renderActions: () => null,
        renderHistory: () => null,
        equipment: equipmentFor(),
        order: orderOnMe(),
      };
      const { rerender } = render(<StagePage view={innFixtures.active} {...props} />);

      fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
          name: /旧斗篷/,
        }),
      );

      // 服务端落了账、投影重读一遍：那件回到手牌，于是要把它滚进可视区。
      rerender(<StagePage view={innFixtures.changed} {...props} />);
      await waitFor(() => {
        expect(document.querySelector('[data-hand-card="旧斗篷"]')?.scrollIntoView).toBe(spy);
      });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("道具详情按名字重读那件：穿着标记跟着换，详情不摆操作按钮", () => {
    const { rerender } = render(
      <StagePage
        view={innFixtures.active}
        renderActions={({ onClose }) => (
          <button type="button" onClick={onClose}>
            提交这一回合
          </button>
        )}
        renderHistory={({ onClose }) => (
          <button type="button" onClick={onClose}>
            关闭记录
          </button>
        )}
        equipment={equipmentFor()}
        order={orderOnMe()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /羊毛斗篷/ }));
    expect(screen.getByRole("dialog", { name: "羊毛斗篷" })).toHaveTextContent("护甲");
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();

    // 投影重读了一遍：同一层详情上，那件已经穿在身上。身上那件的明细多一颗「卸下」
    //（键盘走这条）；「穿上」仍然只在角色详情里拖。
    rerender(
      <StagePage
        view={innFixtures.changed}
        renderActions={({ onClose }) => (
          <button type="button" onClick={onClose}>
            提交这一回合
          </button>
        )}
        renderHistory={({ onClose }) => (
          <button type="button" onClick={onClose}>
            关闭记录
          </button>
        )}
        equipment={equipmentFor()}
        order={orderOnMe()}
      />,
    );

    const item = screen.getByRole("dialog", { name: "羊毛斗篷" });
    expect(item).toHaveTextContent("护甲 · 穿着");
    expect(within(item).getByRole("button", { name: "卸下" })).toBeEnabled();
    expect(within(item).queryByRole("button", { name: "穿上" })).not.toBeInTheDocument();
  });
});

describe("StagePage：卡上的变化", () => {
  /** 一份投影，只换「事件流走到第几条」与自己的外观。 */
  function withPulse(
    view: GameView,
    changed: { messageCursor?: number; appearance?: string } = {},
  ): GameView {
    return {
      ...view,
      messageCursor: changed.messageCursor ?? view.messageCursor,
      stage: {
        ...view.stage,
        actors: view.stage.actors.map((actor) =>
          actor.self && changed.appearance !== undefined
            ? { ...actor, appearance: changed.appearance }
            : actor,
        ),
      },
    };
  }

  function renderPulse(view: GameView, play?: { pending: boolean; onStep: () => void }) {
    return (
      <StagePage
        view={view}
        play={play}
        renderActions={({ onClose }) => (
          <button type="button" onClick={onClose}>
            提交这一回合
          </button>
        )}
        renderHistory={({ onClose }) => (
          <button type="button" onClick={onClose}>
            关闭记录
          </button>
        )}
      />
    );
  }

  it("「记录」上的数字是没看过的条数：新事件进来才涨，打开就清零", () => {
    const { rerender } = render(
      renderPulse(withPulse(gameViewFixtures.active, { messageCursor: 17 })),
    );
    // 进这一局时已有的那些不算新消息：右缘的记录键没有角标。
    expect(screen.getByRole("button", { name: "记录" })).toBeInTheDocument();

    rerender(renderPulse(withPulse(gameViewFixtures.active, { messageCursor: 19 })));
    const badge = screen.getByRole("button", { name: "记录（2 条未读）" });
    expect(badge.querySelector(".action__badge")).toHaveTextContent("2");

    // 打开就是读过了：记录开出来；关掉之后右缘的键回到「记录」。
    fireEvent.click(badge);
    expect(screen.getByRole("button", { name: "关闭记录" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭记录" }));
    expect(screen.getByRole("button", { name: "记录" })).toBeInTheDocument();
  });

  it("外观变了先不冒泡泡：机制留在 hook 里，页面不触发", () => {
    const { rerender } = render(renderPulse(gameViewFixtures.active));
    expect(document.querySelector(".bubble")).toBeNull();

    rerender(
      renderPulse(
        withPulse(gameViewFixtures.active, { appearance: "斗篷换了新的，腰上多了把拾骨钩" }),
      ),
    );

    // 触发开关暂时关着；hook、浮层和收掉逻辑都还在，只是不再自动弹。
    expect(document.querySelector(".bubble")).toBeNull();
    expect(document.querySelector(".board__bubbles")).toBeNull();
  });
});
