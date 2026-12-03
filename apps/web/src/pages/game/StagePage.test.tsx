import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { EquipmentPreview, EquipmentSlots } from "../../features/games/useEquipmentPreview";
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

type SlotKey = NonNullable<GameView["viewer"]["items"][number]["wornSlot"]>["key"];

/**
 * 试穿一次的返回：把槽位映射翻成穿戴读数。
 *
 * 页面只消费这份返回值（读数、可用动作、`unchanged`），所以测试里照同一口径拼一份即可，
 * 不必连服务端。
 */
function previewFor(view: GameView, slots: EquipmentSlots): EquipmentPreview {
  const items = view.viewer.items.map((item) => {
    const slot = (Object.keys(slots) as SlotKey[]).find((key) => slots[key] === item.name);
    if (slot === undefined) {
      const { wornSlot: _dropped, ...rest } = item;
      return rest;
    }
    return { ...item, wornSlot: { key: slot, label: item.wearableSlot?.label ?? slot } };
  });
  return {
    items,
    stats: view.viewer.stats,
    finals: view.viewer.finals,
    actions: [],
    unchanged: view.viewer.equipmentSlots.every((slot) => {
      const worn = view.viewer.items.find((item) => item.wornSlot?.key === slot.key);
      return (worn?.name ?? undefined) === slots[slot.key];
    }),
  };
}

/** 换装的两个口：试穿只问预览，确认提交才落账。 */
function wearFor(view: GameView) {
  return {
    pending: false,
    error: null,
    onPreview: vi.fn(async (slots: EquipmentSlots) => previewFor(view, slots)),
    onApply: vi.fn(),
  };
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
 * 顶部不再常驻入口：入口都从左下角菜单面板打开的菜单里点。
 *
 * 菜单是选择器：选一项就把它换成那一项，所以选择之后下层不会还留着菜单。
 */
function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "菜单" }));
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

    // 手牌 = 主角 + 未装备道具；已装备的拾骨钩不在手牌里；在场角色不再进手牌。
    expect(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /拾骨钩/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /旧骨哨/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /半截蜡烛/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /锈铁扣/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /塔门钥匙/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /角色\s*收尸人卡尔/ })).not.toBeInTheDocument();

    // 左下面板是三行计数：默认不分类，全部（含主角）在第一行。
    expect(screen.getByRole("button", { name: /第 I 行，5 张/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /第 II 行，0 张/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /第 III 行，0 张/ })).toBeInTheDocument();

    // 局的信息仍不铺在主页上。
    expect(screen.queryByText("鸦葬岗的夜")).not.toBeInTheDocument();
    expect(screen.queryByText("crow-run-1")).not.toBeInTheDocument();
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

  it("卡面只写类别与名字；读数在角色详情里", () => {
    renderGame();

    // 手牌不摆引用与读数：卡面只留类别、名字（主角再多一个穿戴胶囊）。
    expect(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ })).not.toHaveTextContent("#1");
    expect(screen.getByRole("button", { name: /旧骨哨/ })).not.toHaveTextContent("#");
    expect(screen.getByRole("button", { name: /锈铁扣/ })).not.toHaveTextContent(/格挡|伤害/);
    // 已装备的拾骨钩不在手牌；点主角卡，角色详情的槽位里带着读数。
    expect(screen.queryByRole("button", { name: /拾骨钩/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    expect(within(detail).getByText("伤害 5")).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: /拾骨钩/ })).toHaveTextContent("卸下");
    // 点槽位是卸下，不再另开一层道具浮窗。
    expect(screen.queryByRole("dialog", { name: "拾骨钩" })).not.toBeInTheDocument();
  });

  it("「主角」卡保留独立语义：视觉与道具卡同一套", () => {
    renderGame();

    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    expect(self).toHaveClass("card--self");
    expect(self).toHaveTextContent("主角");
    expect(self.querySelector(".card__wear")).toHaveTextContent("穿戴 1");
    expect(self.querySelector(".card__wear")).toHaveClass("card__wear--on");
    expect(screen.getByRole("button", { name: /旧骨哨/ })).not.toHaveClass("card--self");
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

  it("角色详情只留角色明细；局信息在菜单里", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));

    const sheet = screen.getByRole("dialog", { name: "角色详情" });
    // 引用与外观留在角色详情里；局名、slug 这些宏观信息已经搬到菜单。
    expect(within(sheet).getByText("#1")).toBeInTheDocument();
    expect(within(sheet).queryByText("鸦葬岗的夜")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("crow-run-1")).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));

    const menu = openMenu();
    expect(within(menu).getByText("鸦葬岗的夜")).toBeInTheDocument();
    expect(within(menu).getByText("crow-run-1")).toBeInTheDocument();
    expect(within(menu).getByText("active")).toBeInTheDocument();
    expect(within(menu).getByText(/^v\d+/)).toBeInTheDocument();
  });

  it("点详情页旁边的地图：详情先关掉，地图的点击照常生效", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();

    // 点在面板外：pointerdown 先收详情，随后的 click 才落到地图节点上。
    const marker = screen.getByRole("button", { name: /此刻\s*鸦葬岗/ });
    fireEvent.pointerDown(marker);
    fireEvent.click(marker);

    expect(screen.queryByRole("dialog", { name: "角色详情" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "鸦葬岗" })).toBeInTheDocument();
  });

  it("点道具详情旁边的地图：道具详情先关掉", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /旧骨哨/ }));
    expect(screen.getByRole("dialog", { name: "旧骨哨" })).toBeInTheDocument();

    const marker = screen.getByRole("button", { name: /此刻\s*鸦葬岗/ });
    fireEvent.pointerDown(marker);
    fireEvent.click(marker);

    expect(screen.queryByRole("dialog", { name: "旧骨哨" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "鸦葬岗" })).toBeInTheDocument();
  });

  it("角色详情是同层大面板：手牌不被压住，照样点得开", () => {
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        order={orderOnMe()}
        wear={wearFor(innFixtures.active)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();

    // 侧板不是模态：底部手牌没被遮罩吃掉，未装备的那件仍然点得开。
    fireEvent.click(screen.getByRole("button", { name: /干羊毛斗篷/ }));
    expect(screen.getByRole("dialog", { name: "干羊毛斗篷" })).toBeInTheDocument();
  });

  it("手牌详情锁定上移：点第二张，第一张复位，详情换过去", () => {
    renderGame();

    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    fireEvent.click(self);
    expect(self).toHaveClass("hand-card--active");
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();

    // 角色详情不是模态：直接点手牌上的另一张，详情换成它，主角卡复位。
    const whistle = screen.getByRole("button", { name: /旧骨哨/ });
    fireEvent.click(whistle);
    expect(screen.queryByRole("dialog", { name: "角色详情" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "旧骨哨" })).toBeInTheDocument();
    expect(self).not.toHaveClass("hand-card--active");
    expect(whistle).toHaveClass("hand-card--active");

    // 再点第三张：上一张复位，这一张锁定；详情仍然只有一层。
    const candle = screen.getByRole("button", { name: /半截蜡烛/ });
    fireEvent.click(candle);
    expect(screen.getByRole("dialog", { name: "半截蜡烛" })).toBeInTheDocument();
    expect(whistle).not.toHaveClass("hand-card--active");
    expect(candle).toHaveClass("hand-card--active");

    // ESC 关掉手牌详情，锁定的上移也跟着复位。
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(candle).not.toHaveClass("hand-card--active");
  });

  it("角色详情按 ESC 关闭", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "角色详情" })).not.toBeInTheDocument();
  });

  it("顶部让出来：菜单面板常驻，入口与这一局的信息收在菜单里", () => {
    renderGame();

    // 顶部不再有导航条，也不再常驻读数。
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByText("生命")).not.toBeInTheDocument();

    // 左下面板：左边是菜单入口，右边是牌库三行。
    const panel = screen.getByRole("button", { name: "菜单" });
    expect(panel).toHaveTextContent("菜单");

    fireEvent.click(panel);
    const menu = screen.getByRole("dialog", { name: "菜单" });
    // 菜单只管入口与这一局的宏观信息：身份与生命不在这张菜单里。
    expect(within(menu).queryByText("拾骨人伊莱")).not.toBeInTheDocument();
    expect(within(menu).queryByText(/生命/)).not.toBeInTheDocument();
    expect(within(menu).queryByText("力量")).not.toBeInTheDocument();
    expect(within(menu).getByText("鸦葬岗的夜")).toBeInTheDocument();
    for (const label of ["动作", "相识", "行迹"]) {
      expect(within(menu).getByRole("button", { name: label })).toBeInTheDocument();
    }

    // 角色明细从手牌上的主角卡进；菜单关掉之后装备仍按槽位一行一行。
    fireEvent.click(within(menu).getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    const me = screen.getByRole("dialog", { name: "角色详情" });
    expect(within(me).getByText("武器").closest("div")).toHaveTextContent("拾骨钩");
    expect(within(me).getByText("护甲").closest("div")).toHaveTextContent("护甲—");
    expect(within(me).getByText("饰品").closest("div")).toHaveTextContent("饰品—");
    // 属性读数照服务端给的画：源属性 + 结算期读数；生命写成「当前 / 上限」，不单列「最大生命」。
    const stats = within(me).getByText("属性").closest("div");
    expect(stats).toHaveTextContent("生命 9 / 12");
    expect(stats).not.toHaveTextContent("最大生命");
    expect(stats).toHaveTextContent("力量 4");
    expect(stats).toHaveTextContent("敏捷 3");
    expect(stats).toHaveTextContent("伤害 9");
    expect(stats).toHaveTextContent("格挡 0");
  });

  it("左下四个竖排按钮：牌库入口打开牌库，三行直接切手牌", () => {
    renderGame();

    // 点行只切当前行，不打开牌库。
    fireEvent.click(screen.getByRole("button", { name: /第 II 行，0 张/ }));
    expect(screen.queryByRole("dialog", { name: "我的牌" })).not.toBeInTheDocument();
    expect(screen.getByText("这一行还没有牌")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /第 II 行，0 张/ })).toHaveClass(
      "menu-panel__row--active",
    );

    // 牌库入口是四个按钮里的第一个。
    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));

    const deck = screen.getByRole("dialog", { name: "我的牌" });
    // 主角也在牌里；三行容器空着也保留。
    expect(within(deck).getByRole("button", { name: /主角 拾骨人伊莱/ })).toBeInTheDocument();
    expect(within(deck).getByRole("button", { name: /饰品 旧骨哨/ })).toBeInTheDocument();
    // 已装备的拾骨钩不进牌库，也不带「穿着」标记。
    expect(within(deck).queryByRole("button", { name: /武器 拾骨钩/ })).not.toBeInTheDocument();
    expect(within(deck).queryByText("穿着")).not.toBeInTheDocument();
    expect(within(deck).getAllByText("拖动卡片到这里")).toHaveLength(2);
  });

  it("牌库里点主角卡：角色详情压在牌库上，关掉后回到牌库", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "我的牌" });
    fireEvent.click(within(deck).getByRole("button", { name: /主角 拾骨人伊莱/ }));

    // 不是切回主区域：牌库还在下面，角色详情是压在它上面的一层。
    expect(screen.getByRole("dialog", { name: "我的牌" })).toBeInTheDocument();
    const me = screen.getByRole("dialog", { name: "角色详情" });
    expect(me).toBeInTheDocument();

    // 关掉详情只退这一层，牌库还在；再关才是牌库。
    fireEvent.click(within(me).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "角色详情" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "我的牌" })).toBeInTheDocument();
  });

  it("牌库里点开的主角卡是只读快照：卸下换成看详情", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "我的牌" });
    fireEvent.click(within(deck).getByRole("button", { name: /主角 拾骨人伊莱/ }));
    const me = screen.getByRole("dialog", { name: "角色详情" });

    // 穿着的还是在：那一手从「卸下」换成「详情」。
    expect(within(me).queryByText("卸下")).not.toBeInTheDocument();
    const worn = within(me).getByRole("button", { name: /拾骨钩/ });
    expect(worn).toHaveTextContent("详情");
    // 立绘区那行提示说明这一层为什么不能穿。
    expect(within(me).getByText(/牌库里只看不换/)).toBeInTheDocument();

    // 点它就是这一件的详情，压在快照上；关掉回到快照，牌库还在后面。
    fireEvent.click(worn);
    const item = screen.getByRole("dialog", { name: "拾骨钩" });
    expect(document.querySelector(".item-detail--modal")).not.toBeNull();
    expect(within(item).queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "我的牌" })).toBeInTheDocument();
  });

  it("牌库里点道具：宽详情压在牌库上，未穿的不摆按钮", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "我的牌" });
    fireEvent.click(within(deck).getByRole("button", { name: /饰品 旧骨哨/ }));

    // 牌库上层用宽详情；未穿的只读——穿上仍从手牌拖进立绘区。
    const item = screen.getByRole("dialog", { name: "旧骨哨" });
    expect(item).toBeInTheDocument();
    expect(document.querySelector(".item-detail--modal")).not.toBeNull();
    expect(within(item).queryByRole("button", { name: "穿上" })).not.toBeInTheDocument();
    expect(within(item).queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "我的牌" })).toBeInTheDocument();

    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "我的牌" })).toBeInTheDocument();
  });

  it("点已装备的道具只是试穿：读数进草稿，确认提交才落账", async () => {
    const wear = wearFor(innFixtures.active);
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
        wear={wear}
        order={orderOnMe()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    const worn = within(detail).getByRole("button", { name: /湿透的旧斗篷/ });
    expect(worn).toHaveTextContent("卸下");

    fireEvent.click(worn);
    // 只问预览：整份布局里那一格空出来，别的槽照旧。
    expect(wear.onPreview).toHaveBeenCalledWith({ accessory: "灰羊毛围巾" });
    expect(wear.onApply).not.toHaveBeenCalled();
    // 卸下不关角色详情，也不开道具浮窗；详情里写明「关掉这一层即放弃」。
    expect(await screen.findByText("试穿中")).toBeInTheDocument();
    expect(screen.getByText("关掉这一层即放弃")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "湿透的旧斗篷" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();

    // 提交键在右下角那颗圆键上：有草稿时它就是「提交」。
    fireEvent.click(screen.getByRole("button", { name: /提交/ }));
    expect(wear.onApply).toHaveBeenCalledWith({ accessory: "灰羊毛围巾" });
  });

  it("卸下的卡落在手牌行尾时，把它滚进可视区", async () => {
    const original = Element.prototype.scrollIntoView;
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    try {
      render(
        <StagePage
          view={innFixtures.active}
          renderActions={() => null}
          renderHistory={() => null}
          wear={wearFor(innFixtures.active)}
          order={orderOnMe()}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
          name: /湿透的旧斗篷/,
        }),
      );

      await screen.findByText("试穿中");
      expect(spy).toHaveBeenCalled();
      expect(document.querySelector('[data-hand-card="湿透的旧斗篷"]')?.scrollIntoView).toBe(spy);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("提交键不算「面板外面」：按下它先不关角色详情，照常提交", async () => {
    const wear = wearFor(innFixtures.active);
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        wear={wear}
        order={orderOnMe()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
        name: /湿透的旧斗篷/,
      }),
    );
    const commit = await screen.findByRole("button", { name: /提交/ });

    // 真实鼠标先 pointerdown 再 click：不能被当成「点到了面板外面」。
    fireEvent.pointerDown(commit);
    fireEvent.click(commit);

    await waitFor(() => {
      expect(wear.onApply).toHaveBeenCalledWith({ accessory: "灰羊毛围巾" });
    });
    expect(wear.onPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();
  });

  it("属性读数在试穿时读预览那一份，并标出增减", async () => {
    const wear = {
      pending: false,
      error: null,
      // 服务端算出来的预览值：这里直接给一组明显不同的数字，验证页面不自己换算。
      onPreview: vi.fn(async () => ({
        items: innFixtures.active.viewer.items,
        stats: innFixtures.active.viewer.stats,
        finals: [
          { key: "damage", label: "伤害", value: 3 },
          { key: "block", label: "格挡", value: 99 },
        ],
        actions: [],
        unchanged: false,
      })),
      onApply: vi.fn(),
    };
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        wear={wear}
        order={orderOnMe()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
        name: /湿透的旧斗篷/,
      }),
    );

    await screen.findByText("试穿中");
    const panel = screen.getByRole("dialog", { name: "角色详情" });
    const row = within(panel).getByText("属性").closest("div");
    // 页面照预览给的数字画，并标出与当前值的差。
    expect(row).toHaveTextContent("格挡 99+98");
    expect(row).toHaveTextContent("伤害 3-7");
  });

  it("有草稿时圆键变成提交键；关掉角色详情就是放弃", async () => {
    const onStep = vi.fn();
    const wear = wearFor(innFixtures.active);
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        play={{ pending: false, onStep }}
        wear={wear}
        order={orderOnMe()}
      />,
    );

    // 没有草稿：圆键还是「空过」。
    expect(screen.getByRole("button", { name: /空过/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
        name: /湿透的旧斗篷/,
      }),
    );
    // 有草稿：圆键换字换符号，播放那一路不再接活。
    const commit = await screen.findByRole("button", { name: /提交/ });
    expect(commit).toHaveTextContent("✓");
    expect(commit).toHaveTextContent("护甲 卸下");
    expect(screen.queryByRole("button", { name: /空过/ })).not.toBeInTheDocument();

    // 关掉角色详情就是放弃：不落账，圆键回到播放键。
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
        name: "关闭",
      }),
    );
    expect(wear.onApply).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: /空过/ })).toBeInTheDocument();
    expect(screen.queryByText("试穿中")).not.toBeInTheDocument();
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
        wear={wearFor(innFixtures.active)}
        order={orderOnMe()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /干羊毛斗篷/ }));
    expect(screen.getByRole("dialog", { name: "干羊毛斗篷" })).toHaveTextContent("护甲");
    expect(screen.queryByRole("button", { name: "装备" })).not.toBeInTheDocument();

    // 投影重读了一遍：同一层详情上，那件已经穿在身上；穿脱不在详情里做。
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
        wear={wearFor(innFixtures.active)}
        order={orderOnMe()}
      />,
    );

    const item = screen.getByRole("dialog", { name: "干羊毛斗篷" });
    expect(item).toHaveTextContent("护甲 · 穿着");
    expect(within(item).queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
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
    // 轮到别人：这一下是让他自己行动，键铺冷蓝。只剩右下角那一颗。
    const next = screen.getByRole("button", { name: "行动" });
    expect(next).toHaveClass("play-fab--next");

    rerender(
      <StagePage
        view={crowGraveFixtures.active}
        order={orderAt(crow, "a1")}
        play={play}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    // 轮到自己：这一下是空过——不落动作，计数照加；键换成暖金。
    const mine = screen.getByRole("button", { name: "空过" });
    expect(mine).toHaveClass("play-fab--mine");
    expect(mine).not.toHaveClass("play-fab--next");

    rerender(
      <StagePage
        view={crowGraveFixtures.active}
        order={null}
        play={play}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    // 顺位还没跑起来：不冒充任何一种，写作「播放」，用中性灰。
    expect(screen.getByRole("button", { name: "播放" })).toHaveClass("play-fab--idle");
  });

  it("点播放键有按下反馈：每点一下冒一圈涟漪", () => {
    const onStep = vi.fn();
    render(
      <StagePage
        view={crowGraveFixtures.active}
        play={{ pending: false, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    const key = screen.getByRole("button", { name: "播放" });
    expect(document.querySelector(".play-fab__ripple")).toBeNull();
    fireEvent.click(key);
    expect(document.querySelector(".play-fab__ripple")).not.toBeNull();
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it("不是自己的回合：角色详情只读，点已装备件不试穿", async () => {
    const wear = wearFor(innFixtures.active);
    render(
      <StagePage
        view={innFixtures.active}
        order={orderAt(gameOrders["dark-fantasy:broken-bridge-inn"]?.active, "w1")}
        wear={wear}
        play={{ pending: false, onStep: vi.fn() }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    const worn = within(detail).getByRole("button", { name: /湿透的旧斗篷/ });
    // 不在自己的回合：装备操作全部冻结，拖拽区也写着等自己的回合。
    expect(worn).toBeDisabled();
    expect(screen.getByText("还没轮到你：换装等自己的回合")).toBeInTheDocument();
    fireEvent.click(worn);
    expect(wear.onPreview).not.toHaveBeenCalled();
    // 圆键还是播放键那一档，不会变成提交。
    expect(screen.getByRole("button", { name: /行动|空过|播放/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /提交/ })).not.toBeInTheDocument();
  });

  it("回合被推过去：草稿跟着消失，圆键回到播放键", async () => {
    const play = { pending: false, onStep: vi.fn() };
    const { rerender } = render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        wear={wearFor(innFixtures.active)}
        play={play}
        order={orderOnMe()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
        name: /湿透的旧斗篷/,
      }),
    );
    expect(await screen.findByText("试穿中")).toBeInTheDocument();

    rerender(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        wear={wearFor(innFixtures.active)}
        play={play}
        order={orderAt(gameOrders["dark-fantasy:broken-bridge-inn"]?.active, "w1")}
      />,
    );

    expect(screen.queryByText("试穿中")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /提交/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /行动|空过|播放/ })).toBeInTheDocument();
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

  it("外观变了先不冒泡泡：机制留在 hook 里，页面不触发", () => {
    const { rerender } = render(renderPulse(crowGraveFixtures.active));
    expect(document.querySelector(".bubble")).toBeNull();

    rerender(
      renderPulse(
        withPulse(crowGraveFixtures.active, { appearance: "斗篷换了新的，腰上多了把拾骨钩" }),
      ),
    );

    // 触发开关暂时关着；hook、浮层和收掉逻辑都还在，只是不再自动弹。
    expect(document.querySelector(".bubble")).toBeNull();
    expect(document.querySelector(".board__bubbles")).toBeNull();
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
