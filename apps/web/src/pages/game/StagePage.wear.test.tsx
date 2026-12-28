import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    const detail = screen.getByRole("dialog", { name: "角色" });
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
      expect(equipment.onUnequip).toHaveBeenCalledWith(1);
    });
    expect(equipment.onEquip).not.toHaveBeenCalled();
    // 关掉明细退回角色详情：它没被顶掉。
    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "角色" })).toBeInTheDocument();
  });

  it("换装草稿攒下之后：圆键写「换装」，还能接着改", () => {
    const equipment = { ...equipmentFor(), changed: true };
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

    expect(screen.getByRole("button", { name: "无名旅人 · 换装" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色" });
    // 还能接着拨：改动只进草稿，按圆键确认才用掉这个回合。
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
          move: {
            anchorKey: "door",
            stageId: "st3",
            anchorName: "店门",
            name: null,
            stageSeq: 6,
            displayLabel: "未探明地点",
          },
        })}
      />,
    );

    // 这不是错误：不弹红字，也不解释。
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色" });
    const worn = within(detail).getByRole("button", { name: /旧斗篷/ });
    // 拖不动（卡片不再是拖拽源），明细里那颗「卸下」也灰着——两条路都不给假入口。
    expect(worn).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(worn);
    const item = screen.getByRole("dialog", { name: "旧斗篷" });
    expect(within(item).getByRole("button", { name: "卸下" })).toBeDisabled();
    expect(equipment.onUnequip).not.toHaveBeenCalled();
  });

  it("换装草稿与对话同车：键上把两件事都写出来", () => {
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={{ ...equipmentFor(), changed: true }}
        order={orderOnMe()}
        play={{ pending: false, onStep: vi.fn() }}
        draft={{
          actions: [
            {
              key: "dialogue:say",
              kind: "dialogue",
              dialogue: { kind: "say", targetSignatureSeq: 2, message: "别上楼" },
            },
          ],
        }}
      />,
    );

    expect(screen.getByRole("button", { name: "无名旅人 · 换装 · 说话" })).toBeInTheDocument();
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
    const detail = screen.getByRole("dialog", { name: "角色" });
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

  it("按圆键只走一个回合：没有换装草稿时是等待，有净变化时是确认换装", async () => {
    const equipment = equipmentFor();
    const onStep = vi.fn();
    const { rerender } = render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={equipment}
        order={orderOnMe()}
        play={{ pending: false, onStep }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "无名旅人 · 等待" }));
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(equipment.onEquip).not.toHaveBeenCalled();

    rerender(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={{ ...equipmentFor(), changed: true }}
        order={orderOnMe()}
        play={{ pending: false, onStep }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "无名旅人 · 换装" }));
    expect(onStep).toHaveBeenCalledTimes(2);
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
    const detail = screen.getByRole("dialog", { name: "角色" });
    fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "装备有更改" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "角色" })).not.toBeInTheDocument();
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
        within(screen.getByRole("dialog", { name: "角色" })).getByRole("button", {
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
  it("手牌装备拖进同槽的装备槽就穿上；别的槽不接", async () => {
    const equipment = equipmentFor();
    const rect = (left: number, top: number, width: number, height: number): DOMRect =>
      ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    // dnd-kit 挂载时量落点：矩形桩要在 render 前挂好。
    const original = Element.prototype.getBoundingClientRect;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.matches('[data-hand-card="羊毛斗篷"]')) {
          return rect(100, 500, 70, 90);
        }
        if (this.matches('[data-worn-slot="armor"]')) {
          return rect(300, 100, 80, 110);
        }
        if (this.matches('[data-worn-slot="weapon"]')) {
          return rect(420, 100, 80, 110);
        }
        return original.call(this);
      });

    try {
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
      const detail = screen.getByRole("dialog", { name: "角色" });

      /** 拖到目标槽心松手；源卡拖动后会被替换，每轮重查。 */
      function dragTo(selector: string) {
        const card = document.querySelector('[data-hand-card="羊毛斗篷"]');
        const target = detail.querySelector(selector);
        if (!(card instanceof HTMLElement) || !(target instanceof HTMLElement)) {
          throw new Error("找不到装备槽或手牌");
        }
        const from = card.getBoundingClientRect();
        const to = target.getBoundingClientRect();
        const startX = from.left + from.width / 2;
        const startY = from.top + from.height / 2;
        const endX = to.left + to.width / 2;
        const endY = to.top + to.height / 2;
        fireEvent.pointerDown(card, {
          pointerId: 12,
          clientX: startX,
          clientY: startY,
          button: 0,
          isPrimary: true,
        });
        // 源卡拖动后会被占位替下；移动与松手发到 body。先越过 6px 启动阈值，再送到槽心。
        fireEvent.pointerMove(document.body, {
          pointerId: 12,
          clientX: startX + 20,
          clientY: startY,
        });
        fireEvent.pointerMove(document.body, { pointerId: 12, clientX: endX, clientY: endY });
        fireEvent.pointerUp(document.body, { pointerId: 12, clientX: endX, clientY: endY });
      }

      dragTo('[data-worn-slot="weapon"]');
      expect(equipment.onEquip).not.toHaveBeenCalled();
      expect(document.querySelector('[data-hand-card="羊毛斗篷"]')).not.toBeNull();

      dragTo('[data-worn-slot="armor"]');
      expect(equipment.onEquip).toHaveBeenCalledWith(2);
    } finally {
      rectSpy.mockRestore();
    }
    // 等 dnd-kit 摘掉松手后延迟移除的 click 捕获；期间的动画状态更新也算在 act 里。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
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
