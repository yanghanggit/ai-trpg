import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { pages } from "../pages/registry";
import { entryFixtures } from "./fixtures/entry";
import { mockPackNames } from "./fixtures/game";
import { mockPages } from "./mockPages";

/** 按到轮到自己：右下角按钮变成「我的回合」颜色那一下。穿脱只在这里做得了。 */
function reachMyTurn() {
  for (let i = 0; i < 6; i += 1) {
    if (document.querySelector(".play-fab--mine") !== null) {
      return;
    }
    const [key] = screen.getAllByRole("button", { name: /^(行动|空过|播放)$/ });
    if (key === undefined) {
      return;
    }
    fireEvent.click(key);
  }
}

/** 顶部不再常驻入口：动作等入口从左下角菜单面板的菜单里选。 */
function chooseFromMenu(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: "菜单" }));
  const menu = screen.getByRole("dialog", { name: "菜单" });
  fireEvent.click(within(menu).getByRole("button", { name }));
}

describe("mock 目录", () => {
  it("与正式路由清单一一对应", () => {
    const keys = (entries: { key: string }[]) => entries.map((entry) => entry.key).sort();
    expect(keys(mockPages)).toEqual(keys(pages));
  });

  it("每个页面的每个状态都能渲染", () => {
    // 有剧本概念的页面每个剧本都要能演；没有的（入口）只要那唯一一组。
    for (const page of mockPages) {
      for (const pack of [...mockPackNames, ""]) {
        for (const state of page.statesFor(pack)) {
          const view = render(<MemoryRouter>{page.renderFixture({ pack, state })}</MemoryRouter>);
          expect(view.container.textContent?.trim()).not.toBe("");
          view.unmount();
        }
      }
    }
  });

  it("卸下只是试穿：确认提交才记一个回合，交给下一位", async () => {
    const page = mockPages.find((entry) => entry.key === "game");
    render(
      <MemoryRouter>
        {page?.renderFixture({ pack: "dark-fantasy:broken-bridge-inn", state: "active" })}
      </MemoryRouter>,
    );

    const myTurn = () => document.querySelector(".play-fab--mine") !== null;
    // 开局轮不到我：右下角按钮不是「我的回合」那一档颜色。
    expect(myTurn()).toBe(false);
    reachMyTurn();
    expect(myTurn()).toBe(true);

    // 卸下一件开局穿着的衣服：读数进草稿，回合还没过去——颜色仍是「我的」。
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: /湿透的旧斗篷/ }));
    // 圆键从「空过」换成「提交」，仍是暖色那一档（还能按）。
    expect(await screen.findByRole("button", { name: /提交/ })).toBeInTheDocument();
    expect(myTurn()).toBe(true);

    // 提交：一次提交就是一个回合，颜色于是交给下一位。
    fireEvent.click(screen.getByRole("button", { name: /提交/ }));
    await waitFor(() => {
      expect(myTurn()).toBe(false);
    });
    // 详情还开着（提交不需要关它），圆键回到「行动」。
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();
  });

  it("提交之后：详情不关、记录多一条，外观泡泡先不弹", async () => {
    const page = mockPages.find((entry) => entry.key === "game");
    render(
      <MemoryRouter>
        {page?.renderFixture({ pack: "dark-fantasy:broken-bridge-inn", state: "active" })}
      </MemoryRouter>,
    );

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

    // 卸下：先只是试穿，事件流还是 36 条。
    reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: /湿透的旧斗篷/ }));
    expect(await screen.findByText("试穿中")).toBeInTheDocument();

    // 外观泡泡的触发先关掉：换装只改详情里的读数与记录，不往牌桌上弹。
    expect(document.querySelector(".bubble")).toBeNull();

    // 试穿中的那件已经回到第一行手牌。
    expect(screen.getByRole("button", { name: /湿透的旧斗篷/ })).toBeInTheDocument();

    // 提交：事件流里补一条脱装（正式端还多一条外观，那是模型的产物）。
    fireEvent.click(screen.getByRole("button", { name: /提交/ }));
    fireEvent.click(await screen.findByRole("button", { name: "记录（1 条未读）" }));

    const log = screen.getByRole("dialog", { name: "记录" });
    expect(within(log).getByText("已载入 37 / 37 条")).toBeInTheDocument();
    // 补的就是那一条脱装：滚到最后，最后一行是它，后面没有跟着外观行。
    const rows = [...log.querySelectorAll(".entries > li")];
    expect(rows.at(-1)).toHaveTextContent("卸下了湿透的旧斗篷（护甲）");
    expect(rows.at(-1)).not.toHaveTextContent("可见外观变了");
  });

  it("牌库那层只读，卸下走手牌那张主角卡：卡仍落在第一行", async () => {
    const page = mockPages.find((entry) => entry.key === "game");
    render(
      <MemoryRouter>
        {page?.renderFixture({ pack: "dark-fantasy:broken-bridge-inn", state: "active" })}
      </MemoryRouter>,
    );

    // 换装只在玩家自己的回合里做：先把回合推到主角头上，再把当前行拨到空的 II。
    reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /第 II 行，0 张/ }));
    expect(screen.getByText("这一行还没有牌")).toBeInTheDocument();

    // 牌库里点开的主角卡是快照：只列名字，没有「卸下」。
    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "我的牌" });
    fireEvent.click(within(deck).getByRole("button", { name: /主角 无名旅人/ }));
    const snapshot = screen.getByRole("dialog", { name: "角色详情" });
    expect(within(snapshot).queryByText("卸下")).not.toBeInTheDocument();

    // 点已装备件是这一件的详情（只读），压在快照上。
    fireEvent.click(within(snapshot).getByRole("button", { name: /湿透的旧斗篷/ }));
    const item = screen.getByRole("dialog", { name: "湿透的旧斗篷" });
    expect(item).toHaveTextContent("格挡 1");
    expect(within(item).queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    fireEvent.click(within(snapshot).getByRole("button", { name: "关闭" }));
    fireEvent.click(within(deck).getByRole("button", { name: "关闭" }));

    // 回到牌桌：切回第一行，在主角卡里卸下——行不会停在拨过去的那一行。
    fireEvent.click(screen.getByRole("button", { name: /第 I 行，3 张/ }));
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: /湿透的旧斗篷/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /第 I 行，4 张/ })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /第 II 行，0 张/ })).not.toHaveClass(
      "menu-panel__row--active",
    );
    expect(document.querySelector('[data-hand-card="湿透的旧斗篷"]')).not.toBeNull();
  });

  it("连续卸两件再提交：槽位、手牌、属性与未读一次对齐", async () => {
    const page = mockPages.find((entry) => entry.key === "game");
    render(
      <MemoryRouter>
        {page?.renderFixture({ pack: "dark-fantasy:broken-bridge-inn", state: "active" })}
      </MemoryRouter>,
    );

    reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });

    // 第一次试穿：护甲卸下，格挡 1 → 0。
    fireEvent.click(within(detail).getByRole("button", { name: /湿透的旧斗篷/ }));
    await within(detail).findByText("试穿中");
    expect(within(detail).getByText("属性").closest("div")).toHaveTextContent("格挡 0-1");

    // 第二次试穿：饰品也卸下，草稿累加（两条差异）。
    fireEvent.click(within(detail).getByRole("button", { name: /灰羊毛围巾/ }));
    await waitFor(() => {
      expect(within(detail).getByText("试穿中").closest("p")).toHaveTextContent("护甲 卸下");
    });
    expect(within(detail).getByText("试穿中").closest("p")).toHaveTextContent("饰品 卸下");

    // 提交：一次一个回合；槽位清空、两件都回手牌、属性留在提交后的值。
    fireEvent.click(screen.getByRole("button", { name: /提交/ }));
    await waitFor(() => {
      expect(screen.queryByText("试穿中")).not.toBeInTheDocument();
    });
    expect(within(detail).getByText("护甲").closest("div")).toHaveTextContent("护甲—");
    expect(within(detail).getByText("饰品").closest("div")).toHaveTextContent("饰品—");
    expect(within(detail).getByText("属性").closest("div")).toHaveTextContent("格挡 0");
    expect(within(detail).getByText("属性").closest("div")).not.toHaveTextContent("-1");
    // 两件都回到手牌，未读跟着两条穿脱记录走，圆键交给下一位。
    expect(screen.getByRole("button", { name: /湿透的旧斗篷/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /灰羊毛围巾/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "记录（2 条未读）" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /行动/ })).toBeInTheDocument();
  });

  it("卸下武器之后，动作清单里就没有挥击了", async () => {
    const page = mockPages.find((entry) => entry.key === "game");
    render(
      <MemoryRouter>
        {page?.renderFixture({ pack: "dark-fantasy:crow-grave", state: "active" })}
      </MemoryRouter>,
    );

    const openActions = () => {
      chooseFromMenu("动作");
      return screen.getByRole("dialog", { name: "可用动作" });
    };

    // 提着拾骨钩：挥击由它借出来，来源写在行上。
    const armed = openActions();
    expect(within(armed).getByText("装备 · 拾骨钩")).toBeInTheDocument();
    fireEvent.click(within(armed).getByRole("button", { name: "关闭" }));

    // 卸下来：动作清单跟着换一份，挥击那一行消失，固有动作还在。
    reachMyTurn();
    // 拾骨钩已经装备：手牌里没有它，进角色详情点槽位就是卸下，再收起详情。
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const me = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(me).getByRole("button", { name: /拾骨钩/ }));
    // 试穿即时改读数：草稿里武器槽已经空了；角色详情留着，关掉就放弃。
    expect(await screen.findByText("试穿中")).toBeInTheDocument();

    const bare = openActions();
    expect(within(bare).queryByText("装备 · 拾骨钩")).not.toBeInTheDocument();
    expect(within(bare).queryByText("用装备的武器攻击同舞台目标")).not.toBeInTheDocument();
    expect(within(bare).getByText("留在原地")).toBeInTheDocument();
  });

  it("指向了一个没写过数据的剧本时，退回本页第一组", () => {
    // 存储里留着一个已经不存在的剧本名：页面照常能看，只是演的是默认那一组。
    const page = mockPages.find((entry) => entry.key === "game");
    const known = page?.statesFor("dark-fantasy:broken-bridge-inn") ?? [];

    expect(page?.packFor("nope:gone")).toBe("dark-fantasy:broken-bridge-inn");
    expect(page?.statesFor("nope:gone")).toEqual(known);
  });

  it("入口列出的剧本与局内能演的剧本是同一份", () => {
    // 这一条就是两个页面之间的衔接：入口选了什么，局内就得有那个剧本的数据，
    // 否则点「开始游戏」会落到一个说明页上。
    expect([...entryFixtures.ready.packs].sort()).toEqual([...mockPackNames].sort());
    for (const pack of entryFixtures.ready.packs) {
      expect(mockPages.find((page) => page.key === "game")?.statesFor(pack)).toContain("active");
    }
  });
});
