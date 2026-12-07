import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { pages } from "../pages/registry";
import { mockPages } from "./mockPages";
import { MockGame } from "./pages/game";

/** 目录里演局内的那一屏：一个剧本一页，这里只有断桥客栈。 */
const gamePage = () => {
  const page = mockPages.find((entry) => entry.key === "game-inn");
  if (page === undefined) {
    throw new Error("目录里没有断桥客栈那一屏");
  }
  return page;
};

/** 按到轮到自己：一下推一步，按到右下角那颗键变成我的回合颜色就停。 */
function reachMyTurn() {
  for (let i = 0; i < 8; i += 1) {
    if (document.querySelector(".play-fab--mine") !== null) {
      return;
    }
    const key = document.querySelector<HTMLButtonElement>(".play-fab");
    if (key === null || key.disabled) {
      return;
    }
    fireEvent.click(key);
  }
}

/** 顶部不再常驻入口：动作等入口从左缘那条菜单窄键打开的菜单里选。 */
function chooseFromMenu(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: "菜单" }));
  const menu = screen.getByRole("dialog", { name: "菜单" });
  fireEvent.click(within(menu).getByRole("button", { name }));
}

describe("mock 目录", () => {
  it("每一屏都挂在正式端真有的那一页上", () => {
    for (const entry of mockPages) {
      expect(pages.some((page) => page.key === entry.page)).toBe(true);
    }
    // 深链接键在这一层唯一：一屏一件事，剧本写在各屏自己身上。
    expect(new Set(mockPages.map((entry) => entry.key)).size).toBe(mockPages.length);
    expect(mockPages.map((entry) => entry.page)).toEqual(["entry", "game"]);
  });

  it("每一屏的每个状态都能渲染", () => {
    for (const page of mockPages) {
      for (const state of page.states) {
        const view = render(<MemoryRouter>{page.renderFixture(state)}</MemoryRouter>);
        expect(view.container.textContent?.trim()).not.toBe("");
        view.unmount();
      }
    }
  });

  it("入口页只测入口：按「开始游戏」留在原地，不跳局内", async () => {
    const entry = mockPages.find((page) => page.key === "entry");
    if (entry === undefined) {
      throw new Error("目录里没有入口那一屏");
    }
    render(<MemoryRouter>{entry.renderFixture("ready")}</MemoryRouter>);

    fireEvent.click(screen.getByRole("button", { name: "开始游戏" }));

    // 建局成功只是让按钮回到可用；这一屏还是入口，没有换到局内的画布。
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "开始游戏" })).toBeEnabled();
    });
    expect(screen.getByRole("heading", { name: "入口" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "当前舞台" })).toBeNull();
  });

  /** 交掉这一身：收起详情，再按右下那颗「更新外观」，一次一个回合。 */
  async function commitWear(detail: HTMLElement) {
    if (screen.queryByRole("dialog", { name: "角色详情" }) !== null) {
      fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));
    }
    // 一次按下就是一步：「谁 + 做什么」。
    fireEvent.click(screen.getByRole("button", { name: /更新外观/ }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /更新外观/ })).not.toBeInTheDocument();
    });
  }

  it("卸下是真落账：回合还在我手上，圆键变成「更新外观」", async () => {
    render(<MemoryRouter>{gamePage().renderFixture("active")}</MemoryRouter>);

    const myTurn = () => document.querySelector(".play-fab--mine") !== null;
    // 开局轮不到我：右下角按钮不是「我的回合」那一档颜色。
    expect(myTurn()).toBe(false);
    reachMyTurn();
    expect(myTurn()).toBe(true);

    // 点已装备的一件：真的脱下（护甲那行空了），但这条编辑不烧回合。
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: /旧斗篷/ }));
    expect(within(detail).getByText("护甲").closest("div")).toHaveTextContent("护甲—");
    expect(myTurn()).toBe(true);
    // 圆键此刻就是「更新外观」；面板还能接着拨。
    expect(screen.getByRole("button", { name: /更新外观/ })).toBeInTheDocument();

    // 交出去：回合交给下一位。
    await commitWear(detail);
    await waitFor(() => {
      expect(myTurn()).toBe(false);
    });
  });

  it("卸下之后：详情不关、记录多一条，外观泡泡先不弹", async () => {
    render(<MemoryRouter>{gamePage().renderFixture("active")}</MemoryRouter>);

    // 先看一遍记录：进这一局时已有的 36 条不算未读。记录挂在屏幕右缘。
    fireEvent.click(screen.getByRole("button", { name: "记录" }));
    expect(
      within(screen.getByRole("dialog", { name: "记录" })).getByText("已载入 36 / 36 条"),
    ).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "记录" })).getByRole("button", {
        name: "关闭",
      }),
    );

    // 卸下落账：一次提交就把事件流推到 37 条。
    reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: /旧斗篷/ }));
    await commitWear(detail);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "记录（1 条未读）" })).toBeInTheDocument();
    });

    // 外观泡泡的触发先关掉：换装只改详情里的读数与记录，不往牌桌上弹。
    expect(document.querySelector(".bubble")).toBeNull();

    // 卸下的那件已经回到第一行手牌。
    expect(screen.getByRole("button", { name: /旧斗篷/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "记录（1 条未读）" }));
    const log = screen.getByRole("dialog", { name: "记录" });
    expect(within(log).getByText("已载入 37 / 37 条")).toBeInTheDocument();
    // 补的就是那一条脱装：滚到最后，最后一行是它，后面没有跟着外观行。
    const rows = [...log.querySelectorAll(".entries > li")];
    expect(rows.at(-1)).toHaveTextContent("卸下了旧斗篷（护甲）");
    expect(rows.at(-1)).not.toHaveTextContent("可见外观变了");
  });

  it("两件各是一次编辑，交出去只走一个回合、事实按件记两条", async () => {
    render(<MemoryRouter>{gamePage().renderFixture("active")}</MemoryRouter>);

    reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    // 两件各脱一次：每次都是一次真落账的编辑。
    fireEvent.click(within(detail).getByRole("button", { name: /旧斗篷/ }));
    fireEvent.click(within(detail).getByRole("button", { name: /灰羊毛围巾/ }));
    await commitWear(detail);

    // 两条事实、一个回合：圆键已经交给下一位，未读也是两条。
    expect(screen.getByRole("button", { name: /行动/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "记录（2 条未读）" })).toBeInTheDocument();
  });

  it("卸下走画布上那张主角卡：卸下的那件回第一行，行不会被留在空行", async () => {
    render(<MemoryRouter>{gamePage().renderFixture("active")}</MemoryRouter>);

    // 换装只在玩家自己的回合里做：先把回合推到主角头上，再把当前行拨到空的 II。
    reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /第 II 行，0 张/ }));
    expect(screen.getByText("这一行还没有牌")).toBeInTheDocument();

    // 牌里只有道具：主角不跟着牌一起整理。
    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "我的牌" });
    expect(within(deck).queryByRole("button", { name: /主角/ })).not.toBeInTheDocument();
    fireEvent.click(within(deck).getByRole("button", { name: "关闭" }));

    // 主角卡在画布上：点开角色详情，点已装备件就是卸下，再按「更新外观」交出去。
    fireEvent.click(screen.getByRole("button", { name: /主角 无名旅人/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: /旧斗篷/ }));
    await commitWear(detail);

    // 卸下的那件落到第一行（3 → 4），当前行跟着拨回第一行。
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /第 I 行，4 张/ })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /第 II 行，0 张/ })).not.toHaveClass(
      "seat-key--active",
    );
    expect(document.querySelector('[data-hand-card="旧斗篷"]')).not.toBeNull();
  });

  it("卸下一件：槽位、手牌、属性与未读一次对齐，回合交给下一位", async () => {
    render(<MemoryRouter>{gamePage().renderFixture("active")}</MemoryRouter>);

    reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });

    // 点一下就是一次真落账：护甲那行空了，格挡跟着从 1 变 0。
    fireEvent.click(within(detail).getByRole("button", { name: /旧斗篷/ }));
    await waitFor(() => {
      expect(within(detail).getByText("护甲").closest("div")).toHaveTextContent("护甲—");
    });
    expect(within(detail).getByText("属性").closest("div")).toHaveTextContent("格挡 0");
    await commitWear(detail);
    // 它回到手牌，未读跟着那一条穿脱记录走，圆键交给下一位。
    expect(screen.getByRole("button", { name: /旧斗篷/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "记录（1 条未读）" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /行动/ })).toBeInTheDocument();
  });

  it("卸下武器之后，动作清单里就没有挥击了", async () => {
    // 鸦葬岗还没登记成目录里的一屏；这份用例只压页面与 mock 的假服务器。
    render(
      <MemoryRouter>
        <MockGame pack="dark-fantasy:crow-grave" state="active" />
      </MemoryRouter>,
    );

    const openActions = () => {
      chooseFromMenu("动作");
      return screen.getByRole("dialog", { name: "可用动作" });
    };

    // 提着拾骨钩：挥击由它借出来，来源写在行上。
    const armed = openActions();
    expect(within(armed).getByText("武器 · 拾骨钩")).toBeInTheDocument();
    fireEvent.click(within(armed).getByRole("button", { name: "关闭" }));

    // 卸下来：确认之后动作清单跟着换一份，挥击那一行消失，固有动作还在。
    reachMyTurn();
    // 拾骨钩已经装备：手牌里没有它，进角色详情点槽位就是卸下，再落账。
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const me = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(me).getByRole("button", { name: /拾骨钩/ }));
    await commitWear(me);

    const bare = openActions();
    expect(within(bare).queryByText("武器 · 拾骨钩")).not.toBeInTheDocument();
    expect(within(bare).queryByText("用装备的武器攻击同舞台目标")).not.toBeInTheDocument();
    expect(within(bare).getByText("留在原地")).toBeInTheDocument();
  });

  it("断桥客栈那一屏的状态就是它的 fixture 记录", () => {
    // 状态名同时是深链接：加一个剧本里的样子，就多一个可以直接打开的链接。
    expect(gamePage().states).toEqual(["active", "packed", "changed", "kitchen", "yard"]);
    expect(gamePage().script).toBe("dark-fantasy:broken-bridge-inn");
  });
});
