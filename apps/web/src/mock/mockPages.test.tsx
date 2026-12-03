import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { pages } from "../pages/registry";
import { entryFixtures } from "./fixtures/entry";
import { mockPackNames } from "./fixtures/game";
import { mockPages } from "./mockPages";

/** 按到轮到自己：卡上出现 ▶ 的那一下就是我的回合。穿脱只在这里做得了。 */
function reachMyTurn() {
  for (let i = 0; i < 6; i += 1) {
    if (document.querySelector(".card--self.card--now") !== null) {
      return;
    }
    const [key] = screen.getAllByRole("button", { name: /^(行动|空过|播放)$/ });
    if (key === undefined) {
      return;
    }
    fireEvent.click(key);
  }
}

/** 顶部不再常驻入口：动作等入口从左下角「本人」面板的菜单里选。 */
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

  it("卸下记的是自己的回合：轮到自己时，卸完就轮到下一位", () => {
    const page = mockPages.find((entry) => entry.key === "game");
    render(
      <MemoryRouter>
        {page?.renderFixture({ pack: "dark-fantasy:broken-bridge-inn", state: "active" })}
      </MemoryRouter>,
    );

    const markerOf = () =>
      [...document.querySelectorAll(".card--now .card__title")].map((node) => node.textContent);
    // 手牌只画「主角 + 道具」：开局轮不到我，所以没有带 ▶ 的卡。
    expect(markerOf()).toEqual([]);
    reachMyTurn();
    expect(markerOf()).toEqual(["无名旅人"]);

    // 卸下一件开局穿着的衣服：本地翻读数，同时记一个自己的回合——▶ 于是交给下一位。
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: /湿透的旧斗篷/ }));
    // 卸下不关角色详情：人还站在装备栏前。
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));

    // 轮不到我：手牌上没有带 ▶ 的卡（NPC 不再有卡）。
    expect(markerOf()).toEqual([]);
  });

  it("卸下之后：详情不关、记录多一条、卡上冒一个泡泡", () => {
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

    // 卸下：本地翻读数之外，事件流里补一条脱装（正式端还多一条外观，那是模型的产物）。
    reachMyTurn();
    fireEvent.click(screen.getByRole("button", { name: /主角/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    fireEvent.click(within(detail).getByRole("button", { name: /湿透的旧斗篷/ }));

    // 卡上的泡泡说的是卸下之后的外观。
    expect(document.querySelector(".bubble")).toHaveTextContent("只穿着贴身的旧衬衣");

    // 详情不关：点关闭回棋盘；记录上多了一条，未读数跟着涨。
    fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "记录（1 条未读）" }));

    const log = screen.getByRole("dialog", { name: "记录" });
    expect(within(log).getByText("已载入 37 / 37 条")).toBeInTheDocument();
    // 补的就是那一条脱装：滚到最后，最后一行是它，后面没有跟着外观行。
    const rows = [...log.querySelectorAll(".entries > li")];
    expect(rows.at(-1)).toHaveTextContent("卸下了湿透的旧斗篷（护甲）");
    expect(rows.at(-1)).not.toHaveTextContent("可见外观变了");
  });

  it("卸下武器之后，动作清单里就没有挥击了", () => {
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
    fireEvent.click(within(me).getByRole("button", { name: "关闭" }));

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
