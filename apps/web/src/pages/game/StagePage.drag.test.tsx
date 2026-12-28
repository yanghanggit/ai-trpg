import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { gameViewFixtures } from "../../test/gameViews";
import { equipmentFor, openMap, orderOnMeInView, renderGame } from "../../test/stagePage";
import { draftWith } from "../../test/turnDrafts";
import StagePage from "./StagePage";
import { layoutStage, passageSlotAt } from "./stage/stageView";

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

    const card = screen.getByRole("button", { name: /NPC\s*收尸人卡尔#2/ });
    // 初始排布：角色一列，按人数居中摊开。
    expect(spotOf(card)).toEqual(["304px", "98px"]);

    drag(card, 40, -20);
    expect(spotOf(card)).toEqual(["344px", "78px"]);
    // 拖完补的那一下 click 只落位置，不开角色的面板。
    expect(screen.queryByRole("dialog", { name: "角色" })).not.toBeInTheDocument();

    // 阈值之内（差一个像素）仍然是一次点击：位置不动，浮窗照开。
    fireEvent.pointerDown(card, { pointerId: 2, clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(card, { pointerId: 2, clientX: 101, clientY: 100 });
    fireEvent.click(card);
    expect(spotOf(card)).toEqual(["344px", "78px"]);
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

    const card = screen.getByRole("button", { name: /NPC\s*收尸人卡尔#2/ });
    drag(card, 60, 0);
    expect(spotOf(card)).toEqual(["364px", "98px"]);

    const reset = screen.getByRole("button", { name: /复位/ });
    expect(reset).toBeEnabled();
    fireEvent.click(reset);

    expect(spotOf(card)).toEqual(["304px", "98px"]);
  });

  it("「复位」把还没交出去的草稿一起清掉：槽回常态、卡回初始", () => {
    const discard = vi.fn();
    const draft = draftWith({
      move: {
        anchorKey: "tower-door",
        stageId: "st2",
        anchorName: "塔门",
        name: "守夜塔",
        stageSeq: 4,
        displayLabel: "未探明地点",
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

    drag(screen.getByRole("button", { name: /NPC\s*收尸人卡尔#2/ }), 40, 0);
    openMap();
    fireEvent.click(screen.getByRole("button", { name: "回到舞台" }));

    // 位置活在页面这一层，不跟着画布卸载——不然看一眼地图回来就白摆了。
    expect(spotOf(screen.getByRole("button", { name: /NPC\s*收尸人卡尔#2/ }))).toEqual([
      "344px",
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
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱#1/ });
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
      anchorName: "塔门",
      name: "守夜塔",
      stageSeq: 4,
      displayLabel: "守夜塔",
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
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱#1/ });
    dragTo(self, slot);

    // 计划写的是这一趟**去哪儿**：门只是路径，目的地有名字就写名字。
    expect(plan).toHaveBeenCalledWith({
      anchorKey: "tower-door",
      stageId: "st2",
      anchorName: "塔门",
      name: "守夜塔",
      stageSeq: 4,
      displayLabel: "守夜塔",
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
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱#1/ });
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
          anchorName: "塔门",
          name: "守夜塔",
          stageSeq: 4,
          displayLabel: "未探明地点",
        },
      }),
      planMove: plan,
    });

    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱#1/ });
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
    dragTo(screen.getByRole("button", { name: /NPC\s*收尸人卡尔#2/ }), slot);

    expect(plan).not.toHaveBeenCalled();
  });

  it("还没轮到我：门不亮，也不攒计划", () => {
    const plan = vi.fn();
    renderGame("active", { draft: draftWith(), planMove: plan });

    const slot = layout.anchors.get("tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里没有塔门");
    }
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱#1/ });
    dragTo(self, slot);

    expect(plan).not.toHaveBeenCalled();
    expect([self.style.left, self.style.top]).toEqual([`${slot.x}px`, `${slot.y}px`]);
  });

  it("换装草稿有净变化：拖到门不吸附，也不攒计划", () => {
    const plan = vi.fn();
    render(
      <StagePage
        view={gameViewFixtures.active}
        order={orderOnMeInView()}
        draft={draftWith()}
        planMove={plan}
        equipment={{ ...equipmentFor(), changed: true }}
        play={{ pending: false, onStep: vi.fn() }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    const slot = layout.anchors.get("tower-door");
    if (slot === undefined) {
      throw new Error("fixture 里没有塔门");
    }
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱#1/ });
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
        move: {
          anchorKey: "wall-gap",
          stageId: "st3",
          anchorName: "石缝",
          name: null,
          stageSeq: 5,
          displayLabel: "未探明地点",
        },
      }),
    });

    // 目的地只有展示占位；从哪扇门出去在悬停说明里。
    expect(
      screen.getByRole("button", { name: "拾骨人伊莱#1 · 去 未探明地点#5" }).getAttribute("title"),
    ).toContain("从石缝出去");
  });

  it("攒下之后：胶囊写目的地，我的卡整张嵌在槽心，不歪", () => {
    renderGame("active", {
      order: orderOnMeInView(),
      draft: draftWith({
        move: {
          anchorKey: "tower-door",
          stageId: "st2",
          anchorName: "塔门",
          name: "守夜塔",
          stageSeq: 4,
          displayLabel: "未探明地点",
        },
      }),
    });

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const slot = within(canvas).getByRole("button", { name: /联通点\s*塔门/ });
    // 胶囊写目的地；「待出发」只在可读名里。
    expect(slot).toHaveClass("passage-anchor--armed");
    expect(slot).toHaveTextContent("去 守夜塔#4");
    expect(slot).toHaveTextContent("从塔门");
    expect(slot.getAttribute("aria-label")).toContain("待出发");

    const self = within(canvas).getByRole("button", { name: /主角\s*拾骨人伊莱#1/ });
    // 嵌在槽里，不歪。
    expect(self).toHaveClass("actor-card--embedded");
    expect(self.style.getPropertyValue("--stack-tilt")).toBe("0deg");
    // 旁人的卡不歪。
    expect(
      within(canvas)
        .getByRole("button", { name: /NPC\s*收尸人卡尔#2/ })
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
          anchorName: "塔门",
          name: "守夜塔",
          stageSeq: 4,
          displayLabel: "未探明地点",
        },
      }),
      planMove: plan,
    });

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const self = within(canvas).getByRole("button", { name: /主角\s*拾骨人伊莱#1/ });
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

  it("攒下了一趟：槽和胶囊挂着它，键上写这一趟", () => {
    renderGame("active", {
      order: orderOnMeInView(),
      play: { pending: false, onStep: vi.fn() },
      draft: draftWith({
        move: {
          anchorKey: "tower-door",
          stageId: "st2",
          anchorName: "塔门",
          name: "守夜塔",
          stageSeq: 4,
          displayLabel: "未探明地点",
        },
      }),
    });

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    expect(
      within(canvas).getByRole("button", { name: /联通点\s*塔门.*待出发/ }),
    ).toBeInTheDocument();
    const key = screen.getByRole("button", { name: "拾骨人伊莱#1 · 去 守夜塔#4" });
    expect(key.getAttribute("title")).toContain("从塔门出去");
  });
});
