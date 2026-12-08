import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameView } from "../../features/games/useGameView";
import { setDebugDetails } from "../../features/settings/useDebugDetails";
import { EMPTY_DRAFT } from "../../features/turns/turnDraft";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { gameOrders } from "../../mock/fixtures/game";
import { gameViewFixtures, gameViewHistory } from "../../test/gameViews";
import { draftWith } from "../../test/turnDrafts";
import HistoryDrawer from "./HistoryDrawer";
import AnchorPanel from "./panels/AnchorPanel";
import StagePage from "./StagePage";
import { layoutStage, passageSlotAt } from "./stage/stageView";

/** 把一条顺位拨到某个人手上。 */
function orderAt(order: ActionOrder | null | undefined, actorId: string): ActionOrder {
  if (order === null || order === undefined) {
    throw new Error("fixture 里没有这条顺位");
  }
  const at = order.slots.find((slot) => slot.actorId === actorId);
  return {
    ...order,
    nextActors:
      at === undefined
        ? []
        : [
            {
              actorId: at.actorId,
              actorName: at.actorName,
              control: at.control,
              alive: at.alive,
              laneId: at.laneId,
            },
          ],
  };
}

/** 一份多车道的名单：每条车道一个舞台的头一个人，`laneId` 就是舞台 id。 */
function orderWithLanes(
  order: ActionOrder | null | undefined,
  heads: readonly { actorId: string; laneId: string }[],
): ActionOrder {
  if (order === null || order === undefined) {
    throw new Error("fixture 里没有这条顺位");
  }
  return {
    ...order,
    strategy: "lanes",
    // 槽位与名单同源：名字表、进度表读的是这两份，不能一个有一个没有。
    slots: heads.map((head) => ({
      actorId: head.actorId,
      actorName: head.actorId,
      agility: 5,
      laneId: head.laneId,
      control: "agent" as const,
      alive: true,
      acted: false,
      empty: false,
    })),
    nextActors: heads.map((head) => ({
      actorId: head.actorId,
      actorName: head.actorId,
      control: "agent" as const,
      alive: true,
      laneId: head.laneId,
    })),
    worldPending: false,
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

/** 与 `gameViewFixtures` 同一套 id 的一条轮到我的顺位。 */
function orderOnMeInView(): ActionOrder {
  return orderAt(gameOrders["dark-fantasy:crow-grave"]?.graveyard, "a1");
}

/** 换装：一次点击一次真实提交；落账之后这一身还等着「更新外观」。 */
function equipmentFor(overrides: { allowed?: { equip: boolean; unequip: boolean } } = {}) {
  return {
    pending: false,
    error: null,
    // 能力门读引擎那份清单：这两个角色的内容都声明了换装。
    allowed: overrides.allowed ?? { equip: true, unequip: true },
    onEquip: vi.fn(),
    onUnequip: vi.fn(),
    onDismissError: vi.fn(),
  };
}

type GameProps = Parameters<typeof StagePage>[0];

function renderGame(
  state: keyof typeof gameViewFixtures = "active",
  {
    draft,
    planMove,
    addCognition,
    play,
    order,
  }: Pick<GameProps, "draft" | "planMove" | "addCognition" | "play" | "order"> = {},
) {
  // 不套 Router：这一页不该依赖路由（没有返回入口之类的导航）。
  return render(
    <StagePage
      view={gameViewFixtures[state]}
      renderActions={({ onClose }) => (
        <button type="button" onClick={onClose}>
          提交这一回合
        </button>
      )}
      draft={draft}
      planMove={planMove}
      addCognition={addCognition}
      play={play}
      order={order}
      renderHistory={({ onClose }) => (
        <HistoryDrawer
          onClose={onClose}
          history={{
            items: gameViewHistory[state],
            total: gameViewHistory[state].length,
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
 * 顶部不再常驻入口：入口都从左缘那条「菜单」窄键打开的菜单里点。
 *
 * 菜单是选择器：选一项就把它换成那一项，所以选择之后下层不会还留着菜单。
 */
function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "菜单" }));
  return screen.getByRole("dialog", { name: "菜单" });
}

function chooseFromMenu(name: string | RegExp) {
  const menu = openMenu();
  // 每项都带一句说明：按开头的标签匹配，注释不参与定位。
  fireEvent.click(
    within(menu).getByRole("button", {
      name: typeof name === "string" ? new RegExp(`^${name}`) : name,
    }),
  );
}

/** 世界地图是画布右上角那颗键切出来的第二张画布。 */
function openMap() {
  fireEvent.click(screen.getByRole("button", { name: "世界地图" }));
  return screen.getByRole("region", { name: "已知地图" });
}

/** 右侧边缘那条窄键：记录不进菜单，和左缘的「菜单」是同一对。 */
function openRecord() {
  fireEvent.click(screen.getByRole("button", { name: /^记录/ }));
}

// 调试开关是浏览器本地偏好：一个用例关掉它，不该漏到下一个。
afterEach(() => {
  setDebugDetails(true);
});

/**
 * 手牌上的那张：画布上的锚点也可能放着同名的一件，所以只在手牌带里找。
 */
function handCard(name: RegExp): HTMLElement {
  const hand = document.querySelector(".board__seats");
  if (hand === null) {
    throw new Error("找不到手牌带");
  }
  return within(hand as HTMLElement).getByRole("button", { name });
}

describe("StagePage", () => {
  it("主页是一张已知地图：当前舞台 + 出口 + 在场手牌", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    // 舞台在画布上只是一颗珠子：名字而已，环境全文折进点开的舞台浮窗。
    expect(within(canvas).getByRole("button", { name: /舞台\s*鸦葬岗/ })).toHaveTextContent(
      "鸦葬岗",
    );
    expect(canvas).not.toHaveTextContent("坡地上插满木杆");
    // 锚点也在画布上：种类、名字与「上面有几件」，明细在浮窗里。
    expect(within(canvas).getByRole("button", { name: /交互点\s*最高的木杆/ })).toBeInTheDocument();
    expect(within(canvas).getByRole("button", { name: /交互点\s*新挖的坑/ })).toBeInTheDocument();

    // 在场的人都画在画布上，卡面同一套读法：自己多一个「穿戴 n」。
    expect(canvas.querySelectorAll(".actor-card")).toHaveLength(2);
    expect(within(canvas).getByRole("button", { name: /主角\s*拾骨人伊莱/ })).toBeInTheDocument();
    expect(within(canvas).getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ })).toBeInTheDocument();
    // 已知地图不在这张画布上：这张画的是这一间屋子，路在菜单里的「世界」。
    expect(canvas.querySelectorAll(".map-marker, .map-edge")).toHaveLength(0);

    // 手牌只有我的道具：主角不在牌里，已装备的拾骨钩也不在。
    expect(screen.queryByRole("button", { name: /拾骨钩/ })).not.toBeInTheDocument();
    expect(handCard(/旧骨哨/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /半截蜡烛/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /锈铁扣/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /塔门钥匙/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /角色\s*收尸人卡尔/ })).not.toBeInTheDocument();

    // 左下面板是三行计数：默认不分类，四件道具都在第一行。
    expect(screen.getByRole("button", { name: /第 I 行，4 张/ })).toBeInTheDocument();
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
        view={gameViewFixtures.active}
        play={{ pending: false, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    // 顶部让出来之后，播放只留右下角这一颗；没有顺位时一下直推。
    const key = screen.getByRole("button", { name: "顺位没跑起来" });
    fireEvent.click(key);
    expect(onStep).toHaveBeenCalledTimes(1);

    // 一步没落地时这颗键禁着：连点不该把同一回合推两遍。
    rerender(
      <StagePage
        view={gameViewFixtures.active}
        play={{ pending: true, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    expect(screen.getByRole("button", { name: "顺位没跑起来" })).toBeDisabled();
  });

  it("地图只画已知的地方：没走过、也没有路的地方不出现", () => {
    // 只到过炉厅、一条路都不知道：地图上只该剩当前舞台。
    const onlyRoom = {
      ...innFixtures.active,
      stage: { ...innFixtures.active.stage, exits: [], sealedExits: [] },
      knownWorld: {
        places: innFixtures.active.knownWorld.places.slice(0, 1),
        passages: [],
      },
    };
    render(<StagePage view={onlyRoom} renderActions={() => null} renderHistory={() => null} />);

    const map = openMap();
    expect(within(map).queryByRole("button", { name: /通路/ })).not.toBeInTheDocument();
    expect(within(map).queryByRole("button", { name: /封着/ })).not.toBeInTheDocument();
    expect(within(map).getAllByRole("button")).toHaveLength(1);
    expect(within(map).getByRole("button", { name: /此刻\s*炉厅/ })).toBeInTheDocument();
  });

  it("卡面只写类别与名字；读数在角色详情里", () => {
    renderGame();

    // 手牌不摆引用与读数：卡面只留类别、名字（主角再多一个穿戴胶囊）。
    expect(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ })).not.toHaveTextContent("#1");
    expect(handCard(/旧骨哨/)).not.toHaveTextContent("#");
    expect(screen.getByRole("button", { name: /锈铁扣/ })).not.toHaveTextContent(/格挡|伤害/);
    // 已装备的拾骨钩不在手牌；点主角卡，角色详情把它摆成一排小卡，读数就在卡面上。
    expect(screen.queryByRole("button", { name: /拾骨钩/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    const weapon = detail.querySelector('[data-worn-slot="weapon"]');
    expect(weapon).toHaveTextContent("武器");
    expect(weapon).toHaveTextContent("拾骨钩");
    expect(weapon).toHaveTextContent("伤害 5");
    // 空槽留一张虚线空卡：槽位有几个是引擎说的，不随穿戴数量缩。
    expect(detail.querySelector('[data-worn-slot="armor"] .card--worn-empty')).not.toBeNull();
    expect(detail.querySelector('[data-worn-slot="accessory"] .card--worn-empty')).not.toBeNull();
    // 卡是入口：点开是道具明细，叠在角色详情上而不是把它顶掉。
    fireEvent.click(within(detail).getByRole("button", { name: /拾骨钩/ }));
    expect(screen.getByRole("dialog", { name: "拾骨钩" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();
  });

  it("旁人的卡点开是角色面板：卡面同一套，内容只到投影为止", () => {
    renderGame();

    const card = screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ });
    // 卡面只写类别与名字——和主角卡同一种写法，只是没有「穿戴 n」。
    expect(card).toHaveClass("actor-card");
    expect(card).toHaveTextContent("NPC");
    expect(card).toHaveTextContent("收尸人卡尔");
    expect(card.querySelector(".card__wear")).toBeNull();

    fireEvent.click(card);
    const sheet = screen.getByRole("dialog", { name: "角色" });
    expect(sheet).toHaveTextContent("收尸人卡尔");
    // 引用、形态与外观都是投影给的；槽位、属性、换装都是主角自己的读数，这里没有。
    expect(sheet).toHaveTextContent("#2");
    expect(within(sheet).getByText("形态").closest("div")).toHaveTextContent(
      "人类:瘦小，左眼被一块黑蜡封住",
    );
    expect(within(sheet).getByText("外观").closest("div")).toHaveTextContent("浸过石灰的粗布围裙");
    expect(within(sheet).queryByText("武器")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("卸下")).not.toBeInTheDocument();
    // 认得谁只改自己的账：这一层只给一个入口。
    expect(within(sheet).getByRole("button", { name: "改名" })).toBeInTheDocument();

    // 同层：手牌照样点得开，点它就换成道具详情。
    fireEvent.click(handCard(/旧骨哨/));
    expect(screen.queryByRole("dialog", { name: "角色" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "旧骨哨" })).toBeInTheDocument();
  });

  it("改名：记下只进这一回合的计划，提交的是编号，这一层随即关掉", () => {
    const add = vi.fn();
    renderGame("active", { addCognition: add, order: orderOnMeInView() });

    fireEvent.click(screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色" })).getByRole("button", { name: "改名" }),
    );

    const dialog = screen.getByRole("dialog", { name: "改名" });
    // 引用就是地址：记的是编号，不是卡面上的称呼。
    expect(dialog).toHaveTextContent("#2");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "卡尔" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "记下" }));

    expect(add).toHaveBeenCalledWith("#2", "卡尔");
    // 不在这里提交：弹窗关掉，等「推动」那一下跟着回合走。
    expect(screen.queryByRole("dialog", { name: "改名" })).not.toBeInTheDocument();
  });

  it("不是我的回合：键只讲下一位，我攒下的称呼不搭在这句话上", () => {
    renderGame("active", {
      draft: draftWith({ names: [{ target: "#2", name: "卡尔" }] }),
      order: orderAt(gameOrders["dark-fantasy:crow-grave"]?.graveyard, "a2"),
      play: { pending: false, onStep: vi.fn() },
    });

    expect(screen.getByRole("button", { name: "收尸人卡尔 行动" })).toBeInTheDocument();
    // 主语是别人，我的账不挂在这颗键上（清单里才说得清是谁的）。
    expect(screen.queryByText(/已攒下/)).not.toBeInTheDocument();
  });

  it("不是一个角色在推：几个车道各写一个人，名字按我的视角给", () => {
    renderGame("active", {
      order: orderWithLanes(gameOrders["dark-fantasy:crow-grave"]?.graveyard, [
        { actorId: "a2", laneId: "st1" },
        { actorId: "x9", laneId: "st2" },
        { actorId: "y8", laneId: "st3" },
      ]),
      play: { pending: false, onStep: vi.fn() },
    });

    // 本舞台这位我叫得出名字；另外两处的人不在眼前，重名合并成 ?? ×2。
    const key = screen.getByRole("button", { name: "收尸人卡尔 · ?? ×2 · 行动" });
    expect(key.getAttribute("title")).toBe("按下去走他们这几步");
  });

  it("我在名单里：键上只有我的这一回合，不带别人的车道", () => {
    renderGame("active", {
      order: orderWithLanes(gameOrders["dark-fantasy:crow-grave"]?.graveyard, [
        { actorId: "a1", laneId: "st1" },
        { actorId: "x9", laneId: "st2" },
      ]),
      draft: EMPTY_DRAFT,
      play: { pending: false, onStep: vi.fn() },
    });

    expect(screen.getByRole("button", { name: "拾骨人伊莱 · 等待" })).toBeInTheDocument();
    // 别的车道不挤进这颗键；完整名单在「即将行动」里看。
    expect(screen.queryByText("??")).not.toBeInTheDocument();
  });

  it("小键说清这一按推谁：键上装不下的名字都在这里", () => {
    renderGame("active", {
      order: orderWithLanes(gameOrders["dark-fantasy:crow-grave"]?.graveyard, [
        { actorId: "a2", laneId: "st1" },
        { actorId: "x9", laneId: "st2" },
      ]),
      play: { pending: false, onStep: vi.fn() },
    });

    fireEvent.click(screen.getByRole("button", { name: "即将行动" }));
    const dialog = screen.getByRole("dialog", { name: "即将行动" });
    expect(dialog).toHaveTextContent("2 人");
    expect(within(dialog).getByText("收尸人卡尔")).toBeInTheDocument();
    // 本舞台写舞台名，别处只写「别处」。
    expect(within(dialog).getByText("鸦葬岗")).toBeInTheDocument();
    expect(within(dialog).getByText("别处")).toBeInTheDocument();
    expect(within(dialog).getByText("??")).toBeInTheDocument();
  });

  it("轮到我时：键上只有我的计划，小键里仍看得到别人在等", () => {
    renderGame("active", {
      order: orderWithLanes(gameOrders["dark-fantasy:crow-grave"]?.graveyard, [
        { actorId: "a1", laneId: "st1" },
        { actorId: "x9", laneId: "st2" },
      ]),
      draft: EMPTY_DRAFT,
      play: { pending: false, onStep: vi.fn() },
    });

    expect(screen.getByRole("button", { name: "拾骨人伊莱 · 等待" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "即将行动" }));
    const dialog = screen.getByRole("dialog", { name: "即将行动" });
    // 我那一行标「你」，另一条车道的人也在。
    expect(within(dialog).getByText("拾骨人伊莱")).toBeInTheDocument();
    expect(within(dialog).getByText("你")).toBeInTheDocument();
    expect(within(dialog).getByText("??")).toBeInTheDocument();
  });

  it("「主角」卡保留独立语义：视觉与道具卡同一套", () => {
    renderGame();

    // 三个槽各一枚图标：穿着的那枚亮着，空着的压暗；名字里也说得出穿了什么。
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    expect(self).toHaveClass("card--player");
    expect(self).toHaveTextContent("主角");
    expect(self.getAttribute("aria-label")).toContain("穿戴 武器");
    expect(self.querySelectorAll(".card__wear-mark")).toHaveLength(3);
    expect(self.querySelectorAll(".card__wear-mark--on")).toHaveLength(1);
    expect(handCard(/旧骨哨/)).not.toHaveClass("card--player");
  });

  it("点画布上的舞台看环境全文，出口在「世界」那张地图里", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /舞台\s*鸦葬岗/ }));
    const stageSheet = screen.getByRole("dialog", { name: "舞台详情" });
    // 与角色、交互点同一块面板：同尺寸、同层，不是原生 dialog。
    expect(stageSheet.tagName).toBe("SECTION");
    expect(stageSheet).toHaveClass("actor-detail");
    expect(stageSheet.closest("dialog")).toBeNull();
    // 画布只放摘要；全文在浮窗里。出口不在这里重复，画布切到「世界」就看得见。
    expect(stageSheet).toHaveTextContent("坡地上插满木杆");
    expect(stageSheet.querySelectorAll(".slot")).toHaveLength(0);
    expect(stageSheet).not.toHaveTextContent("通着");
    // 侧板不是模态：底部手牌没被遮罩吃掉，照样点得开（同层详情）。
    expect(document.querySelectorAll("[data-hand-card]").length).toBeGreaterThan(0);
    fireEvent.click(within(stageSheet).getByRole("button", { name: "关闭" }));

    // 地图上的出口节点只回答「认得出、通不通」，不假装能走过去。
    const map = openMap();
    fireEvent.click(within(map).getByRole("button", { name: /通路\s*守夜塔/ }));
    const exitSheet = screen.getByRole("dialog", { name: "守夜塔" });
    expect(exitSheet).toHaveTextContent("通着");
    expect(exitSheet).toHaveTextContent("#4");
    fireEvent.click(within(exitSheet).getByRole("button", { name: "关闭" }));
  });

  it("角色详情只留角色明细；局信息在菜单的「基本世界信息」里", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));

    const sheet = screen.getByRole("dialog", { name: "角色详情" });
    // 引用、形态与外观留在角色详情里；局名、slug 这些宏观信息已经搬到菜单。
    expect(within(sheet).getByText("#1")).toBeInTheDocument();
    expect(within(sheet).getByText("形态").closest("div")).toHaveTextContent(
      "人类:瘦高，指节粗大，指甲缝里嵌着骨粉",
    );
    expect(within(sheet).queryByText("鸦葬岗的夜")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("crow-run-1")).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));

    chooseFromMenu("基本世界信息");
    const world = screen.getByRole("dialog", { name: "基本世界信息" });
    expect(within(world).getByText("鸦葬岗的夜")).toBeInTheDocument();
    expect(within(world).getByText("crow-run-1")).toBeInTheDocument();
    expect(within(world).getByText("active")).toBeInTheDocument();
    expect(within(world).getByText(/^v\d+/)).toBeInTheDocument();
  });

  it("点详情页旁边的画布：详情先关掉，画布上的点击照常生效", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();

    // 点在面板外：pointerdown 先收详情，随后的 click 才落到画布的舞台上。
    const scene = screen.getByRole("button", { name: /舞台\s*鸦葬岗/ });
    fireEvent.pointerDown(scene);
    fireEvent.click(scene);

    expect(screen.queryByRole("dialog", { name: "角色详情" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "舞台详情" })).toBeInTheDocument();
  });

  it("点道具详情旁边的画布：道具详情先关掉", () => {
    renderGame();

    fireEvent.click(handCard(/旧骨哨/));
    expect(screen.getByRole("dialog", { name: "旧骨哨" })).toBeInTheDocument();

    const scene = screen.getByRole("button", { name: /舞台\s*鸦葬岗/ });
    fireEvent.pointerDown(scene);
    fireEvent.click(scene);

    expect(screen.queryByRole("dialog", { name: "旧骨哨" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "舞台详情" })).toBeInTheDocument();
  });

  it("角色详情是同层大面板：手牌不被压住，照样点得开", () => {
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        order={orderOnMe()}
        equipment={equipmentFor()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();

    // 侧板不是模态：底部手牌没被遮罩吃掉，未装备的那件仍然点得开。
    fireEvent.click(screen.getByRole("button", { name: /羊毛斗篷/ }));
    expect(screen.getByRole("dialog", { name: "羊毛斗篷" })).toBeInTheDocument();
  });

  it("手牌详情锁定上移：点第二张，第一张复位，详情换过去", () => {
    renderGame();

    // 角色详情从画布上自己那张卡打开：它不是模态，手牌照样点得开。
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();

    // 点手牌上的另一张，详情换成它，角色详情退掉。
    const whistle = handCard(/旧骨哨/);
    fireEvent.click(whistle);
    expect(screen.queryByRole("dialog", { name: "角色详情" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "旧骨哨" })).toBeInTheDocument();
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

  it("顶部让出来：菜单只占屏幕左缘一条窄键，三个入口收在滑出的侧板里", () => {
    renderGame();

    // 顶部不再有导航条，也不再常驻读数。
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByText("生命")).not.toBeInTheDocument();

    // 左缘窄键：点开才是侧板；牌库与三行在右下那排键里。
    const panel = screen.getByRole("button", { name: "菜单" });
    expect(panel).toHaveTextContent("菜单");

    fireEvent.click(panel);
    const menu = screen.getByRole("dialog", { name: "菜单" });
    // 侧板只有入口：身份、生命与这一局的读数都不在这里。
    expect(menu).toHaveClass("sheet--drawer-left");
    expect(within(menu).queryByText("拾骨人伊莱")).not.toBeInTheDocument();
    expect(within(menu).queryByText(/生命/)).not.toBeInTheDocument();
    expect(within(menu).queryByText("力量")).not.toBeInTheDocument();
    expect(within(menu).queryByText("鸦葬岗的夜")).not.toBeInTheDocument();
    for (const label of ["当前可用动作", "相识", "基本世界信息", "系统设置"]) {
      expect(
        within(menu).getByRole("button", { name: new RegExp(`^${label}`) }),
      ).toBeInTheDocument();
    }

    // 角色明细从手牌上的主角卡进；菜单关掉之后装备仍按三个槽一排小卡。
    fireEvent.click(within(menu).getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    const me = screen.getByRole("dialog", { name: "角色详情" });
    const weaponSlot = me.querySelector('[data-worn-slot="weapon"]');
    expect(weaponSlot).toHaveTextContent("武器");
    expect(weaponSlot).toHaveTextContent("拾骨钩");
    // 空槽也要占着：槽位名在卡上方，虚线空卡就在它下面。
    expect(me.querySelector('[data-worn-slot="armor"]')).toHaveTextContent("护甲");
    expect(me.querySelector('[data-worn-slot="armor"] .card--worn-empty')).not.toBeNull();
    expect(me.querySelector('[data-worn-slot="accessory"] .card--worn-empty')).not.toBeNull();
    // 属性读数照服务端给的画：源属性 + 结算期读数；生命写成「当前 / 上限」，不单列「最大生命」。
    const stats = within(me).getByText("属性").closest("div");
    expect(stats).toHaveTextContent("生命 9 / 12");
    expect(stats).not.toHaveTextContent("最大生命");
    expect(stats).toHaveTextContent("力量 4");
    expect(stats).toHaveTextContent("敏捷 3");
    expect(stats).toHaveTextContent("伤害 9");
    expect(stats).toHaveTextContent("格挡 0");
  });

  it("右下一排键：牌库入口打开牌库，三行直接切手牌", () => {
    renderGame();

    // 点行只切当前行，不打开牌库。
    fireEvent.click(screen.getByRole("button", { name: /第 II 行，0 张/ }));
    expect(screen.queryByRole("dialog", { name: "牌库" })).not.toBeInTheDocument();
    expect(screen.getByText("这一行还没有牌")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /第 II 行，0 张/ })).toHaveClass("seat-key--active");

    // 牌库入口是四个按钮里的第一个。
    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));

    const deck = screen.getByRole("dialog", { name: "牌库" });
    // 牌里只有道具：主角是画布上的一张卡，不跟着牌一起整理。
    expect(within(deck).queryByRole("button", { name: /主角/ })).not.toBeInTheDocument();
    expect(within(deck).getByRole("button", { name: /饰品 旧骨哨/ })).toBeInTheDocument();
    // 已装备的拾骨钩不进牌库，也不带「穿着」标记。
    expect(within(deck).queryByRole("button", { name: /武器 拾骨钩/ })).not.toBeInTheDocument();
    expect(within(deck).queryByText("穿着")).not.toBeInTheDocument();
    expect(within(deck).getAllByText("拖动卡片到这里")).toHaveLength(2);
  });

  it("牌里只有道具：主角不跟着牌一起整理，点开仍在画布上", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "牌库" });
    expect(within(deck).queryByRole("button", { name: /主角/ })).not.toBeInTheDocument();
    fireEvent.click(within(deck).getByRole("button", { name: "关闭" }));

    // 主角卡还在画布上：点开就是角色详情。
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();
  });

  it("牌库里点道具：宽详情压在牌库上，未穿的不摆按钮", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "牌库" });
    fireEvent.click(within(deck).getByRole("button", { name: /饰品 旧骨哨/ }));

    // 牌库上层用宽详情；未穿的只读——穿上仍从手牌拖进立绘区。
    const item = screen.getByRole("dialog", { name: "旧骨哨" });
    expect(item).toBeInTheDocument();
    expect(document.querySelector(".item-detail--modal")).not.toBeNull();
    expect(within(item).queryByRole("button", { name: "穿上" })).not.toBeInTheDocument();
    expect(within(item).queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "牌库" })).toBeInTheDocument();

    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "牌库" })).toBeInTheDocument();
  });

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

  it("「相识」浮窗是一张账本：一行一个人，编号 + 我叫他什么 + 形态", () => {
    renderGame();

    chooseFromMenu("相识");

    const sheet = screen.getByRole("dialog", { name: "相识" });
    expect(within(sheet).queryByRole("table")).not.toBeInTheDocument();
    // 不铺卡片：竖直排列的行就是全部。
    expect(sheet.querySelectorAll(".slot")).toHaveLength(0);

    const rows = sheet.querySelectorAll(".people__row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("#2");
    expect(rows[0]).toHaveTextContent("收尸人卡尔");
    expect(rows[0]).toHaveTextContent("人类:瘦高，左眼被蜡封住");
    // 称呼来源不回显。
    expect(sheet).not.toHaveTextContent("内容预设");
    expect(sheet).not.toHaveTextContent("在鸦葬岗改的");
    // 地方不在这份名单里：走过的舞台与门在世界地图上。
    expect(within(sheet).queryByText("守夜塔")).not.toBeInTheDocument();
  });

  it("交互点的面板只说这地方本身：上面放着什么交给画布上的屉", () => {
    const anchor = gameViewFixtures.active.stage.anchors.find((entry) => entry.key === "pole");
    if (anchor === undefined) {
      throw new Error("fixture 里没有最高的木杆");
    }
    render(<AnchorPanel anchor={anchor} onClose={vi.fn()} />);

    // 地图钉只留标签；描写全文在面板里。
    expect(screen.getByText("杆上挂着褪色的布条")).toBeInTheDocument();
    // 与角色详情同一块面板：同尺寸，点哪个都不跳。
    expect(document.querySelector(".actor-detail")).not.toBeNull();
    // 上面放着什么不在这里重复一遍——画布已经摊在锚点卡旁的屉里了。
    expect(screen.queryByText("旧骨哨")).not.toBeInTheDocument();
  });

  it("联通点是一只卡槽：胶囊写名字与去处，封着的槽里放一枚锁", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const slot = within(canvas).getByRole("button", { name: /联通点\s*塔门/ });
    // 槽不是卡。
    expect(slot).toHaveClass("passage-anchor");
    expect(slot).not.toHaveClass("card");
    expect(slot).toHaveTextContent("塔门");
    expect(slot).toHaveTextContent("守夜塔 · 通着");
    expect(slot.querySelector(".passage-anchor__lock")).toBeNull();

    // 封着的槽有锁；没去过只写编号。
    const gap = within(canvas).getByRole("button", { name: /联通点\s*石缝/ });
    expect(gap).toHaveClass("passage-anchor--sealed");
    expect(gap).toHaveTextContent("#5 · 封着");
    expect(gap.querySelector(".passage-anchor__lock")).not.toBeNull();
  });

  it("有道具的锚点仍是卡，右侧展开道具屉；空着只有卡", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const pole = within(canvas).getByRole("button", {
      name: "交互点 最高的木杆 · 上面 1 件",
    });
    expect(pole).toHaveClass("card");
    expect(pole).toHaveClass("anchor-card");
    expect(pole).toHaveTextContent("交互点");

    const item = within(canvas).getByRole("button", { name: /饰品 旧骨哨 · 放在最高的木杆上/ });
    expect(item).toHaveClass("card");
    expect(item).toHaveClass("anchor-tray__item");
    // 归属由屉与锚点卡表达，卡面不再写一行「放在…上」。
    expect(item).not.toHaveTextContent("放在");
    expect(canvas.querySelectorAll(".anchor-tray__item")).toHaveLength(1);
    expect(pole.closest(".anchor-group")?.querySelector(".anchor-tray")).not.toBeNull();

    // 空锚点只有卡，不展开屉。
    const pit = within(canvas).getByRole("button", { name: "交互点 新挖的坑 · 空着" });
    expect(pit).toHaveClass("card");
    expect(pit).toHaveClass("anchor-card");
    expect(pit.closest(".anchor-group")?.querySelector(".anchor-tray")).toBeNull();

    // 空锚点点开的仍是那处地方的浮窗。
    fireEvent.click(pit);
    expect(screen.getByRole("dialog", { name: "新挖的坑" })).toBeInTheDocument();
  });

  it("点锚点上那件东西：开的是这件东西的详情，不绕到整处交互点", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    fireEvent.click(within(canvas).getByRole("button", { name: /饰品 旧骨哨 · 放在最高的木杆上/ }));
    const item = screen.getByRole("dialog", { name: "旧骨哨" });
    expect(item).toHaveTextContent("吹起来像鸟叫");
    // 点的是牌，不是那根杆子：交互点的浮窗不该跟着开。
    expect(screen.queryByRole("dialog", { name: "最高的木杆" })).not.toBeInTheDocument();

    // 点锚点卡本身，仍是那处地方的浮窗（东西都在里面）。
    fireEvent.click(within(canvas).getByRole("button", { name: /交互点\s*最高的木杆/ }));
    const sheet = screen.getByRole("dialog", { name: "最高的木杆" });
    expect(sheet).toBeInTheDocument();

    // 画布上点什么都只换不叠：关掉这一张就回到画布，不会退回刚才那件道具。
    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "旧骨哨" })).not.toBeInTheDocument();
  });

  it("锚点浮窗里也写清这扇门通向哪", () => {
    const anchor = gameViewFixtures.active.stage.anchors.find((entry) => entry.key === "wall-gap");
    if (anchor === undefined) {
      throw new Error("fixture 里没有石缝");
    }
    render(<AnchorPanel anchor={anchor} onClose={vi.fn()} />);

    expect(screen.getByText("通往 #5 · 封着")).toBeInTheDocument();
    // 门不承载道具：浮窗里不说「上面没东西」，那句话只属于空着的交互点。
    expect(screen.queryByText("上面没东西。")).not.toBeInTheDocument();
  });

  it("封着的出口照画，但点开标成过不去", () => {
    renderGame("sealed");

    const map = openMap();
    fireEvent.click(within(map).getByRole("button", { name: /封着\s*鸦葬岗/ }));

    const sheet = screen.getByRole("dialog", { name: "鸦葬岗" });
    expect(sheet).toHaveTextContent("封着——认得出，但过不去");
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

  it("记录的每一条都带调试入口：点开是这条消息的原始数据", () => {
    renderGame();
    openRecord();

    const sheet = screen.getByRole("dialog", { name: "记录" });
    // 默认开着：每条消息一颗「调试」。
    expect(within(sheet).getAllByRole("button", { name: /条的数据源/ })).toHaveLength(17);

    fireEvent.click(within(sheet).getByRole("button", { name: "第 2 条的数据源" }));

    const json = screen.getByRole("dialog", { name: "第 2 条的数据源" });
    // 原样打出来的那一条：序、类别、内容与 payload 都在。
    expect(json).toHaveTextContent('"sequence": 2');
    expect(json).toHaveTextContent('"kind": "environment_change"');
    expect(json).toHaveTextContent('"payload"');
  });

  it("系统设置里关掉调试明细：记录里就不再挂那颗键", () => {
    renderGame();
    chooseFromMenu("系统设置");

    const settings = screen.getByRole("dialog", { name: "系统设置" });
    const toggle = within(settings).getByRole("checkbox", { name: /事件的调试明细/ });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    fireEvent.click(within(settings).getByRole("button", { name: "关闭" }));

    openRecord();
    const sheet = screen.getByRole("dialog", { name: "记录" });
    expect(within(sheet).queryByRole("button", { name: /条的数据源/ })).not.toBeInTheDocument();
    // 正文照旧：关掉的是明细入口，不是记录。
    expect(within(sheet).getByText(/今晚别往窖里去/)).toBeInTheDocument();
  });

  it("空态：刚开局没有历史，也没有别处去过", () => {
    renderGame("fresh");

    openRecord();
    expect(screen.getByText("还没有任何事件。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    chooseFromMenu("相识");
    expect(screen.getByText("还没认得任何人。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    // 世界地图上只有此刻这一座舞台加它看得见的那扇门：没有走过的别处。
    const map = openMap();
    expect(within(map).getByRole("button", { name: /此刻\s*墓园/ })).toBeInTheDocument();
    expect(map.querySelectorAll(".map-marker--visited")).toHaveLength(0);
  });
});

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

describe("StagePage：卡的位置", () => {
  /** 一张卡或一组卡此刻的位置（世界坐标，原点在画布中心）。 */
  function spotOf(card: HTMLElement): [string, string] {
    return [card.style.left, card.style.top];
  }

  /** 按下、拉开、松手，最后补一次 click——浏览器拖完那一下就是这样。 */
  function drag(card: HTMLElement, dx: number, dy: number) {
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 100 + dx, clientY: 100 + dy });
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 100 + dx, clientY: 100 + dy });
    fireEvent.click(card);
  }

  it("拖一下角色卡就换位置；松手那一下不再当成点击", () => {
    renderGame();

    const card = screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ });
    // 初始排布：角色一列，按人数居中摊开。
    expect(spotOf(card)).toEqual(["340px", "98px"]);

    drag(card, 40, -20);
    expect(spotOf(card)).toEqual(["380px", "78px"]);
    // 拖完补的那一下 click 只落位置，不开角色的面板。
    expect(screen.queryByRole("dialog", { name: "角色" })).not.toBeInTheDocument();

    // 阈值之内（差一个像素）仍然是一次点击：位置不动，浮窗照开。
    fireEvent.pointerDown(card, { pointerId: 2, clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(card, { pointerId: 2, clientX: 101, clientY: 100 });
    fireEvent.click(card);
    expect(spotOf(card)).toEqual(["380px", "78px"]);
    expect(screen.getByRole("dialog", { name: "角色" })).toBeInTheDocument();
  });

  it("拖锚点卡：卡和右侧的屉一起走，拖完不打开锚点", () => {
    renderGame();

    const card = screen.getByRole("button", { name: /交互点\s*最高的木杆/ });
    const group = card.closest(".anchor-group");
    if (group === null) {
      throw new Error("锚点卡不在 anchor-group 里");
    }
    const point = layoutStage(gameViewFixtures.active.stage).anchors.get("pole");
    if (point === undefined) {
      throw new Error("fixture 里没有最高的木杆");
    }
    expect(spotOf(group as HTMLElement)).toEqual([`${point.x}px`, `${point.y}px`]);

    drag(card, 40, -20);
    expect(spotOf(group as HTMLElement)).toEqual([`${point.x + 40}px`, `${point.y - 20}px`]);
    // 拖完补的那一下 click 只落位置，不开锚点面板。
    expect(screen.queryByRole("dialog", { name: "最高的木杆" })).not.toBeInTheDocument();

    // 复位把锚点也拨回初始位置。
    fireEvent.click(screen.getByRole("button", { name: /复位/ }));
    expect(spotOf(group as HTMLElement)).toEqual([`${point.x}px`, `${point.y}px`]);
  });

  it("拖动不重排 DOM：叠放靠 z，谁最后动过谁在上面", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const order = () =>
      [...canvas.querySelectorAll(".actor-card")].map((card) => card.getAttribute("data-actor-id"));
    const before = order();

    // 拿第一张（投影顺序里的第一个）拖动：从前是把它挪到 DOM 末尾，
    // 浏览器会在节点被重新插入时释放指针捕获，第一次拖动就只走一步。
    const first = canvas.querySelector(".actor-card");
    if (!(first instanceof HTMLElement)) {
      throw new Error("画布上没有角色卡");
    }
    drag(first, 40, 0);

    expect(order()).toEqual(before);
    expect(first.style.zIndex).toBe("1");
    expect(canvas.querySelectorAll('.actor-card[style*="z-index: 0"]')).toHaveLength(
      before.length - 1,
    );
  });

  it("「复位」把卡放回初始排布：没挪过也按得动", () => {
    renderGame();

    const card = screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ });
    drag(card, 60, 0);
    expect(spotOf(card)).toEqual(["400px", "98px"]);

    const reset = screen.getByRole("button", { name: /复位/ });
    expect(reset).toBeEnabled();
    fireEvent.click(reset);

    expect(spotOf(card)).toEqual(["340px", "98px"]);
  });

  it("「复位」把还没交出去的草稿一起清掉：槽回常态、卡回初始", () => {
    const discard = vi.fn();
    const draft = draftWith({
      move: {
        anchorKey: "tower-door",
        stageId: "st2",
        anchorLabel: "塔门",
        name: "守夜塔",
        ref: "#4",
      },
    });
    const view = gameViewFixtures.active;
    const { rerender } = render(
      <StagePage
        view={view}
        order={orderOnMeInView()}
        draft={draft}
        discardDraft={discard}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    expect(within(canvas).getByRole("button", { name: /联通点\s*塔门/ })).toHaveClass(
      "passage-anchor--armed",
    );

    fireEvent.click(screen.getByRole("button", { name: /复位/ }));

    // 清掉草稿后重画：槽回常态。
    expect(discard).toHaveBeenCalledTimes(1);
    rerender(
      <StagePage
        view={view}
        order={orderOnMeInView()}
        draft={draftWith()}
        discardDraft={discard}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    expect(within(canvas).getByRole("button", { name: /联通点\s*塔门/ })).not.toHaveClass(
      "passage-anchor--armed",
    );
  });

  it("切去看世界地图再回来，摆好的位置还在", () => {
    renderGame();

    drag(screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ }), 40, 0);
    openMap();
    fireEvent.click(screen.getByRole("button", { name: "回到舞台" }));

    // 位置活在页面这一层，不跟着画布卸载——不然看一眼地图回来就白摆了。
    expect(spotOf(screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ }))).toEqual([
      "380px",
      "98px",
    ]);
  });
});

describe("StagePage：拖自己的卡到门上", () => {
  const stage = gameViewFixtures.active.stage;
  const layout = layoutStage(stage);

  /** 嵌进去的位置就是槽心：这里就是那两行内联坐标。 */
  function dockStyle(key: string): [string, string] {
    const point = passageSlotAt(layout, key);
    return [`${point.x}px`, `${point.y}px`];
  }

  /** 把一张卡拖到某个世界坐标上：按「它差多少」给像素位移。 */
  function dragTo(card: HTMLElement, to: { x: number; y: number }) {
    const from = { x: Number.parseFloat(card.style.left), y: Number.parseFloat(card.style.top) };
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    fireEvent.pointerDown(card, { pointerId: 9, clientX: 200, clientY: 200, button: 0 });
    fireEvent.pointerMove(card, { pointerId: 9, clientX: 200 + dx, clientY: 200 + dy });
    fireEvent.pointerUp(card, { pointerId: 9, clientX: 200 + dx, clientY: 200 + dy });
  }

  it("拖动中卡跟手，槽只亮落点；松手才吸进槽心", () => {
    const plan = vi.fn();
    renderGame("active", {
      order: orderOnMeInView(),
      draft: draftWith(),
      planMove: plan,
    });

    const slot = layout.anchors.get("tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里没有塔门");
    }
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    const from = { x: Number.parseFloat(self.style.left), y: Number.parseFloat(self.style.top) };
    // 槽口内、但不在槽心：还够得着吸附范围，卡面应该停在指针处。
    const target = { x: slot.x + 10, y: slot.y - 10 };
    const dx = target.x - from.x;
    const dy = target.y - from.y;

    fireEvent.pointerDown(self, { pointerId: 9, clientX: 200, clientY: 200, button: 0 });
    fireEvent.pointerMove(self, { pointerId: 9, clientX: 200 + dx, clientY: 200 + dy });

    expect(
      screen.getByRole("region", { name: "当前舞台" }).querySelector(".passage-anchor--over"),
    ).not.toBeNull();
    expect([self.style.left, self.style.top]).toEqual([`${target.x}px`, `${target.y}px`]);
    expect(plan).not.toHaveBeenCalled();

    fireEvent.pointerUp(self, { pointerId: 9, clientX: 200 + dx, clientY: 200 + dy });

    expect([self.style.left, self.style.top]).toEqual(dockStyle("tower-door"));
    expect(plan).toHaveBeenCalledWith({
      anchorKey: "tower-door",
      stageId: "st2",
      anchorLabel: "塔门",
      name: "守夜塔",
      ref: "#4",
    });
  });

  it("落进通着的卡槽：攒下这一趟，卡嵌进槽心，键上写「去 守夜塔」", () => {
    const plan = vi.fn();
    renderGame("active", {
      order: orderOnMeInView(),
      draft: draftWith(),
      planMove: plan,
    });

    const slot = layout.anchors.get("tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里没有塔门");
    }
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    dragTo(self, slot);

    // 计划写的是这一趟**去哪儿**：门只是路径，目的地有名字就写名字。
    expect(plan).toHaveBeenCalledWith({
      anchorKey: "tower-door",
      stageId: "st2",
      anchorLabel: "塔门",
      name: "守夜塔",
      ref: "#4",
    });
    // 嵌入点就是槽心。
    expect([self.style.left, self.style.top]).toEqual(dockStyle("tower-door"));
  });

  it("落进封着的槽：不算一趟，卡留在松手的地方", () => {
    const plan = vi.fn();
    renderGame("active", { order: orderOnMeInView(), draft: draftWith(), planMove: plan });

    const sealed = layout.anchors.get("wall-gap");
    if (sealed === undefined) {
      throw new Error("fixture 里没有石缝");
    }
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    dragTo(self, sealed);

    expect(plan).not.toHaveBeenCalled();
    expect([self.style.left, self.style.top]).toEqual([`${sealed.x}px`, `${sealed.y}px`]);
  });

  it("攒过之后拖到空地：把打算收回", () => {
    const plan = vi.fn();
    const { rerender } = renderGame("active", {
      order: orderOnMeInView(),
      draft: draftWith({
        move: {
          anchorKey: "tower-door",
          stageId: "st2",
          anchorLabel: "塔门",
          name: "守夜塔",
          ref: "#4",
        },
      }),
      planMove: plan,
    });

    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    dragTo(self, { x: 0, y: 0 });

    expect(plan).toHaveBeenCalledWith(null);
    // 收回去之后门上不再挂角标：外边重画这一屏。
    rerender(
      <StagePage
        view={gameViewFixtures.active}
        order={orderOnMeInView()}
        draft={draftWith()}
        planMove={plan}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
  });

  it("旁人的卡拖到门上：只挪位置，不替我攒计划", () => {
    const plan = vi.fn();
    renderGame("active", { order: orderOnMeInView(), draft: draftWith(), planMove: plan });

    const slot = layout.anchors.get("tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里没有塔门");
    }
    dragTo(screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ }), slot);

    expect(plan).not.toHaveBeenCalled();
  });

  it("还没轮到我：门不亮，也不攒计划", () => {
    const plan = vi.fn();
    renderGame("active", { draft: draftWith(), planMove: plan });

    const slot = layout.anchors.get("tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里没有塔门");
    }
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    dragTo(self, slot);

    expect(plan).not.toHaveBeenCalled();
    expect([self.style.left, self.style.top]).toEqual([`${slot.x}px`, `${slot.y}px`]);
  });

  it("这一身欠外观：拖到门不吸附，也不攒计划", () => {
    const plan = vi.fn();
    const dirty = {
      ...gameViewFixtures.active,
      viewer: { ...gameViewFixtures.active.viewer, appearanceStale: true },
    };
    render(
      <StagePage
        view={dirty}
        order={orderOnMeInView()}
        draft={draftWith()}
        planMove={plan}
        play={{ pending: false, onStep: vi.fn() }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    const slot = layout.anchors.get("tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里没有塔门");
    }
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    dragTo(self, slot);

    expect(plan).not.toHaveBeenCalled();
    // 卡落在松手处：槽不高亮、不入待出发、卡不歪。
    const canvas = screen.getByRole("region", { name: "当前舞台" });
    expect(within(canvas).queryByRole("button", { name: /待出发/ })).not.toBeInTheDocument();
    expect(canvas.querySelector(".passage-anchor--over")).toBeNull();
    expect(self.style.getPropertyValue("--stack-tilt")).toBe("0deg");
  });

  it("那头还没名字：键上写「通过 门 去 #n」，不拿门当目的地", () => {
    renderGame("active", {
      order: orderOnMeInView(),
      play: { pending: false, onStep: vi.fn() },
      draft: draftWith({
        move: { anchorKey: "wall-gap", stageId: "st3", anchorLabel: "石缝", name: null, ref: "#5" },
      }),
    });

    // 目的地只有编号；从哪扇门出去在悬停说明里。
    expect(
      screen.getByRole("button", { name: "拾骨人伊莱 · 去 #5" }).getAttribute("title"),
    ).toContain("从石缝出去");
  });

  it("攒下之后：胶囊写目的地，我的卡整张嵌在槽心，不歪", () => {
    renderGame("active", {
      order: orderOnMeInView(),
      draft: draftWith({
        move: {
          anchorKey: "tower-door",
          stageId: "st2",
          anchorLabel: "塔门",
          name: "守夜塔",
          ref: "#4",
        },
      }),
    });

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const slot = within(canvas).getByRole("button", { name: /联通点\s*塔门/ });
    // 胶囊写目的地；「待出发」只在可读名里。
    expect(slot).toHaveClass("passage-anchor--armed");
    expect(slot).toHaveTextContent("去 守夜塔");
    expect(slot).toHaveTextContent("从塔门");
    expect(slot.getAttribute("aria-label")).toContain("待出发");

    const self = within(canvas).getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    // 嵌在槽里，不歪。
    expect(self).toHaveClass("actor-card--embedded");
    expect(self.style.getPropertyValue("--stack-tilt")).toBe("0deg");
    // 旁人的卡不歪。
    expect(
      within(canvas)
        .getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ })
        .style.getPropertyValue("--stack-tilt"),
    ).toBe("0deg");
  });

  it("嵌着时按住拖出来：卡跟手离开槽心，拖到槽外松手就收回计划", () => {
    const plan = vi.fn();
    renderGame("active", {
      order: orderOnMeInView(),
      draft: draftWith({
        move: {
          anchorKey: "tower-door",
          stageId: "st2",
          anchorLabel: "塔门",
          name: "守夜塔",
          ref: "#4",
        },
      }),
      planMove: plan,
    });

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const self = within(canvas).getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    const slot = layout.anchors.get("tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里没有塔门");
    }

    // 先嵌进去。
    dragTo(self, slot);
    expect([self.style.left, self.style.top]).toEqual([`${slot.x}px`, `${slot.y}px`]);

    // 拖出槽口后跟手。
    fireEvent.pointerDown(self, { pointerId: 9, clientX: 200, clientY: 200, button: 0 });
    fireEvent.pointerMove(self, { pointerId: 9, clientX: 360, clientY: 200 });
    expect(Number.parseFloat(self.style.left)).toBeGreaterThan(slot.x + 100);
    fireEvent.pointerUp(self, { pointerId: 9, clientX: 360, clientY: 200 });

    // 槽外松手 = 收回。
    expect(plan).toHaveBeenLastCalledWith(null);
  });

  it("攒下了一趟：槽和胶囊挂着它，键上写这一趟与顺带的称呼", () => {
    renderGame("active", {
      order: orderOnMeInView(),
      play: { pending: false, onStep: vi.fn() },
      draft: draftWith({
        move: {
          anchorKey: "tower-door",
          stageId: "st2",
          anchorLabel: "塔门",
          name: "守夜塔",
          ref: "#4",
        },
        names: [{ target: "#2", name: "卡尔" }],
      }),
      addCognition: vi.fn(),
    });

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    expect(
      within(canvas).getByRole("button", { name: /联通点\s*塔门.*待出发/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /拾骨人伊莱 · 去 守夜塔/ })).toBeInTheDocument();
    const key = screen.getByRole("button", { name: "拾骨人伊莱 · 去 守夜塔 · 记下 1 个称呼" });
    expect(key.getAttribute("title")).toContain("从塔门出去");
  });
});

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
    expect(card.style.left).toBe("400px");

    fireEvent.click(screen.getByRole("button", { name: /复位/ }));

    expect(viewport()).toBe("translate(0px, 0px)");
    expect(screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ }).style.left).toBe("340px");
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
