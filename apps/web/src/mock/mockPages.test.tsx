import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { pages } from "../pages/registry";
import { entryFixtures } from "./fixtures/entry";
import { mockPackNames } from "./fixtures/game";
import { mockPages } from "./mockPages";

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

  it("换装记的是自己的回合：轮到自己时，换完就轮到下一位", () => {
    const page = mockPages.find((entry) => entry.key === "game");
    render(
      <MemoryRouter>
        {page?.renderFixture({ pack: "dark-fantasy:broken-bridge-inn", state: "active" })}
      </MemoryRouter>,
    );

    const markerOf = () =>
      [...document.querySelectorAll(".card--now .card__title")].map((node) => node.textContent);
    // 开局计数 1/0/0：轮到掌柜的。两下播放之后三人都是 1，按名次轮到旅人自己。
    expect(markerOf()).toEqual(["掌柜的"]);
    for (const button of screen.getAllByRole("button", { name: "播放" })) {
      fireEvent.click(button);
    }
    expect(markerOf()).toEqual(["无名旅人"]);

    // 换一件衣服：本地翻读数，同时记一个自己的回合——▶ 于是交给下一位。
    fireEvent.click(screen.getByRole("button", { name: "背包" }));
    const bag = screen.getByRole("dialog", { name: "背包" });
    fireEvent.click(within(bag).getByRole("button", { name: /干羊毛斗篷/ }));
    fireEvent.click(screen.getByRole("button", { name: "装备" }));

    expect(markerOf()).toEqual(["掌柜的"]);
    // 换上的那件与围巾都在身上：背包里两处角标。
    expect(within(bag).getAllByText("穿着")).toHaveLength(2);
  });

  it("换装往记录里补一行：穿脱那条", () => {
    const page = mockPages.find((entry) => entry.key === "game");
    render(
      <MemoryRouter>
        {page?.renderFixture({ pack: "dark-fantasy:broken-bridge-inn", state: "active" })}
      </MemoryRouter>,
    );

    const openLog = () => {
      fireEvent.click(screen.getByRole("button", { name: "记录" }));
      return screen.getByRole("dialog", { name: "记录" });
    };
    expect(within(openLog()).getByText("已载入 36 / 36 条")).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "记录" })).getByRole("button", {
        name: "关闭",
      }),
    );

    // 换一件：本地翻读数之外，事件流里补两条——正式端一次提交就写这两行。
    fireEvent.click(screen.getByRole("button", { name: "背包" }));
    const bag = screen.getByRole("dialog", { name: "背包" });
    fireEvent.click(within(bag).getByRole("button", { name: /干羊毛斗篷/ }));
    fireEvent.click(screen.getByRole("button", { name: "装备" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "干羊毛斗篷" })).getByRole("button", {
        name: "关闭",
      }),
    );
    fireEvent.click(within(bag).getByRole("button", { name: "关闭" }));

    const log = openLog();
    expect(within(log).getByText("已载入 37 / 37 条")).toBeInTheDocument();
    // 补的就是那一条穿脱：滚到最后，最后一行是它，后面没有跟着外观行。
    // （外观那条不在这里补：重算是模型的事，mock 没有模型，编一段只会与投影打架。）
    const rows = [...log.querySelectorAll(".entries > li")];
    expect(rows.at(-1)).toHaveTextContent("穿上了干羊毛斗篷（护甲）");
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
      fireEvent.click(screen.getByRole("button", { name: "动作" }));
      return screen.getByRole("dialog", { name: "动作" });
    };

    // 提着拾骨钩：挥击由它借出来，来源写在行上。
    const armed = openActions();
    expect(within(armed).getByText("装备 · 拾骨钩")).toBeInTheDocument();
    fireEvent.click(within(armed).getByRole("button", { name: "关闭" }));

    // 卸下来：动作清单跟着换一份，挥击那一行消失，固有动作还在。
    fireEvent.click(screen.getByRole("button", { name: "背包" }));
    const bag = screen.getByRole("dialog", { name: "背包" });
    fireEvent.click(within(bag).getByRole("button", { name: /拾骨钩/ }));
    fireEvent.click(screen.getByRole("button", { name: "卸下" }));
    fireEvent.click(within(bag).getByRole("button", { name: "关闭" }));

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
