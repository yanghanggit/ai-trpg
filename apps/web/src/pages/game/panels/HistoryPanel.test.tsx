import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameMessage } from "../../../features/games/useGameMessages";
import HistoryPanel from "./HistoryPanel";

function message(sequence: number): GameMessage {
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
  };
}

function renderPanel(items: GameMessage[]) {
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
});
