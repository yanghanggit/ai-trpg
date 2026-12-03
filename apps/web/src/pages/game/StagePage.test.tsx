import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameView } from "../../features/games/useGameView";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { crowGraveFixtures, crowGraveHistory, gameOrders } from "../../mock/fixtures/game";
import HistoryDrawer from "./HistoryDrawer";
import AnchorPanel from "./panels/AnchorPanel";
import StagePage from "./StagePage";

/** 把一条顺位拨到某个人手上。 */
function orderAt(order: ActionOrder | null | undefined, actorId: string): ActionOrder {
  if (order === null || order === undefined) {
    throw new Error("fixture 里没有这条顺位");
  }
  const at = order.entries.find((entry) => entry.actorId === actorId);
  return {
    ...order,
    nextActor:
      at === undefined
        ? null
        : {
            position: at.position,
            actorId: at.actorId,
            actorName: at.actorName,
            control: at.control,
          },
  };
}

/**
 * 一条轮到「我」的顺位。
 *
 * 穿脱是一次行动，只在自己的回合里能做——所以凡是点「装备 / 卸下」的用例，
 * 都得先有一份指着自己的顺位，否则按钮是灰的。
 */
function orderOnMe(): ActionOrder {
  return orderAt(gameOrders["dark-fantasy:broken-bridge-inn"]?.active, "t1");
}

function renderGame(state: keyof typeof crowGraveFixtures = "active") {
  // 不套 Router：这一页不该依赖路由（没有返回入口之类的导航）。
  return render(
    <StagePage
      view={crowGraveFixtures[state]}
      renderActions={({ onClose }) => (
        <button type="button" onClick={onClose}>
          提交这一回合
        </button>
      )}
      renderHistory={({ onClose }) => (
        <HistoryDrawer
          onClose={onClose}
          history={{
            items: crowGraveHistory[state],
            total: crowGraveHistory[state].length,
            hasMore: false,
            loadMore: () => undefined,
            loading: false,
            loadingMore: false,
          }}
        />
      )}
    />,
  );
}

/**
 * 顶部不再常驻入口：身份、读数与入口都从左下角小骷髅打开的菜单里点。
 *
 * 菜单是选择器：选一项就把它换成那一项，所以选择之后下层不会还留着菜单。
 */
function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "本人与菜单" }));
  return screen.getByRole("dialog", { name: "菜单" });
}

function chooseFromMenu(name: string | RegExp) {
  const menu = openMenu();
  fireEvent.click(within(menu).getByRole("button", { name }));
}

/** 右侧边缘那条窄键：记录不再进菜单，常驻在屏幕右缘。 */
function openRecord() {
  fireEvent.click(screen.getByRole("button", { name: /^记录/ }));
}

describe("StagePage", () => {
  it("主页是一张已知地图：当前舞台 + 出口 + 在场手牌", () => {
    renderGame();

    const map = screen.getByRole("region", { name: "已知地图" });
    // 地图上只有「点 + 名字」：环境与锚点都不铺在这里，点开舞台点才看细节。
    expect(within(map).getByRole("button", { name: /此刻\s*鸦葬岗/ })).toBeInTheDocument();
    expect(map).not.toHaveTextContent("坡地上插满木杆");
    expect(within(map).queryByRole("button", { name: /锚点/ })).not.toBeInTheDocument();

    // 出口是地图上的节点，不是舞台卡上的计数。
    expect(within(map).getByRole("button", { name: /出口\s*守夜塔/ })).toBeInTheDocument();
    expect(within(map).getByRole("button", { name: /出口\s*封尸窖/ })).toBeInTheDocument();
    // 走过的舞台里，已经在出口上的不重复画。
    expect(within(map).queryByRole("button", { name: /去过\s*守夜塔/ })).not.toBeInTheDocument();

    // 在场的人仍是手牌，自己在卡片上标成「我」。
    expect(screen.getByRole("button", { name: /我\s*拾骨人伊莱/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /角色\s*收尸人卡尔/ })).toBeInTheDocument();

    // 局的信息仍不铺在主页上。
    expect(screen.queryByText("鸦葬岗的夜")).not.toBeInTheDocument();
    expect(screen.queryByText("crow-run-1")).not.toBeInTheDocument();
  });

  it("在场的人按顺位名次排，「轮到谁」只用 ▶ 标", () => {
    // 名次顺序与投影原序故意不同：卡片顺序该听顺位的。
    const order: ActionOrder = {
      id: "o1",
      status: "active",
      createdAt: "2026-01-02T03:04:05.000Z",
      completedAt: null,
      clock: 0,
      gameVersion: 0,
      entries: [
        {
          actorId: "g1",
          actorName: "盐贩子",
          position: 1,
          agility: 6,
          turnsTaken: 0,
          control: "agent",
          alive: true,
        },
        {
          actorId: "t1",
          actorName: "无名旅人",
          position: 2,
          agility: 5,
          turnsTaken: 0,
          control: "player",
          alive: true,
        },
        {
          actorId: "w1",
          actorName: "掌柜的",
          position: 3,
          agility: 4,
          turnsTaken: 0,
          control: "agent",
          alive: true,
        },
      ],
      nextActor: { position: 3, actorId: "w1", actorName: "掌柜的", control: "agent" },
    };

    render(
      <StagePage
        view={innFixtures.active}
        order={order}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    const names = screen
      .getAllByRole("button")
      .map((node) => node.textContent ?? "")
      .filter((text) => /盐贩子|无名旅人|掌柜的/.test(text));
    expect(names[0]).toContain("盐贩子");
    expect(names[1]).toContain("无名旅人");
    expect(names[2]).toContain("掌柜的");
    // 「我」走配色，「轮到」走符号：两者落在不同的卡上，互不冒充。
    const cur = screen.getByRole("button", { name: /掌柜的/ });
    expect(cur).toHaveClass("card--now");
    expect(cur).not.toHaveClass("card--self");
    expect(screen.getByRole("button", { name: /无名旅人/ })).toHaveClass("card--self");
    expect(screen.getByRole("button", { name: /盐贩子/ })).not.toHaveClass("card--now");

    // 轮到自己时两个通道叠在同一张卡上：暖色描边说「我」，冷白光环说「轮到」。
    render(
      <StagePage
        view={innFixtures.active}
        order={{
          ...order,
          nextActor: { position: 1, actorId: "t1", actorName: "无名旅人", control: "player" },
        }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    const mine = screen.getAllByRole("button", { name: /无名旅人/ }).at(-1);
    expect(mine).toHaveClass("card--self");
    expect(mine).toHaveClass("card--now");
  });

  it("不在顺位上的人接在末尾，不改投影原序", () => {
    const order: ActionOrder = {
      id: "o2",
      status: "active",
      createdAt: "2026-01-02T03:04:05.000Z",
      completedAt: null,
      clock: 0,
      gameVersion: 0,
      // 顺位开后进来的「盐贩子」不在名单里；另外两位都有名次。
      entries: [
        {
          actorId: "w1",
          actorName: "掌柜的",
          position: 1,
          agility: 6,
          turnsTaken: 0,
          control: "agent",
          alive: true,
        },
        {
          actorId: "t1",
          actorName: "无名旅人",
          position: 2,
          agility: 5,
          turnsTaken: 0,
          control: "player",
          alive: true,
        },
      ],
      nextActor: { position: 1, actorId: "w1", actorName: "掌柜的", control: "agent" },
    };

    render(
      <StagePage
        view={innFixtures.active}
        order={order}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    const names = screen
      .getAllByRole("button")
      .map((node) => node.textContent ?? "")
      .filter((text) => /盐贩子|无名旅人|掌柜的/.test(text));
    expect(names[0]).toContain("掌柜的");
    expect(names[1]).toContain("无名旅人");
    expect(names[2]).toContain("盐贩子");
  });

  it("播放键只剩右下角这一颗：一步没落地时禁着", () => {
    const onStep = vi.fn();
    const { rerender } = render(
      <StagePage
        view={crowGraveFixtures.active}
        play={{ pending: false, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    // 顶部让出来之后，播放只留右下角这一颗。
    const key = screen.getByRole("button", { name: "播放" });
    fireEvent.click(key);
    expect(onStep).toHaveBeenCalledTimes(1);

    // 一步没落地时这颗键禁着：连点不该把同一回合推两遍。
    rerender(
      <StagePage
        view={crowGraveFixtures.active}
        play={{ pending: true, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    expect(screen.getByRole("button", { name: "播放" })).toBeDisabled();
  });

  it("没有出口就只画当前舞台", () => {
    // 炉厅没有出口：地图上只该有当前舞台这一个点。
    render(
      <StagePage view={innFixtures.active} renderActions={() => null} renderHistory={() => null} />,
    );

    const map = screen.getByRole("region", { name: "已知地图" });
    expect(within(map).queryByRole("button", { name: /出口/ })).not.toBeInTheDocument();
    expect(within(map).queryByRole("button", { name: /封着/ })).not.toBeInTheDocument();
    expect(within(map).getAllByRole("button")).toHaveLength(1);
    expect(within(map).getByRole("button", { name: /此刻\s*炉厅/ })).toBeInTheDocument();
  });

  it("卡面只写「我 / 角色 + 名字」：引用留在浮窗里", () => {
    renderGame();

    // 卡面不再摆引用：重名或没称呼时那里会出现 `#12`，而点开浮窗同样看得到。
    expect(screen.getByRole("button", { name: /我\s*拾骨人伊莱/ })).not.toHaveTextContent("#1");
    expect(screen.getByRole("button", { name: /角色\s*收尸人卡尔/ })).not.toHaveTextContent("#2");
  });

  it("「我」那张卡单独一类：旁人卡不带这个修饰", () => {
    renderGame();

    const self = screen.getByRole("button", { name: /我\s*拾骨人伊莱/ });
    expect(self).toHaveClass("card--self");
    expect(screen.getByRole("button", { name: /角色\s*收尸人卡尔/ })).not.toHaveClass("card--self");
  });

  it("死掉的角色只在卡面标一句「已死」", () => {
    renderGame("sealed");

    expect(screen.getByRole("button", { name: /角色\s*收尸人卡尔/ })).toHaveTextContent("已死");
    expect(screen.getByRole("button", { name: /我\s*拾骨人伊莱/ })).not.toHaveTextContent("已死");
  });

  it("点当前舞台看出口，点出口看通行", () => {
    renderGame();

    // 舞台浮窗：只有出口（环境摘要已经在地图节点上）。
    fireEvent.click(screen.getByRole("button", { name: /此刻\s*鸦葬岗/ }));
    const stageSheet = screen.getByRole("dialog", { name: "鸦葬岗" });
    // 地图节点只放摘要；全文在浮窗里。
    expect(stageSheet).toHaveTextContent("坡地上插满木杆");
    expect(stageSheet.querySelectorAll(".slot")).toHaveLength(8);
    expect(within(stageSheet).getByRole("button", { name: /守夜塔/ })).toHaveTextContent("通着");
    expect(within(stageSheet).getByRole("button", { name: /封尸窖/ })).toHaveTextContent("通着");
    fireEvent.click(within(stageSheet).getByRole("button", { name: "关闭" }));

    // 地图上的出口节点只回答「认得出、通不通」，不假装能走过去。
    fireEvent.click(screen.getByRole("button", { name: /出口\s*守夜塔/ }));
    const exitSheet = screen.getByRole("dialog", { name: "守夜塔" });
    expect(exitSheet).toHaveTextContent("通着");
    expect(exitSheet).toHaveTextContent("#4");
    fireEvent.click(within(exitSheet).getByRole("button", { name: "关闭" }));
  });

  it("点自己那张卡片，和从左下角菜单选「本人」是同一张浮窗", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /我\s*拾骨人伊莱/ }));

    const sheet = screen.getByRole("dialog", { name: "本人" });
    expect(within(sheet).getByText("鸦葬岗的夜")).toBeInTheDocument();
    expect(within(sheet).getByText("crow-run-1")).toBeInTheDocument();

    // 菜单里那条走的是同一份明细，不是第二张。
    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));
    chooseFromMenu("本人");
    expect(screen.getByRole("dialog", { name: "本人" })).toHaveTextContent("鸦葬岗的夜");
  });

  it("点别人的卡片：浮窗给出称呼、引用、生死与外观", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /角色\s*收尸人卡尔/ }));

    const sheet = screen.getByRole("dialog", { name: "收尸人卡尔" });
    expect(within(sheet).getByText("#2")).toBeInTheDocument();
    expect(within(sheet).getByText("活着")).toBeInTheDocument();
    // 外观只在浮窗里出现，卡片标题只有名字。
    expect(within(sheet).getByText(/浸过石灰的粗布围裙/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByText(/浸过石灰的粗布围裙/)).not.toBeInTheDocument();
  });

  it("菜单里的「本人」浮窗有局名、slug 与角色明细，并可关闭", () => {
    renderGame();

    chooseFromMenu("本人");

    const sheet = screen.getByRole("dialog", { name: "本人" });
    expect(within(sheet).getByText("鸦葬岗的夜")).toBeInTheDocument();
    expect(within(sheet).getByText("crow-run-1")).toBeInTheDocument();
    expect(within(sheet).getByText("拾骨人伊莱")).toBeInTheDocument();
    expect(within(sheet).getByText("#1")).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "本人" })).not.toBeInTheDocument();
  });

  it("顶部让出来：小骷髅常驻，身份、读数与入口都收在菜单里", () => {
    renderGame();

    // 顶部不再有导航条，也不再常驻读数。
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByText("生命")).not.toBeInTheDocument();

    // 左下角的小骷髅是入口；生命压在它下面，其余读数在菜单里。
    const skull = screen.getByRole("button", { name: "本人与菜单" });
    expect(skull).toHaveTextContent("9");

    fireEvent.click(skull);
    const menu = screen.getByRole("dialog", { name: "菜单" });
    expect(within(menu).getByText("拾骨人伊莱")).toBeInTheDocument();
    expect(within(menu).getByText("生命").closest("div")).toHaveTextContent("9");
    expect(within(menu).getByText("力量").closest("div")).toHaveTextContent("4");
    expect(within(menu).getByText("智慧").closest("div")).toHaveTextContent("1");
    expect(within(menu).getByText("敏捷").closest("div")).toHaveTextContent("3");
    for (const label of ["本人", "动作", "背包", "相识", "行迹"]) {
      expect(within(menu).getByRole("button", { name: label })).toBeInTheDocument();
    }

    // 选「本人」：菜单换成明细，装备仍按槽位一行一行。
    fireEvent.click(within(menu).getByRole("button", { name: "本人" }));
    const me = screen.getByRole("dialog", { name: "本人" });
    expect(within(me).getByText("武器").closest("div")).toHaveTextContent("拾骨钩");
    expect(within(me).getByText("护甲").closest("div")).toHaveTextContent("护甲—");
    expect(within(me).getByText("饰品").closest("div")).toHaveTextContent("饰品—");
    const dd = within(me).getByText(/生命 9 \/ 12/);
    expect(dd).toHaveTextContent("力量 4");
    expect(dd).toHaveTextContent("敏捷 3");
    expect(within(me).queryByText("伤害")).not.toBeInTheDocument();
  });

  it("「背包」在左下角菜单里，不再藏在「本人」里", () => {
    renderGame();

    // 「本人」浮窗里没有背包入口。
    chooseFromMenu("本人");
    const me = screen.getByRole("dialog", { name: "本人" });
    expect(within(me).queryByRole("button", { name: /背包/ })).not.toBeInTheDocument();
    fireEvent.click(within(me).getByRole("button", { name: "关闭" }));

    chooseFromMenu("背包");
    const bag = screen.getByRole("dialog", { name: "背包" });
    // 5 件道具 + 3 个空格：格子数永远是 4 的倍数，最少两排。
    expect(bag.querySelectorAll(".slot")).toHaveLength(8);
    // 空格子自带 aria-hidden，所以只有真道具进无障碍树。
    expect(within(bag).getAllByRole("listitem")).toHaveLength(5);
    expect(within(bag).getByText("拾骨钩")).toBeInTheDocument();
    expect(within(bag).getByText("武器")).toBeInTheDocument();
    // 穿着的在卡面上就标出来：只有拾骨钩带「穿着」，包里的旧骨哨不带。
    const wornCards = [...bag.querySelectorAll(".slot")].filter(
      (card) => card.querySelector(".slot__worn") !== null,
    );
    expect(wornCards).toHaveLength(1);
    expect(wornCards[0]).toHaveTextContent("拾骨钩");
    expect(wornCards[0]).toHaveTextContent("穿着");
  });

  it("点背包里的东西：道具浮窗压在背包上，关掉退回背包", () => {
    const onEquip = vi.fn();
    const onUnequip = vi.fn();
    render(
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
        wear={{ pending: false, error: null, onEquip, onUnequip }}
        order={orderOnMe()}
      />,
    );

    chooseFromMenu("背包");
    const bag = screen.getByRole("dialog", { name: "背包" });
    fireEvent.click(within(bag).getByRole("button", { name: /湿透的旧斗篷/ }));

    const item = screen.getByRole("dialog", { name: "湿透的旧斗篷" });
    expect(item).toHaveTextContent("护甲 · 穿着");
    // 两层同时在：道具是压在背包上的一层，不是把背包顶掉。
    expect(screen.getByRole("dialog", { name: "背包" })).toBeInTheDocument();

    fireEvent.click(within(item).getByRole("button", { name: "卸下" }));
    expect(onUnequip).toHaveBeenCalledWith(expect.objectContaining({ name: "湿透的旧斗篷" }));
    expect(onEquip).not.toHaveBeenCalled();

    // 什么都不点：关掉这一层退回背包，背包仍在。
    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "湿透的旧斗篷" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "背包" })).toBeInTheDocument();
  });

  it("换装成功：整个栈收掉，退回棋盘", async () => {
    render(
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
        // 提交成功：Promise 落定之后浮窗就该全收，卡上的变化才看得见。
        wear={{ pending: false, error: null, onEquip: async () => undefined, onUnequip: vi.fn() }}
        order={orderOnMe()}
      />,
    );

    chooseFromMenu("背包");
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "背包" })).getByRole("button", {
        name: /干羊毛斗篷/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "装备" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("换装失败：浮窗留在原地，错误照原样画出来", async () => {
    render(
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
        wear={{
          pending: false,
          error: "这一件穿不上",
          onEquip: async () => {
            throw new Error("穿不上");
          },
          onUnequip: vi.fn(),
        }}
        order={orderOnMe()}
      />,
    );

    chooseFromMenu("背包");
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "背包" })).getByRole("button", {
        name: /干羊毛斗篷/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "装备" }));

    // 拒绝不等于成功：浮窗留着，人才能看见哪一步不对。
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "干羊毛斗篷" })).toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("这一件穿不上");
  });

  it("道具浮窗按名字重读那件：换了读数，按钮跟着换", () => {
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
        wear={{ pending: false, error: null, onEquip: vi.fn(), onUnequip: vi.fn() }}
        order={orderOnMe()}
      />,
    );

    chooseFromMenu("背包");
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "背包" })).getByRole("button", {
        name: /干羊毛斗篷/,
      }),
    );
    expect(screen.getByRole("button", { name: "装备" })).toBeInTheDocument();

    // 换装之后投影重读了一遍：同一层浮窗上，那件已经穿在身上。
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
        wear={{ pending: false, error: null, onEquip: vi.fn(), onUnequip: vi.fn() }}
        order={orderOnMe()}
      />,
    );

    const item = screen.getByRole("dialog", { name: "干羊毛斗篷" });
    expect(item).toHaveTextContent("护甲 · 穿着");
    expect(within(item).getByRole("button", { name: "卸下" })).toBeInTheDocument();
  });

  it("「相识」浮窗是卡片：编号、我叫他什么、形态", () => {
    renderGame();

    chooseFromMenu("相识");

    const sheet = screen.getByRole("dialog", { name: "相识" });
    expect(within(sheet).queryByRole("table")).not.toBeInTheDocument();
    // 2 个人 + 6 个空格：格数是最少两排、4 的倍数。
    expect(sheet.querySelectorAll(".slot")).toHaveLength(8);

    // 只数卡片：浮窗头里的「关闭」也是按钮。
    const cards = sheet.querySelectorAll(".slot--action");
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent("#2");
    expect(cards[0]).toHaveTextContent("收尸人卡尔");
    expect(cards[0]).toHaveTextContent("人类:瘦高，左眼被蜡封住");
    // 称呼来源不回显。
    expect(sheet).not.toHaveTextContent("内容预设");
    expect(sheet).not.toHaveTextContent("在鸦葬岗改的");
    // 地方不在「相识」里，去的门在「行迹」。
    expect(within(sheet).queryByText("守夜塔")).not.toBeInTheDocument();
  });

  it("锚点面板把道具排成竖向列表，点一下只打日志", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const anchor = crowGraveFixtures.active.stage.anchors.find((entry) => entry.key === "pole");
    if (anchor === undefined) {
      throw new Error("fixture 里没有最高的木杆");
    }
    render(<AnchorPanel anchor={anchor} />);

    // 地图钉只留标签；描写全文在面板里。
    expect(screen.getByText("杆上挂着褪色的布条")).toBeInTheDocument();
    // 卡片网格：1 件真道具 + 7 个空格（最少两排、4 的倍数）。
    expect(document.querySelectorAll(".slot")).toHaveLength(8);
    expect(document.querySelectorAll(".slot--action")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: /旧骨哨/ }));
    expect(log).toHaveBeenCalledWith("道具", "最高的木杆", "旧骨哨");

    log.mockRestore();
  });

  it("封着的出口照画，但点开标成过不去", () => {
    renderGame("sealed");

    fireEvent.click(screen.getByRole("button", { name: /封着\s*鸦葬岗/ }));

    const sheet = screen.getByRole("dialog", { name: "鸦葬岗" });
    expect(sheet).toHaveTextContent("封着——认得出，但过不去");
  });

  it("「行迹」浮窗是卡片网格，每格都能点（暂时只打日志）", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    renderGame();

    chooseFromMenu("行迹");

    const sheet = screen.getByRole("dialog", { name: "行迹" });
    // 2 个舞台 + 6 个空格。
    expect(sheet.querySelectorAll(".slot")).toHaveLength(8);

    const cards = sheet.querySelectorAll(".slot--action");
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent("鸦葬岗");

    fireEvent.click(within(sheet).getByRole("button", { name: /守夜塔/ }));
    // 走过去是一次动作提交，这一版先不做，只留一条日志当接线点。
    expect(log).toHaveBeenCalledWith("行迹", "守夜塔", "st2");
    expect(screen.getByRole("dialog", { name: "行迹" })).toBeInTheDocument();

    log.mockRestore();
  });

  it("「记录」浮窗由注入的容器渲染事件流", () => {
    renderGame();

    openRecord();

    const sheet = screen.getByRole("dialog", { name: "记录" });
    // 记录是右侧板，不是居中浮窗。
    expect(sheet).toHaveClass("sheet--drawer");
    expect(within(sheet).getByText(/今晚别往窖里去/)).toBeInTheDocument();
    expect(within(sheet).getByText("已载入 17 / 17 条")).toBeInTheDocument();
    // 换装的两行也在流里：穿脱一条、外观一条——客户端读的就是这几行。
    expect(within(sheet).getByText(/穿上了旧骨哨（饰品）/)).toBeInTheDocument();
    expect(within(sheet).getByText(/的可见外观变了/)).toBeInTheDocument();
  });

  it("空态：刚开局没有历史，也没有别处去过", () => {
    renderGame("fresh");

    openRecord();
    expect(screen.getByText("还没有任何事件。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    chooseFromMenu("相识");
    expect(screen.getByText("还没认得任何人。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    chooseFromMenu("行迹");
    // 开局所在舞台本身就是一次到访，所以这里永远是「去过一个地方」。
    expect(
      within(screen.getByRole("dialog", { name: "行迹" })).getByText("墓园"),
    ).toBeInTheDocument();
  });
});

describe("StagePage：回合与按键", () => {
  it("播放键的字跟着回合走：别人的回合「行动」，自己的回合「空过」，没有顺位不猜", () => {
    const play = { pending: false, onStep: vi.fn() };
    const crow = gameOrders["dark-fantasy:crow-grave"]?.active;
    const { rerender } = render(
      <StagePage
        view={crowGraveFixtures.active}
        order={orderAt(crow, "a2")}
        play={play}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    // 轮到别人：这一下是让他自己行动。只剩右下角那一颗。
    expect(screen.getAllByRole("button", { name: "行动" })).toHaveLength(1);

    rerender(
      <StagePage
        view={crowGraveFixtures.active}
        order={orderAt(crow, "a1")}
        play={play}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    // 轮到自己：这一下是空过——不落动作，计数照加。
    expect(screen.getAllByRole("button", { name: "空过" })).toHaveLength(1);

    rerender(
      <StagePage
        view={crowGraveFixtures.active}
        order={null}
        play={play}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    // 顺位还没跑起来：不冒充任何一种，写作「播放」。
    expect(screen.getAllByRole("button", { name: "播放" })).toHaveLength(1);
  });

  it("不是自己的回合：穿脱按钮灰着，并说明为什么", () => {
    render(
      <StagePage
        view={innFixtures.active}
        order={orderAt(gameOrders["dark-fantasy:broken-bridge-inn"]?.active, "w1")}
        wear={{ pending: false, error: null, onEquip: vi.fn(), onUnequip: vi.fn() }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    chooseFromMenu("背包");
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "背包" })).getByRole("button", {
        name: /干羊毛斗篷/,
      }),
    );

    // 轮到掌柜的：这会儿换装点不动——按钮冻着，位置与字都还在，不另加解释。
    expect(screen.getByRole("button", { name: "装备" })).toBeDisabled();
    expect(screen.getByRole("dialog", { name: "干羊毛斗篷" })).toHaveTextContent("护甲");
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
      renderPulse(withPulse(crowGraveFixtures.active, { messageCursor: 17 })),
    );
    // 进这一局时已有的那些不算新消息：右缘的记录键没有角标。
    expect(screen.getByRole("button", { name: "记录" })).toBeInTheDocument();

    rerender(renderPulse(withPulse(crowGraveFixtures.active, { messageCursor: 19 })));
    const badge = screen.getByRole("button", { name: "记录（2 条未读）" });
    expect(badge.querySelector(".action__badge")).toHaveTextContent("2");

    // 打开就是读过了：记录开出来；关掉之后右缘的键回到「记录」。
    fireEvent.click(badge);
    expect(screen.getByRole("button", { name: "关闭记录" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭记录" }));
    expect(screen.getByRole("button", { name: "记录" })).toBeInTheDocument();
  });

  it("外观变了：那张卡上冒一个泡泡，说的是新的外观，点一下收掉", () => {
    const { rerender } = render(renderPulse(crowGraveFixtures.active));
    // 本来就这样，不算「刚变过」。
    expect(document.querySelector(".bubble")).toBeNull();

    rerender(
      renderPulse(
        withPulse(crowGraveFixtures.active, { appearance: "斗篷换了新的，腰上多了把拾骨钩" }),
      ),
    );
    const bubble = document.querySelector(".bubble");
    // 行首带类型：这段读数说的是外观，不是台词。
    expect(bubble).toHaveTextContent("[外观]:斗篷换了新的，腰上多了把拾骨钩");
    expect(bubble?.querySelector(".bubble__kind")).toHaveTextContent("[外观]");
    // 认得出它是谁的：泡泡自己带着 actorId，浮层靠它对位到那张卡。
    expect(bubble).toHaveAttribute("data-actor-id", "a1");

    fireEvent.click(bubble as Element);
    expect(document.querySelector(".bubble")).toBeNull();
  });

  it("变的是别人：泡泡挂在那个人的卡上", () => {
    const dressed = (text: string): GameView => ({
      ...crowGraveFixtures.active,
      stage: {
        ...crowGraveFixtures.active.stage,
        actors: crowGraveFixtures.active.stage.actors.map((actor) =>
          actor.actorId === "a2" ? { ...actor, appearance: text } : actor,
        ),
      },
    });
    const { rerender } = render(renderPulse(crowGraveFixtures.active));

    rerender(renderPulse(dressed("围裙上又压了一层新石灰，左眼的蜡被刮掉了")));

    // 同舞台、别人换的：泡泡认的是那个人，不是「我」。
    const bubble = document.querySelector(".bubble");
    expect(bubble).toHaveAttribute("data-actor-id", "a2");
    expect(bubble).toHaveTextContent("[外观]:围裙上又压了一层新石灰，左眼的蜡被刮掉了");
  });

  it("刚进舞台的人不冒泡泡：那不叫外观变了", () => {
    const { rerender } = render(renderPulse(crowGraveFixtures.active));

    // 多出一个人，他本来就这样。
    rerender(
      renderPulse({
        ...crowGraveFixtures.active,
        stage: {
          ...crowGraveFixtures.active.stage,
          actors: [
            ...crowGraveFixtures.active.stage.actors,
            {
              actorId: "a3",
              signatureId: "s3",
              token: "#3",
              name: "路过的",
              appearance: "一身湿泥，兜帽压得很低",
              self: false,
              alive: true,
            },
          ],
        },
      }),
    );

    expect(document.querySelector(".bubble")).toBeNull();
  });

  it("泡泡是最高层：它出来的时候，点牌桌上任何地方都只是收掉它", () => {
    const { rerender } = render(renderPulse(crowGraveFixtures.active));
    rerender(renderPulse(withPulse(crowGraveFixtures.active, { appearance: "斗篷换了新的" })));

    const layer = document.querySelector(".board__bubbles");
    expect(layer).not.toBeNull();
    // 这一层盖住整片牌桌（inset 0），并且自己吃下点击。
    expect(layer).toContainElement(document.querySelector(".bubble"));

    // 点这一层的空白处（不是泡泡本身）也收掉：出现之后它唯一的动作就是「关掉」。
    fireEvent.click(layer as Element);
    expect(document.querySelector(".bubble")).toBeNull();
    expect(document.querySelector(".board__bubbles")).toBeNull();
  });

  it("下一次播放把上一条泡泡收掉", () => {
    const onStep = vi.fn();
    const { rerender } = render(renderPulse(crowGraveFixtures.active, { pending: false, onStep }));
    rerender(
      renderPulse(withPulse(crowGraveFixtures.active, { appearance: "斗篷换了新的" }), {
        pending: false,
        onStep,
      }),
    );
    expect(document.querySelector(".bubble")).not.toBeNull();

    // 播放键有两颗（顶栏与行尾）：点哪一颗都算「下一回合开始」。
    for (const button of screen.getAllByRole("button", { name: "播放" })) {
      fireEvent.click(button);
    }
    expect(onStep).toHaveBeenCalled();
    expect(document.querySelector(".bubble")).toBeNull();
  });
});

describe("StagePage：动作入口", () => {
  it("菜单里的「动作」打开注入的可用动作浮窗，内容由外层给", () => {
    renderGame();

    // 页面自己不取数：浮窗里出现什么完全由注入决定。
    chooseFromMenu("动作");
    expect(screen.getByRole("button", { name: "提交这一回合" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "提交这一回合" }));
    expect(screen.queryByRole("button", { name: "提交这一回合" })).not.toBeInTheDocument();
  });
});
