import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { gameViewFixtures } from "../../test/gameViews";
import { chooseFromMenu, openMap, renderGame } from "../../test/stagePage";
import GatePanel from "./panels/GatePanel";
import ZonePanel from "./panels/ZonePanel";

const roster = [
  { id: "st1", name: "鸦葬岗", stageSeq: 2, actors: [] },
  { id: "st2", name: "守夜塔", stageSeq: 4, actors: [] },
  { id: "st3", name: "封尸窖", stageSeq: 5, actors: [] },
];

describe("StagePage：区域与出口", () => {
  it("「称呼」浮窗是一张账本：一行一个签名，写我叫他什么与形态", () => {
    renderGame();

    chooseFromMenu("称呼");

    const sheet = screen.getByRole("dialog", { name: "称呼" });
    expect(within(sheet).queryByRole("table")).not.toBeInTheDocument();
    // 不铺卡片：竖直排列的行就是全部。
    expect(sheet.querySelectorAll(".slot")).toHaveLength(0);

    const rows = sheet.querySelectorAll(".names__row");
    expect(rows).toHaveLength(2);
    // 每行都带序号：内容预设的称呼与自起的称呼一样。
    expect(rows[0]).toHaveTextContent("收尸人卡尔#2");
    expect(rows[1]).toHaveTextContent("塔下那个人#8");
    expect(rows[0]).toHaveTextContent("人类:瘦高，左眼被蜡封住");
    // 称呼来源不回显。
    expect(sheet).not.toHaveTextContent("内容预设");
    expect(sheet).not.toHaveTextContent("在鸦葬岗改的");
    // 地方不在这份名单里：走过的舞台与门在世界地图上。
    expect(within(sheet).queryByText("守夜塔")).not.toBeInTheDocument();
  });

  it("区域的面板只说这处现状：上面放着什么交给画布上的屉", () => {
    const zone = gameViewFixtures.active.stage.zones.find((entry) => entry.key === "pole");
    if (zone === undefined) {
      throw new Error("fixture 里没有最高的木杆");
    }
    render(<ZonePanel zone={zone} onClose={vi.fn()} />);

    // 区域没有独立外观，面板只展示现状。
    expect(screen.getByText("杆上挂着褪色的布条")).toBeInTheDocument();
    // 与角色详情同一块面板：同尺寸，点哪个都不跳。
    expect(document.querySelector(".actor-detail")).not.toBeNull();
    // 上面放着什么不在这里重复一遍——画布上那块区域板已经摊着了。
    expect(screen.queryByText("旧骨哨")).not.toBeInTheDocument();
  });

  it("通路是一块板：门名与方向状态在标题便签上，封着的槽里放一枚锁", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const slot = within(canvas).getByRole("button", { name: /通路\s*塔门/ });
    // 槽不是卡，卡面不写方向与状态。
    expect(slot).toHaveClass("passage-gate");
    expect(slot).not.toHaveClass("card");
    expect(slot).not.toHaveTextContent("通往");
    const title = slot.closest(".gate-group")?.querySelector(".gate-title");
    expect(title).toHaveTextContent("塔门");
    expect(title).toHaveTextContent("通往 守夜塔");
    expect(title).toHaveTextContent("通着");
    expect(slot.closest(".gate-group")?.querySelector(".gate-board")).not.toBeNull();
    expect(slot.querySelector(".passage-gate__lock")).toBeNull();
    // 点板子空白处同样开这扇门的浮窗（与区域板一致）。
    fireEvent.click(within(canvas).getByRole("button", { name: "通路板 塔门" }));
    expect(screen.getByRole("dialog", { name: "塔门" })).toHaveTextContent(
      "门锁着，锁孔里塞着黑蜡。",
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "塔门" })).getByRole("button", { name: "关闭" }),
    );

    // 封着的槽有锁；没去过只写展示占位。
    const gap = within(canvas).getByRole("button", { name: /通路\s*石缝/ });
    expect(gap).toHaveClass("passage-gate--sealed");
    const gapTitle = gap.closest(".gate-group")?.querySelector(".gate-title");
    expect(gapTitle).toHaveTextContent("石缝");
    expect(gapTitle).toHaveTextContent("通往 未探明地点#5");
    expect(gapTitle).toHaveTextContent("封着");
    expect(gap.querySelector(".passage-gate__lock")).not.toBeNull();
  });

  it("有道具的区域是一块板：道具卡位摊在板上，名字便签挂在板上方", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const pole = within(canvas).getByRole("button", {
      name: "区域 最高的木杆 · 上面 1 件",
    });
    expect(pole).toHaveClass("zone-board__surface");
    expect(pole.closest(".zone-board")).not.toBeNull();
    // 名字便签挂在板上方，只是标注不是按钮。
    expect(pole.closest(".zone-group")?.querySelector(".stage-title")).toHaveTextContent(
      "最高的木杆",
    );
    expect(
      pole.closest(".zone-group")?.querySelector(".stage-title")?.closest("button"),
    ).toBeNull();
    // 板上直接摆着道具卡位，不再有侧屉与把儿。
    expect(within(canvas).queryByRole("button", { name: /最高的木杆 · 道具/ })).toBeNull();

    const item = within(canvas).getByRole("button", { name: /饰品 旧骨哨 · 放在最高的木杆上/ });
    expect(item).toHaveClass("card");
    expect(item).toHaveClass("stage-item");
    // 归属由区域板表达，卡面不再写一行「放在…上」。
    expect(item).not.toHaveTextContent("放在");
    expect(item.closest(".zone-board")).not.toBeNull();
    expect(canvas.querySelectorAll(".zone-board .stage-item")).toHaveLength(1);

    // 空区域只有一只空卡位。
    const pit = within(canvas).getByRole("button", { name: "区域 新挖的坑 · 空着" });
    expect(pit).toHaveClass("zone-board__surface");
    expect(pit.closest(".zone-board")?.classList.contains("zone-board--empty")).toBe(true);
    expect(pit.closest(".zone-group")?.querySelector(".stage-title")).toHaveTextContent("新挖的坑");
    expect(pit.closest(".zone-group")?.querySelector(".zone-board__slot--empty")).toHaveTextContent(
      "空着",
    );
    expect(pit.closest(".zone-group")?.querySelector(".stage-item")).toBeNull();

    // 空区域点开的仍是那处地方的浮窗。
    fireEvent.click(pit);
    expect(screen.getByRole("dialog", { name: "新挖的坑" })).toBeInTheDocument();
  });

  it("点区域上那件东西：开的是这件东西的详情，不绕到整处区域", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    fireEvent.click(within(canvas).getByRole("button", { name: /饰品 旧骨哨 · 放在最高的木杆上/ }));
    const item = screen.getByRole("dialog", { name: "旧骨哨" });
    expect(item).toHaveTextContent("吹起来像鸟叫");
    // 点的是牌，不是那根杆子：区域的浮窗不该跟着开。
    expect(screen.queryByRole("dialog", { name: "最高的木杆" })).not.toBeInTheDocument();

    // 点板子本身，仍是那处地方的浮窗（东西都在里面）。
    fireEvent.click(within(canvas).getByRole("button", { name: /区域\s*最高的木杆/ }));
    const sheet = screen.getByRole("dialog", { name: "最高的木杆" });
    expect(sheet).toBeInTheDocument();

    // 画布上点什么都只换不叠：关掉这一张就回到画布，不会退回刚才那件道具。
    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "旧骨哨" })).not.toBeInTheDocument();
  });

  it("通路浮窗写清名字、挂载布景与连通方向", () => {
    const gate = gameViewFixtures.active.stage.gates.find((entry) => entry.key === "wall-gap");
    if (gate === undefined) {
      throw new Error("fixture 里没有石缝");
    }
    render(<GatePanel gate={gate} onClose={vi.fn()} />);

    expect(screen.getByText("通路")).toBeInTheDocument();
    expect(screen.getByText("通往 未探明地点#5 · 封着")).toBeInTheDocument();
    // 这条通路没有布景：明确说明它是抽象连接面，不套区域/立绘。
    expect(screen.getByText("这条通路没有布景，只是抽象的连接面。")).toBeInTheDocument();
    expect(document.querySelector(".detail-side")).toBeNull();
  });

  it("通路带布景时展示布景的名字、外观与描述，且不做立绘", () => {
    const gate = gameViewFixtures.active.stage.gates.find((entry) => entry.key === "tower-door");
    if (gate === undefined) {
      throw new Error("fixture 里没有塔门通路");
    }
    render(<GatePanel gate={gate} onClose={vi.fn()} />);

    expect(screen.getByText("塔门")).toBeInTheDocument();
    expect(screen.getByText("塔门门板")).toBeInTheDocument();
    expect(screen.getByText(/道具序号 8/)).toBeInTheDocument();
    expect(screen.getByText("北墙上锁着的木门，锁孔塞着黑蜡")).toBeInTheDocument();
    expect(screen.getByText("通往 守夜塔 · 通着")).toBeInTheDocument();
    expect(document.querySelector(".detail-side")).toBeNull();
  });

  it("没去过的舞台真名：开关关着写展示占位，打开后通路、浮窗与世界地图写真名", () => {
    const { unmount } = renderGame("active", { roster });
    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const placeholderTitle = within(canvas)
      .getByRole("button", { name: /通路\s*石缝/ })
      .closest(".gate-group")
      ?.querySelector(".gate-title");
    expect(placeholderTitle).toHaveTextContent("通往 未探明地点#5");
    expect(placeholderTitle).toHaveTextContent("封着");
    unmount();

    renderGame("active", { roster, revealStageNames: true });
    const debugCanvas = screen.getByRole("region", { name: "当前舞台" });
    const gap = within(debugCanvas).getByRole("button", { name: /通路\s*石缝/ });
    const gapTitle = gap.closest(".gate-group")?.querySelector(".gate-title");
    expect(gapTitle).toHaveTextContent("通往 封尸窖");
    expect(gapTitle).toHaveTextContent("封着");
    expect(gap).toHaveAccessibleName(/通往 封尸窖 · 封着/);

    fireEvent.click(gap);
    const sheet = screen.getByRole("dialog", { name: "石缝" });
    expect(sheet).toHaveTextContent("通往 封尸窖 · 封着");

    const map = openMap();
    fireEvent.click(within(map).getByRole("button", { name: /通路\s*封尸窖/ }));
    const exit = screen.getByRole("dialog", { name: "封尸窖" });
    expect(exit).toHaveTextContent("地名");
    expect(exit).toHaveTextContent("封尸窖");
  });

  it("封着的出口照画，但点开标成过不去", () => {
    renderGame("sealed");

    const map = openMap();
    fireEvent.click(within(map).getByRole("button", { name: /封着\s*鸦葬岗/ }));

    const sheet = screen.getByRole("dialog", { name: "鸦葬岗" });
    expect(sheet).toHaveTextContent("封着——认得出，但过不去");
  });
});
