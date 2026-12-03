import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameView } from "../../features/games/useGameView";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { crowGraveFixtures, crowGraveHistory, gameOrders } from "../../mock/fixtures/game";
import HistoryDrawer from "./HistoryDrawer";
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

describe("StagePage", () => {
  it("主页是两排卡片：舞台与它的锚点、在场角色", () => {
    renderGame();

    // 第一排：舞台本身 + 锚点。出口不占卡片，只写在舞台卡的底注上。
    const stageCard = screen.getByRole("button", { name: /舞台\s*鸦葬岗/ });
    // 卡面只报出口数（锚点数不显示），并且加大加亮。
    expect(stageCard).toHaveTextContent("出口 2");
    expect(stageCard).not.toHaveTextContent("锚点 2");
    expect(stageCard.querySelector(".card__count")).toHaveTextContent("出口 2");

    // 锚点卡面只有描写与「道具 n」，具体名字点开浮窗才看。
    const anchorCard = screen.getByRole("button", { name: /锚点\s*最高的木杆/ });
    // 锚点比舞台卡小一号（同一个 7/10 比例），所以两者在视觉上分得开。
    expect(anchorCard).toHaveClass("card--anchor");
    expect(stageCard).toHaveClass("card");
    expect(stageCard).not.toHaveClass("card--anchor");
    expect(anchorCard).toHaveTextContent("杆上挂着褪色的布条");
    expect(anchorCard.querySelector(".card__count")).toHaveTextContent("道具 1");
    expect(anchorCard).not.toHaveTextContent("旧骨哨");
    expect(screen.getByRole("button", { name: /锚点\s*新挖的坑/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /出口\s*守夜塔/ })).not.toBeInTheDocument();

    // 第二排：在场角色，自己在卡片上标成「我」。
    expect(screen.getByRole("button", { name: /我\s*拾骨人伊莱/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /角色\s*收尸人卡尔/ })).toBeInTheDocument();

    // 舞台卡面上带环境摘要（全文在浮窗里）；局的信息仍不铺在主页上。
    expect(stageCard).toHaveTextContent("坡地上插满木杆");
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

  it("播放键有两个位置，走的是同一条路", () => {
    const onStep = vi.fn();
    const { rerender } = render(
      <StagePage
        view={crowGraveFixtures.active}
        play={{ pending: false, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    // 顶栏一颗、右下角一颗：同一颗键的两个位置，点哪个都推一步。
    const keys = screen.getAllByRole("button", { name: "播放" });
    expect(keys).toHaveLength(2);
    fireEvent.click(keys[0] as HTMLElement);
    fireEvent.click(keys[1] as HTMLElement);
    expect(onStep).toHaveBeenCalledTimes(2);

    // 一步没落地时两颗一起禁：连点不该把同一回合推两遍。
    rerender(
      <StagePage
        view={crowGraveFixtures.active}
        play={{ pending: true, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    for (const key of screen.getAllByRole("button", { name: "播放" })) {
      expect(key).toBeDisabled();
    }
  });

  it("没有出口、没有道具就不报数，卡面只留名字", () => {
    // 炉厅没有出口，三个锚点也都不承载道具：这两种「零」不该各占一行。
    render(
      <StagePage view={innFixtures.active} renderActions={() => null} renderHistory={() => null} />,
    );

    const stageCard = screen.getByRole("button", { name: /舞台\s*炉厅/ });
    expect(stageCard).not.toHaveTextContent("出口");
    expect(stageCard.querySelector(".card__count")).toBeNull();

    const anchorCard = screen.getByRole("button", { name: /锚点\s*炉膛/ });
    expect(anchorCard).not.toHaveTextContent("空的");
    expect(anchorCard.querySelector(".card__count")).toBeNull();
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
    // 锚点卡也不会被认成自己。
    expect(screen.getByRole("button", { name: /锚点\s*最高的木杆/ })).not.toHaveClass("card--self");
  });

  it("死掉的角色只在卡面标一句「已死」", () => {
    renderGame("sealed");

    expect(screen.getByRole("button", { name: /角色\s*收尸人卡尔/ })).toHaveTextContent("已死");
    expect(screen.getByRole("button", { name: /我\s*拾骨人伊莱/ })).not.toHaveTextContent("已死");
  });

  it("点舞台卡片看环境与出口，点锚点看承载", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    renderGame();

    // 舞台浮窗：只有出口（环境摘要已经在卡面上）。
    fireEvent.click(screen.getByRole("button", { name: /舞台\s*鸦葬岗/ }));
    const stageSheet = screen.getByRole("dialog", { name: "鸦葬岗" });
    expect(stageSheet).not.toHaveTextContent("坡地上插满木杆");
    // 出口与道具、舞台一样是卡片：2 扇门 + 6 个空格。
    expect(stageSheet.querySelectorAll(".slot")).toHaveLength(8);
    expect(within(stageSheet).getByRole("button", { name: /守夜塔/ })).toHaveTextContent("通着");
    expect(within(stageSheet).getByRole("button", { name: /封尸窖/ })).toHaveTextContent("通着");

    fireEvent.click(within(stageSheet).getByRole("button", { name: /守夜塔/ }));
    expect(log).toHaveBeenCalledWith("出口", "鸦葬岗", "守夜塔");
    expect(screen.getByRole("dialog", { name: "鸦葬岗" })).toBeInTheDocument();
    fireEvent.click(within(stageSheet).getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByRole("button", { name: /锚点\s*最高的木杆/ }));
    const anchorSheet = screen.getByRole("dialog", { name: "最高的木杆" });
    // 陈列道具与背包同一种卡片：1 件 + 7 个空格。
    expect(anchorSheet.querySelectorAll(".slot")).toHaveLength(8);
    expect(within(anchorSheet).getByRole("button", { name: /旧骨哨/ })).toBeInTheDocument();
    // 描写已经在卡面上，浮窗里不重复。
    expect(anchorSheet).not.toHaveTextContent("杆上挂着褪色的布条");

    log.mockRestore();
  });

  it("点自己那张卡片，与点顶部「本人」是同一张浮窗", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /我\s*拾骨人伊莱/ }));

    const sheet = screen.getByRole("dialog", { name: "本人" });
    expect(within(sheet).getByText("鸦葬岗的夜")).toBeInTheDocument();
    expect(within(sheet).getByText("crow-run-1")).toBeInTheDocument();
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

  it("顶部「本人」浮窗里有局名、slug 与角色明细，并可关闭", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "本人" }));

    const sheet = screen.getByRole("dialog", { name: "本人" });
    expect(within(sheet).getByText("鸦葬岗的夜")).toBeInTheDocument();
    expect(within(sheet).getByText("crow-run-1")).toBeInTheDocument();
    expect(within(sheet).getByText("拾骨人伊莱")).toBeInTheDocument();
    expect(within(sheet).getByText("#1")).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "本人" })).not.toBeInTheDocument();
  });

  it("顶部常驻头像与读数：头像开「本人」，读数不点也看得见", () => {
    renderGame();

    // 头像是「本人」的入口，名字靠 aria-label，不靠图形。
    const avatar = screen.getByRole("button", { name: "本人" });
    expect(avatar).toHaveTextContent("拾");

    // 生命与三项源属性都直接摆在条上，不用先开浮窗。
    const bar = screen.getByRole("navigation");
    expect(within(bar).getByText("生命").closest("div")).toHaveTextContent("9");
    expect(within(bar).getByText("力量").closest("div")).toHaveTextContent("4");
    expect(within(bar).getByText("智慧").closest("div")).toHaveTextContent("1");
    expect(within(bar).getByText("敏捷").closest("div")).toHaveTextContent("3");

    fireEvent.click(avatar);
    const me = screen.getByRole("dialog", { name: "本人" });
    // 装备按槽位一行一行：三行固定，空槽写破折号；只读，穿脱都在背包里做。
    expect(within(me).getByText("武器").closest("div")).toHaveTextContent("拾骨钩");
    expect(within(me).getByText("护甲").closest("div")).toHaveTextContent("护甲—");
    expect(within(me).getByText("饰品").closest("div")).toHaveTextContent("饰品—");
    // 明细里把读数压成一行（顶部条上已经有一份），含上限。
    const dd = within(me).getByText(/生命 9 \/ 12/);
    expect(dd).toHaveTextContent("力量 4");
    expect(dd).toHaveTextContent("敏捷 3");
    expect(within(me).queryByText("伤害")).not.toBeInTheDocument();
  });

  it("「背包」在顶部按钮组里，不再藏在「本人」里", () => {
    renderGame();

    // 「本人」浮窗里没有背包入口。
    fireEvent.click(screen.getByRole("button", { name: "本人" }));
    const me = screen.getByRole("dialog", { name: "本人" });
    expect(within(me).queryByRole("button", { name: /背包/ })).not.toBeInTheDocument();
    fireEvent.click(within(me).getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByRole("button", { name: "背包" }));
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

    fireEvent.click(screen.getByRole("button", { name: "背包" }));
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

    fireEvent.click(screen.getByRole("button", { name: "背包" }));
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

    fireEvent.click(screen.getByRole("button", { name: "背包" }));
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

    fireEvent.click(screen.getByRole("button", { name: "背包" }));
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

    fireEvent.click(screen.getByRole("button", { name: "相识" }));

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

  it("锚点浮窗把道具排成竖向列表，点一下只打日志", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /锚点\s*最高的木杆/ }));

    const sheet = screen.getByRole("dialog", { name: "最高的木杆" });
    // 卡片网格：1 件真道具 + 7 个空格（最少两排、4 的倍数）。
    expect(sheet.querySelectorAll(".slot")).toHaveLength(8);
    expect(sheet.querySelectorAll(".slot--action")).toHaveLength(1);

    fireEvent.click(within(sheet).getByRole("button", { name: /旧骨哨/ }));
    expect(log).toHaveBeenCalledWith("道具", "最高的木杆", "旧骨哨");
    // 不跳转、不关窗：这一版还没有动作入口。
    expect(screen.getByRole("dialog", { name: "最高的木杆" })).toBeInTheDocument();

    log.mockRestore();
  });

  it("封着的出口照列，但标成过不去", () => {
    renderGame("sealed");

    fireEvent.click(screen.getByRole("button", { name: /舞台\s*封尸窖/ }));

    const sheet = screen.getByRole("dialog", { name: "封尸窖" });
    const exit = within(sheet).getByRole("button", { name: /鸦葬岗/ });
    expect(exit).toHaveTextContent("封着");
    expect(exit).toHaveTextContent("过不去");
  });

  it("「行迹」浮窗是卡片网格，每格都能点（暂时只打日志）", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "行迹" }));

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

    fireEvent.click(screen.getByRole("button", { name: "记录" }));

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

    fireEvent.click(screen.getByRole("button", { name: "记录" }));
    expect(screen.getByText("还没有任何事件。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByRole("button", { name: "相识" }));
    expect(screen.getByText("还没认得任何人。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByRole("button", { name: "行迹" }));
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
    // 轮到别人：这一下是让他自己行动。顶栏一颗、行尾一颗，同一颗键。
    expect(screen.getAllByRole("button", { name: "行动" })).toHaveLength(2);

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
    expect(screen.getAllByRole("button", { name: "空过" })).toHaveLength(2);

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
    expect(screen.getAllByRole("button", { name: "播放" })).toHaveLength(2);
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

    fireEvent.click(screen.getByRole("button", { name: "背包" }));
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
    // 进这一局时已有的那些不算新消息。
    expect(screen.getByRole("button", { name: "记录" })).toBeInTheDocument();

    rerender(renderPulse(withPulse(crowGraveFixtures.active, { messageCursor: 19 })));
    const badge = screen.getByRole("button", { name: "记录（2 条未读）" });
    expect(badge.querySelector(".action__badge")).toHaveTextContent("2");

    // 打开就是读过了：数字消失，记录也开出来了。
    fireEvent.click(badge);
    expect(screen.getByRole("button", { name: "记录" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "关闭记录" })).toBeInTheDocument();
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
  it("顶部「动作」打开注入的可用动作浮窗，内容由外层给", () => {
    renderGame();

    // 页面自己不取数：浮窗里出现什么完全由注入决定。
    fireEvent.click(screen.getByRole("button", { name: "动作" }));
    expect(screen.getByRole("button", { name: "提交这一回合" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "提交这一回合" }));
    expect(screen.queryByRole("button", { name: "提交这一回合" })).not.toBeInTheDocument();
  });
});
