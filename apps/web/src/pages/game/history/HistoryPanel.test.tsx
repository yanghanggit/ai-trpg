import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEventContext } from "../../../features/events/eventContext";
import type { GameMessage } from "../../../features/games/useGameMessages";
import { setDebugDetails } from "../../../features/viewer/useDebugDetails";
import { innFixtures } from "../../../mock/fixtures/brokenBridgeInn";
import { stageRosterOf } from "../../../mock/fixtures/stageRosters";
import HistoryPanel from "./HistoryPanel";

function message(sequence: number, extra: Partial<GameMessage> = {}): GameMessage {
  return {
    id: `m${sequence}`,
    sequence,
    clock: sequence,
    kind: "say",
    stageId: "st1",
    sourceActorId: null,
    targetActorId: null,
    payload: {},
    content: `第 ${sequence} 条`,
    createdAt: "2026-01-02T03:04:05.000Z",
    ...extra,
  };
}

const innContext = buildEventContext(
  innFixtures.active,
  stageRosterOf("dark-fantasy:broken-bridge-inn", "active"),
);

const gottSaid = message(1, {
  sourceActorId: "g1",
  targetActorId: "t1",
  content: "戈特对无名旅人说：「老兄，南边来的？」",
});

function renderPanel(
  items: GameMessage[],
  options: { context?: typeof innContext; revealNames?: boolean; revealStageNames?: boolean } = {},
) {
  const view = render(
    <HistoryPanel
      history={{
        items,
        total: items.length,
        hasMore: false,
        loadMore: () => undefined,
        loading: false,
        loadingMore: false,
      }}
      context={options.context}
      revealNames={options.revealNames}
      revealStageNames={options.revealStageNames}
    />,
  );
  return view;
}

/** jsdom 没有实现滚动，这里只关心「滚到了哪、怎么滚」。 */
function spyScroll() {
  const spy = vi.fn();
  Element.prototype.scrollIntoView = spy;
  return spy;
}

afterEach(() => {
  setDebugDetails(false);
  vi.restoreAllMocks();
});

describe("记录面板", () => {
  it("打开就落在最新一条：一次到位，不带滑动", () => {
    const scroll = spyScroll();
    renderPanel([message(1), message(2), message(3)]);

    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.calls[0]?.[0]).toMatchObject({ block: "end", behavior: "auto" });
  });

  it("又多了几条时再跟一次，这次带滑动", () => {
    const scroll = spyScroll();
    const items = [message(1), message(2)];
    const view = renderPanel(items);

    view.rerender(
      <HistoryPanel
        history={{
          items: [...items, message(3)],
          total: 3,
          hasMore: false,
          loadMore: () => undefined,
          loading: false,
          loadingMore: false,
        }}
      />,
    );

    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll.mock.calls[1]?.[0]).toMatchObject({ block: "end", behavior: "smooth" });
  });

  it("条数没变就不动滚动位置：别把正在读的人拽走", () => {
    const scroll = spyScroll();
    const items = [message(1), message(2)];
    const view = renderPanel(items);

    // 换一份同样的数据（例如别的状态刷新）：条数没变，不该再滚。
    view.rerender(
      <HistoryPanel
        history={{
          items: items.map((item) => ({ ...item })),
          total: 2,
          hasMore: true,
          loadMore: () => undefined,
          loading: false,
          loadingMore: false,
        }}
      />,
    );

    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("空流只给一句话，也没什么可滚的", () => {
    const scroll = spyScroll();
    renderPanel([]);

    expect(screen.getByText("还没有任何事件。")).toBeInTheDocument();
    expect(scroll).not.toHaveBeenCalled();
  });

  it("正文按观看者认知显示：没认出的真名换成未命名者，称呼优先", () => {
    const scroll = spyScroll();
    const view = renderPanel([gottSaid], { context: innContext });

    expect(document.querySelector(".entries > li")).toHaveTextContent("未命名者#3对无名旅人#1说");
    expect(document.querySelector(".entries > li")).not.toHaveTextContent("戈特");

    const namedContext = buildEventContext(
      innFixtures.named,
      stageRosterOf("dark-fantasy:broken-bridge-inn", "named"),
    );
    view.rerender(
      <HistoryPanel
        history={{
          items: [gottSaid],
          total: 1,
          hasMore: false,
          loadMore: () => undefined,
          loading: false,
          loadingMore: false,
        }}
        context={namedContext}
      />,
    );
    expect(document.querySelector(".entries > li")).toHaveTextContent("盐贩子#3对无名旅人#1说");
    expect(scroll).toHaveBeenCalled();
  });

  it("打开真名开关才照抄原文", () => {
    const scroll = spyScroll();
    renderPanel([gottSaid], { context: innContext, revealNames: true });

    expect(document.querySelector(".entries > li")).toHaveTextContent("戈特#3对无名旅人#1说");
    expect(scroll).toHaveBeenCalled();
  });

  it("两个真名开关各自独立：NPC 真名不揭没去过的舞台，舞台真名不揭 NPC", () => {
    spyScroll();
    const moved = message(1, {
      kind: "move",
      sourceActorId: "g1",
      stageId: "st2",
      payload: { fromStageId: "st1", toStageId: "st2" },
      content: "戈特从炉厅走进了灶房。",
    });
    const view = renderPanel([moved], { context: innContext, revealNames: true });
    const row = () => document.querySelector(".entries > li");
    expect(row()).toHaveTextContent("戈特#3从炉厅#4走进了别处。");
    expect(row()).not.toHaveTextContent("灶房");

    view.rerender(
      <HistoryPanel
        history={{
          items: [moved],
          total: 1,
          hasMore: false,
          loadMore: () => undefined,
          loading: false,
          loadingMore: false,
        }}
        context={innContext}
        revealStageNames
      />,
    );
    expect(row()).toHaveTextContent("未命名者#3从炉厅#4走进了灶房#5。");
    expect(row()).not.toHaveTextContent("戈特");
  });

  it("调试明细不受遮蔽：原始数据里仍是真名", () => {
    setDebugDetails(true);
    spyScroll();
    renderPanel([gottSaid], { context: innContext });

    expect(screen.queryByText(/戈特/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "第 1 条的数据源" }));
    const json = screen.getByRole("dialog", { name: "第 1 条的数据源" });
    expect(json).toHaveTextContent("戈特对无名旅人说");
  });
});
