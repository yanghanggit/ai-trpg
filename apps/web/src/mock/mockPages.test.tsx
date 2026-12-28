import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { setRevealNames } from "../features/viewer/useRevealNames";
import { setRevealStageNames } from "../features/viewer/useRevealStageNames";
import { layoutStage } from "../pages/game/stage/stageView";
import { pages } from "../pages/registry";
import { gameActions } from "./fixtures/actions";
import { bellMonasteryFixtures } from "./fixtures/bellMonastery";
import { gameVariants } from "./fixtures/game";
import { mockPages } from "./mockPages";

// 真名开关是浏览器本地偏好：一个用例打开它，不该漏到下一个。
afterEach(() => {
  setRevealNames(false);
  setRevealStageNames(false);
});

/** 目录里演局内的一屏：一个剧本一页。 */
const gamePage = (key: string) => {
  const page = mockPages.find((entry) => entry.key === key);
  if (page === undefined) {
    throw new Error(`目录里没有 ${key} 那一屏`);
  }
  return page;
};

/** 关掉当前弹出来的事件弹窗：这些旧用例只关心棋局，不逐条读事件。 */
async function dismissEvents() {
  for (let i = 0; i < 20; i += 1) {
    const dialog = screen.queryByRole("dialog", { name: /^事件：/ });
    if (dialog === null) {
      return;
    }
    const next = within(dialog).queryByRole("button", { name: /下一个|知道了/ });
    if (next === null) {
      return;
    }
    fireEvent.click(next);
    await waitFor(() => undefined);
  }
}

/** 按到轮到自己：一下推一步，每步等假服务器的作业终态，按到我的回合颜色就停。 */
async function reachMyTurn() {
  for (let i = 0; i < 8; i += 1) {
    await dismissEvents();
    if (document.querySelector(".play-fab--mine") !== null) {
      return;
    }
    const key = document.querySelector<HTMLButtonElement>(".play-fab");
    if (key === null) {
      return;
    }
    if (key.disabled) {
      await waitFor(() => {
        expect(document.querySelector(".play-fab")).not.toBeDisabled();
      });
      continue;
    }
    fireEvent.click(key);
    await waitFor(() => {
      expect(document.querySelector(".play-fab")).not.toBeDisabled();
    });
  }
}

/** 顶部不再常驻入口：动作等入口从左缘那条菜单窄键滑出的侧板里选。 */
/** 摊开某只锚点的屉：点卡右缘那枚件数。默认就开着，所以这里只在收着时补一下。 */
function openTray(canvas: HTMLElement, anchorName: string) {
  const pull = within(canvas).getByRole("button", {
    name: new RegExp(`^${anchorName} · 道具`),
  });
  if (pull.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(pull);
  }
}

function chooseFromMenu(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: "菜单" }));
  const menu = screen.getByRole("dialog", { name: "菜单" });
  fireEvent.click(
    within(menu).getByRole("button", {
      name: typeof name === "string" ? new RegExp(`^${name}`) : name,
    }),
  );
}

/** 把一张卡拖到画布上的某个世界坐标：按「它还差多少」给像素位移。 */
function dragTo(card: HTMLElement, to: { x: number; y: number }) {
  const from = { x: Number.parseFloat(card.style.left), y: Number.parseFloat(card.style.top) };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  fireEvent.pointerDown(card, { pointerId: 7, clientX: 200, clientY: 200, button: 0 });
  fireEvent.pointerMove(card, { pointerId: 7, clientX: 200 + dx, clientY: 200 + dy });
  fireEvent.pointerUp(card, { pointerId: 7, clientX: 200 + dx, clientY: 200 + dy });
}

/** 一按「推动」走一步；按到我这一步，攒下的称呼才落账。 */
async function pressUntil(name: RegExp, count = 1) {
  for (let i = 0; i < 6; i += 1) {
    if (screen.queryAllByRole("button", { name }).length >= count) {
      return;
    }
    const key = document.querySelector(".play-fab");
    if (!(key instanceof HTMLElement)) {
      throw new Error("这一屏没有推动键");
    }
    fireEvent.click(key);
    await waitFor(() => {
      expect(document.querySelector(".play-fab")).not.toBeDisabled();
    });
    await dismissEvents();
  }
  expect(screen.getAllByRole("button", { name })).toHaveLength(count);
}

describe("mock 目录", () => {
  it("每一屏都挂在正式端真有的那一页上", () => {
    for (const entry of mockPages) {
      expect(pages.some((page) => page.key === entry.page)).toBe(true);
    }
    // 深链接键在这一层唯一。
    expect(new Set(mockPages.map((entry) => entry.key)).size).toBe(mockPages.length);
    expect(mockPages.map((entry) => entry.key)).toEqual([
      "entry-auth",
      "entry-lobby",
      "entry-new",
      "entry-continue",
      "entry-load",
      "game-inn",
      "game-bell",
      "game-crow",
    ]);
  });

  it("每一屏的每个状态都能渲染", () => {
    for (const page of mockPages) {
      for (const state of page.states) {
        const view = render(<MemoryRouter>{page.renderFixture(state.name)}</MemoryRouter>);
        expect(view.container.textContent?.trim()).not.toBe("");
        view.unmount();
      }
    }
  });

  it("每屏的每个状态在 mock 的假服务器里都有投影与动作清单", () => {
    // 目录里的链接直接指到这些状态，少一份数据点进去就是白屏。
    for (const page of mockPages) {
      if (page.script === undefined) {
        continue;
      }
      for (const state of page.states) {
        expect(gameVariants[page.script]?.[state.name]).toBeDefined();
        expect(gameActions[page.script]?.[state.name]).toBeDefined();
      }
    }
  });

  it("入口各层只测页面：主要动作都留在原地，不跳局内", async () => {
    const findEntry = (key: string) => {
      const page = mockPages.find((entry) => entry.key === key);
      if (page === undefined) {
        throw new Error(`目录里没有 ${key} 那一屏`);
      }
      return page;
    };

    const auth = findEntry("entry-auth");
    const authView = render(<MemoryRouter>{auth.renderFixture("ready")}</MemoryRouter>);
    fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "player" } });
    fireEvent.change(screen.getByLabelText("口令"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    expect(screen.getByRole("heading", { name: "身份确认" })).toBeInTheDocument();
    authView.unmount();

    const lobby = findEntry("entry-lobby");
    const lobbyView = render(<MemoryRouter>{lobby.renderFixture("ready")}</MemoryRouter>);
    for (const button of [/开始新游戏/, /继续游戏/, /读取旧存档/, /退出登录/]) {
      fireEvent.click(screen.getByRole("button", { name: button }));
      expect(screen.getByRole("heading", { name: "玩家大厅" })).toBeInTheDocument();
    }
    lobbyView.unmount();

    const newGame = findEntry("entry-new");
    const newView = render(<MemoryRouter>{newGame.renderFixture("ready")}</MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "创建新局并开始" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "创建新局并开始" })).toBeEnabled();
    });
    expect(screen.getByRole("heading", { name: "开始新游戏" })).toBeInTheDocument();
    newView.unmount();

    const continuePage = findEntry("entry-continue");
    const continueView = render(<MemoryRouter>{continuePage.renderFixture("ready")}</MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "继续 断桥客栈" }));
    expect(screen.getByRole("heading", { name: "继续游戏" })).toBeInTheDocument();
    continueView.unmount();

    const load = findEntry("entry-load");
    const loadView = render(<MemoryRouter>{load.renderFixture("pickSnapshot")}</MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "选择快照 20260412T093000Z" }));
    fireEvent.click(screen.getByRole("button", { name: "读取此存档" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "读取此存档" })).toBeEnabled();
    });
    expect(screen.getByRole("heading", { name: "读取旧存档" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "当前舞台" })).toBeNull();
    loadView.unmount();
  });

  it("局内菜单的「存档」能存出新存档，列表只读没有读档入口", async () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    chooseFromMenu("存档");
    const dialog = screen.getByRole("dialog", { name: "存档" });
    expect(within(dialog).queryByText(/快照|到达客栈|v\d/)).toBeNull();
    expect(within(dialog).getByText("已有存档")).toBeInTheDocument();
    expect(dialog.querySelectorAll(".saves__row")).toHaveLength(2);
    expect(dialog.querySelector(".saves__row")?.textContent).toContain("断桥客栈的故事");
    expect(within(dialog).queryByRole("button", { name: /读取|读档/ })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "存档" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "存档" })).toBeEnabled();
    });
    expect(within(dialog).getByText("已存档")).toBeInTheDocument();
    expect(dialog.querySelectorAll(".saves__row")).toHaveLength(3);
    expect(dialog.querySelector(".saves__row")?.textContent).toContain("断桥客栈的故事");
  });

  /** 确认换装：收起详情，再按右下那颗「换装」，一次一个回合。 */
  async function commitWear(detail: HTMLElement) {
    if (screen.queryByRole("dialog", { name: "角色" }) !== null) {
      fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));
    }
    // 一次按下就是一步。
    fireEvent.click(screen.getByRole("button", { name: /换装/ }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /换装/ })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(document.querySelector(".play-fab")).not.toBeDisabled();
    });
    await dismissEvents();
  }

  /**
   * 卸下身上的一件：点开那张卡，在明细里按「卸下」，再关掉明细退回角色详情。
   *
   * 明细是叠在角色详情上的另一层，关掉之后角色详情是新挂的一份：返回它，
   * 别继续用旧引用（旧节点已经从文档里拿掉了）。
   */
  function unequipWorn(name: string): HTMLElement {
    const me = screen.getByRole("dialog", { name: "角色" });
    fireEvent.click(within(me).getByRole("button", { name: new RegExp(name) }));
    const item = screen.getByRole("dialog", { name });
    fireEvent.click(within(item).getByRole("button", { name: "卸下" }));
    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    return screen.getByRole("dialog", { name: "角色" });
  }

  it("卸下只改草稿：回合还在我手上，圆键变成「换装」", async () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    const myTurn = () => document.querySelector(".play-fab--mine") !== null;
    // 开局轮不到我：右下角按钮不是「我的回合」那一档颜色。
    expect(myTurn()).toBe(false);
    await reachMyTurn();
    expect(myTurn()).toBe(true);

    // 点身上的一件先开明细；明细里那颗「卸下」只改草稿，不烧回合。
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = unequipWorn("旧斗篷");
    expect(detail.querySelector('[data-worn-slot="armor"] .card--worn-empty')).not.toBeNull();
    expect(myTurn()).toBe(true);
    expect(screen.getByRole("button", { name: /换装/ })).toBeInTheDocument();

    // 交出去：回合交给下一位。
    await commitWear(detail);
    await waitFor(() => {
      expect(myTurn()).toBe(false);
    });
  });

  it("卸下并确认之后：脱装与外观各记一条，外观泡泡先不弹", async () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    // 进这一局时已有的 36 条不算未读。
    fireEvent.click(screen.getByRole("button", { name: "记录" }));
    expect(
      within(screen.getByRole("dialog", { name: "记录" })).getByText("已载入 36 / 36 条"),
    ).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "记录" })).getByRole("button", {
        name: "关闭",
      }),
    );

    // 确认落账：脱装一条，外观重算一条。
    await reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    unequipWorn("旧斗篷");
    await commitWear(screen.getByRole("dialog", { name: "角色" }));
    await waitFor(() => {
      // 推到我的回合时温娜与戈特各留下一批事件（共 4 条），再加这次换装的 2 条。
      expect(screen.getByRole("button", { name: "记录（6 条未读）" })).toBeInTheDocument();
    });

    // 外观泡泡的开关在 hook 里且暂时关着。
    expect(document.querySelector(".bubble")).toBeNull();

    expect(screen.getByRole("button", { name: /旧斗篷/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "记录（6 条未读）" }));
    const log = screen.getByRole("dialog", { name: "记录" });
    expect(within(log).getByText("已载入 42 / 42 条")).toBeInTheDocument();
    const rows = [...log.querySelectorAll(".entries > li")];
    expect(rows.at(-2)).toHaveTextContent("卸下了旧斗篷（护甲）");
    expect(rows.at(-1)).toHaveTextContent("可见外观变了");
  });

  it("两件各改一次草稿，确认只走一个回合、事实按槽各一条并重算外观", async () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    await reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    // 两件各脱一次：每次都只改草稿。
    unequipWorn("旧斗篷");
    unequipWorn("灰羊毛围巾");
    await commitWear(screen.getByRole("dialog", { name: "角色" }));

    expect(document.querySelector(".play-fab")).not.toBeNull();
    // 推到我的回合那 4 条加上这次换装的 3 条。
    expect(screen.getByRole("button", { name: "记录（7 条未读）" })).toBeInTheDocument();
  });

  it("卸下走画布上那张主角卡：卸下的那件回第一行，行不会被留在空行", async () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    // 换装只在玩家自己的回合里做：先把回合推到主角头上，再把当前行拨到空的 II。
    await reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /第 II 行，0 张/ }));
    expect(screen.getByText("这一行还没有牌")).toBeInTheDocument();

    // 牌里只有道具：主角不跟着牌一起整理。
    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "牌库" });
    expect(within(deck).queryByRole("button", { name: /主角/ })).not.toBeInTheDocument();
    fireEvent.click(within(deck).getByRole("button", { name: "关闭" }));

    // 主角卡在画布上：点开角色详情，点开身上那件，明细里按「卸下」。
    fireEvent.click(screen.getByRole("button", { name: /主角 无名旅人/ }));
    const detail = unequipWorn("旧斗篷");
    await commitWear(detail);

    // 回第一行：那一行里有它，且当前行被拨回 I。
    await waitFor(() => {
      expect(document.querySelector('[data-hand-card="旧斗篷"]')).not.toBeNull();
    });
    expect(screen.getByRole("button", { name: /第 I 行/ })).toHaveClass("seat-key--active");
    expect(screen.getByRole("button", { name: /第 II 行，0 张/ })).not.toHaveClass(
      "seat-key--active",
    );
  });

  it("卡面上的状态数：自己的照写，别人的要打开完整信息才写", () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("yard")}</MemoryRouter>);

    // 后院那场雨在身上挂着：自己的卡一直写得出。别人的卡面读同一个开关（见 StagePage 用例）。
    const self = screen.getByRole("button", { name: /主角 无名旅人/ });
    expect(self.querySelector(".card__status-count")).toHaveTextContent("1");
  });

  it("卸下一件：槽位、手牌、属性与未读一次对齐，回合交给下一位", async () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    await reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = unequipWorn("旧斗篷");

    await waitFor(() => {
      expect(detail.querySelector('[data-worn-slot="armor"] .card--worn-empty')).not.toBeNull();
    });
    expect(within(detail).getByText("属性").closest("div")).toHaveTextContent("格挡 0");
    await commitWear(detail);
    expect(screen.getByRole("button", { name: /旧斗篷/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "记录（6 条未读）" })).toBeInTheDocument();
    expect(document.querySelector(".play-fab")).not.toBeNull();
  });

  it("卸下武器之后，动作清单里就没有挥击了", async () => {
    render(<MemoryRouter>{gamePage("game-crow").renderFixture("graveyard")}</MemoryRouter>);

    const openActions = () => {
      chooseFromMenu("当前可用动作");
      return screen.getByRole("dialog", { name: "可用动作" });
    };

    // 挥击由武器借出，来源写在行上。
    const armed = openActions();
    expect(within(armed).getByText("武器 · 拾骨钩")).toBeInTheDocument();
    fireEvent.click(within(armed).getByRole("button", { name: "关闭" }));

    // 卸下来之后动作清单换一份：挥击消失，固有动作还在。
    await reachMyTurn();
    // 拾骨钩已装备，手牌里没有它：在角色详情里点开它，明细里按「卸下」。
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const me = unequipWorn("拾骨钩");
    await commitWear(me);

    const bare = openActions();
    expect(within(bare).queryByText("武器 · 拾骨钩")).not.toBeInTheDocument();
    expect(within(bare).queryByText("用装备的武器攻击同舞台目标")).not.toBeInTheDocument();
    expect(within(bare).getByText("留在原地")).toBeInTheDocument();
  });

  it("改名走假服务器：卡面换成自己给的称呼，重名时标题仍写称呼", async () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);
    // 旅人是生客：两个人还是未命名者。
    expect(screen.getByRole("button", { name: /NPC\s*未命名者#2/ })).toBeInTheDocument();

    const rename = (card: RegExp, name: string) => {
      fireEvent.click(screen.getByRole("button", { name: card }));
      const sheet = screen.getByRole("dialog", { name: "角色" });
      // 还没起名字：称呼是未命名者，标题上直接写「可改名」；序号已在名字里，小字不重复。
      expect(within(sheet).getByText("可改名")).toBeInTheDocument();
      expect(within(sheet).getByText("角色")).toBeInTheDocument();
      fireEvent.click(within(sheet).getByRole("button", { name: /^改名：/ }));
      fireEvent.change(within(screen.getByRole("dialog", { name: "改名" })).getByRole("textbox"), {
        target: { value: name },
      });
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "改名" })).getByRole("button", { name: "记下" }),
      );
    };

    // 轮不到我就写不了：先按到自己这一步。
    await reachMyTurn();

    // 记下只是攒进这一回合：卡面不动，按「推动」才交出去。
    rename(/NPC\s*未命名者#2/, "掌柜的");
    expect(screen.getByRole("button", { name: /NPC\s*掌柜的/ })).toBeInTheDocument();
    await pressUntil(/NPC\s*掌柜的/);

    // 起过名字之后，标题上那句「可改名」就换成「已改名」；序号改挂在小字后面。
    fireEvent.click(screen.getByRole("button", { name: /NPC\s*掌柜的/ }));
    const renamed = screen.getByRole("dialog", { name: "角色" });
    expect(within(renamed).queryByText("可改名")).toBeNull();
    expect(within(renamed).getByText("已改名")).toBeInTheDocument();
    expect(within(renamed).getByText("角色#2")).toBeInTheDocument();
    fireEvent.click(within(renamed).getByRole("button", { name: "关闭" }));

    // 同一个称呼再记给另一个人：重名合法，卡面都不拼序号；称呼账上按序号分得清。
    await reachMyTurn();
    rename(/NPC\s*未命名者#3/, "掌柜的");
    await pressUntil(/NPC\s*掌柜的/);

    chooseFromMenu("称呼");
    const names = screen.getByRole("dialog", { name: "称呼" });
    expect(
      [...names.querySelectorAll(".names__row")].map((row) =>
        row.querySelector(".names__name")?.textContent?.trim(),
      ),
    ).toEqual(["掌柜的#2", "掌柜的#3"]);
  });

  it("拖自己的卡进卡槽、再按「推动」：走一趟，换到走到的那一屏", async () => {
    const page = gamePage("game-bell");
    render(<MemoryRouter>{page.renderFixture("coffin")}</MemoryRouter>);

    // 棺材里只有一条路。
    const layout = layoutStage(bellMonasteryFixtures.coffin.stage);
    const slot = layout.anchors.get("coffin-mouth");
    if (slot === undefined) {
      throw new Error("fixture 里没有棺盖");
    }
    dragTo(screen.getByRole("button", { name: /主角\s*无名者/ }), slot);

    // 攒下了，尚未提交。
    expect(screen.getByRole("button", { name: /联通点\s*棺盖.*待出发/ })).toBeInTheDocument();
    // 键上写的是目的地：墓园还没去过，所以只有展示占位；从哪扇门出去在悬停说明里。
    expect(
      screen.getByRole("button", { name: /无名者 · 去 未探明地点/ }).getAttribute("title"),
    ).toContain("从棺盖出去");

    fireEvent.click(screen.getByRole("button", { name: /无名者 · 去 未探明地点/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /舞台\s*墓园/ })).toBeInTheDocument(),
    );
    // 到了墓园那一屏：三个人都在，计划也清了。
    expect(screen.getByRole("button", { name: /NPC\s*未命名者#8/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /待出发/ })).not.toBeInTheDocument();
  });

  it("几个舞台同时推进：键上列几个人，别处那两位只有 ??", () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("lanes")}</MemoryRouter>);

    // 本舞台那位我叫得出名字；灶房与后院的人不在眼前，重名合并成 ?? ×2。
    const key = screen.getByRole("button", { name: "温娜 · ?? ×2 · 行动" });
    expect(key.getAttribute("title")).toBe("按下去走他们这几步");

    // 锚点上有道具：每件一张卡，单行摊在卡右侧的屉里。
    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const hearth = within(canvas).getByRole("button", { name: "交互点 炉膛 · 上面 2 件" });
    expect(hearth).toHaveClass("anchor-card");
    // 屉默认摊开：道具一件一张卡，单行排在各只锚点卡右侧的屉里。
    expect(canvas.querySelectorAll(".anchor-tray__item")).toHaveLength(3);
    openTray(canvas, "炉膛");
    openTray(canvas, "柜台");
    expect(canvas.querySelectorAll(".anchor-tray__item")).toHaveLength(3);
    // 把儿在卡右缘，上面写件数；一件也写。
    expect(within(canvas).getByRole("button", { name: "炉膛 · 道具 2 件" })).toHaveTextContent("2");
    expect(within(canvas).getByRole("button", { name: "柜台 · 道具 1 件" })).toHaveTextContent("1");
    expect(within(canvas).getByRole("button", { name: "特殊道具 火钳 · 放在炉膛上" })).toHaveClass(
      "anchor-tray__item",
    );
    const wood = within(canvas).getByRole("button", { name: "材料 半湿的柴 · 放在炉膛上" });
    expect(
      within(canvas).getByRole("button", { name: "特殊道具 封口的陶罐 · 放在柜台上" }),
    ).toBeInTheDocument();

    // 点其中一件：直接开那件的详情，不经过清单。
    fireEvent.click(wood);
    const detail = screen.getByRole("dialog", { name: "半湿的柴" });
    expect(screen.queryByRole("dialog", { name: "炉膛" })).not.toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));

    // 点锚点卡：开这处交互点的详情；同层面板，不是模态。
    fireEvent.click(hearth);
    const sheet = screen.getByRole("dialog", { name: "炉膛" });
    expect(sheet.tagName).toBe("SECTION");
    expect(sheet.closest("dialog")).toBeNull();
  });

  it("每屏的状态就是那个剧本 fixture 的记录，剧本名写在屏上", () => {
    expect(
      mockPages
        .filter((entry) => entry.page === "game")
        .map((entry) => [entry.key, entry.script, entry.states.map((state) => state.name)]),
    ).toEqual([
      [
        "game-inn",
        "dark-fantasy:broken-bridge-inn",
        ["active", "ready", "packed", "changed", "named", "sameName", "kitchen", "lanes", "yard"],
      ],
      ["game-bell", "dark-fantasy:bell-monastery", ["coffin", "graveyard"]],
      ["game-crow", "dark-fantasy:crow-grave", ["graveyard", "watchtower", "cellar"]],
    ]);
    expect(mockPages.find((entry) => entry.key === "entry")?.script).toBeUndefined();
  });

  it("记录默认按观看者认知遮蔽真名：没认出的人写成未命名者", () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    fireEvent.click(screen.getByRole("button", { name: "记录" }));
    const log = screen.getByRole("dialog", { name: "记录" });
    expect(log).toHaveTextContent(/未命名者#3对无名旅人说/);
    expect(log).not.toHaveTextContent("戈特");
    const names = [...log.querySelectorAll(".content-name")].map((node) => node.textContent);
    expect(names).toContain("未命名者#2");
    expect(names).toContain("无名旅人");
  });

  it("记录：打开真名开关才写世界里的真名", () => {
    setRevealNames(true);
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    fireEvent.click(screen.getByRole("button", { name: "记录" }));
    const log = screen.getByRole("dialog", { name: "记录" });
    expect(log).toHaveTextContent(/戈特对无名旅人说/);
  });

  it("真名开关：卡面改写真名，NPC 面板多一行「真名」", () => {
    setRevealNames(true);
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("named")}</MemoryRouter>);

    // 旅人叫他俩「掌柜的」「盐贩子」，名单给的是真名。
    expect(screen.getByRole("button", { name: /NPC\s*温娜/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /NPC\s*温娜/ }));

    const detail = screen.getByRole("dialog", { name: "角色" });
    expect(within(detail).getByText("真名")).toBeInTheDocument();
    expect(within(detail).getAllByText("温娜").length).toBeGreaterThan(0);
    // 旅人自己起过称呼的这位，标题上挂「已改名」，序号挂在小字后面。
    expect(within(detail).getByText("已改名")).toBeInTheDocument();
    expect(within(detail).queryByText("可改名")).toBeNull();
    expect(within(detail).getByText("角色#2")).toBeInTheDocument();
  });

  it("真名开关：称呼账在称呼下面补真名，播放键也写得出别处的人", () => {
    setRevealNames(true);
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("named")}</MemoryRouter>);

    chooseFromMenu("称呼");
    const sheet = screen.getByRole("dialog", { name: "称呼" });
    expect(within(sheet).getByText("真名 温娜")).toBeInTheDocument();
    expect(within(sheet).getByText("真名 戈特")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));

    // 灶房与后院那两个没起过称呼：名单里有真名，键上就不写 `??`。
    expect(document.querySelector(".play-fab")?.textContent).toContain("温娜 行动");
  });

  it("舞台真名开关：通道口从展示占位改为世界里的舞台真名", () => {
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("active")}</MemoryRouter>);

    const kitchenDoor = screen.getByRole("button", { name: /联通点\s*灶房门/ });
    expect(kitchenDoor).toHaveTextContent("未探明地点#5 · 通着");

    chooseFromMenu("系统设置");
    const settings = screen.getByRole("dialog", { name: "系统设置" });
    fireEvent.click(within(settings).getByRole("checkbox", { name: /显示没去过的舞台真名/ }));
    fireEvent.click(within(settings).getByRole("button", { name: "关闭" }));

    expect(kitchenDoor).toHaveTextContent("灶房 · 通着");
  });

  it("真名开关：播放键写别处那两个人，不再合并成 ?? ×2", () => {
    setRevealNames(true);
    render(<MemoryRouter>{gamePage("game-inn").renderFixture("lanes")}</MemoryRouter>);

    const fab = document.querySelector(".play-fab");
    expect(fab?.textContent).toContain("烧火的伙计");
    expect(fab?.textContent).toContain("看院子的");
    expect(fab?.textContent).not.toContain("??");
  });
});
