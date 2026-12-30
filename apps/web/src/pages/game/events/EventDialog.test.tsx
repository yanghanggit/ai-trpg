import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { EventDisplayMode } from "../../../features/events/eventContext";
import type { GameMessage } from "../../../features/games/useGameMessages";
import { innFixtures } from "../../../mock/fixtures/brokenBridgeInn";
import { stageRosterOf } from "../../../mock/fixtures/stageRosters";
import StagePage from "../StagePage";

function message(sequence: number, kind: string, extra: Partial<GameMessage> = {}): GameMessage {
  return {
    id: `evt-${sequence}`,
    sequence,
    turnClock: sequence,
    kind,
    stageId: "st1",
    sourceActorId: null,
    targetActorId: null,
    payload: {},
    content: "",
    createdAt: "2026-02-01T21:00:00.000Z",
    ...extra,
  };
}

const roster = stageRosterOf("dark-fantasy:broken-bridge-inn", "active");

type EventFlags = { revealNames?: boolean; revealStageNames?: boolean };

function renderWithEvents(
  messages: readonly GameMessage[],
  baseline: number,
  mode: EventDisplayMode = "viewer",
  flags: EventFlags = {},
) {
  const view = innFixtures.active;
  const element = (
    list: readonly GameMessage[],
    displayMode: EventDisplayMode,
    nextFlags: EventFlags,
  ) => (
    <StagePage
      view={view}
      roster={roster}
      revealNames={nextFlags.revealNames}
      revealStageNames={nextFlags.revealStageNames}
      renderActions={() => null}
      renderHistory={() => null}
      events={{ messages: list, baseline, mode: displayMode }}
    />
  );
  const result = render(element(messages, mode, flags));
  return {
    rerender: (
      next: readonly GameMessage[],
      displayMode: EventDisplayMode = mode,
      nextFlags: EventFlags = flags,
    ) => result.rerender(element(next, displayMode, nextFlags)),
    unmount: () => result.unmount(),
  };
}

describe("事件弹窗", () => {
  it("基线之前的历史不弹；新增事件按序排队，未知 kind 有兜底", () => {
    const history = [
      message(1, "say", { sourceActorId: "w1", content: "温娜对无名旅人说：「旧事。」" }),
      message(2, "wait", { sourceActorId: "t1", content: "旧等待。" }),
    ];
    const { rerender } = renderWithEvents(history, 2);
    expect(screen.queryByRole("dialog", { name: /^事件：/ })).not.toBeInTheDocument();

    rerender([
      ...history,
      message(3, "made_up_kind", { sourceActorId: "w1", content: "一件没登记过的事。" }),
      message(4, "say", {
        sourceActorId: "w1",
        targetActorId: "t1",
        content: "温娜对无名旅人说：「火要灭了。」",
      }),
    ]);

    const fallback = screen.getByRole("dialog", { name: "事件：made_up_kind" });
    expect(within(fallback).getByText("一件没登记过的事。")).toBeInTheDocument();
    expect(within(fallback).getByText("还有 1 条")).toBeInTheDocument();
    expect(fallback.querySelector('[data-event-category="generic"]')).not.toBeNull();

    fireEvent.click(within(fallback).getByRole("button", { name: "下一个" }));

    const dialogue = screen.getByRole("dialog", { name: "事件：对话" });
    // 玩家视角：真名换成未命名者，立绘位取说话人。
    expect(dialogue).toHaveTextContent("未命名者#2对无名旅人说：「火要灭了。」");
    expect(dialogue).not.toHaveTextContent("温娜");
    expect(dialogue.querySelector('[data-portrait-actor="w1"]')).not.toBeNull();
    expect(within(dialogue).getByText("最后一条")).toBeInTheDocument();

    fireEvent.click(within(dialogue).getByRole("button", { name: "知道了" }));
    expect(screen.queryByRole("dialog", { name: /^事件：/ })).not.toBeInTheDocument();
  });

  it("玩家视角隐藏不属于我的私有事件与别处的事；上帝视角全放", () => {
    const secret = message(3, "whisper", {
      sourceActorId: "w1",
      targetActorId: "g1",
      content: "温娜对戈特耳语：别让他听见。",
    });
    const elsewhere = message(4, "environment_change", {
      stageId: "st2",
      content: "灶房的水响了。",
    });
    renderWithEvents([secret, elsewhere], 0);
    expect(screen.queryByRole("dialog", { name: /^事件：/ })).not.toBeInTheDocument();

    // 同一批消息在上帝视角下有特化弹窗，而且事件摘要放行。
    const full = renderWithEvents([secret, elsewhere], 0, "full");
    const first = screen.getByRole("dialog", { name: "事件：耳语" });
    expect(first).toHaveTextContent("温娜对戈特耳语");
    fireEvent.click(within(first).getByRole("button", { name: "跳过全部" }));
    expect(screen.queryByRole("dialog", { name: /^事件：/ })).not.toBeInTheDocument();
    full.rerender([
      secret,
      elsewhere,
      message(5, "say", { sourceActorId: "w1", content: "温娜开口。" }),
    ]);
    expect(screen.getByRole("dialog", { name: "事件：对话" })).toHaveTextContent("温娜开口");
  });

  it("跳过全部会清空队列；无人物事件左边放舞台位，仍是同一副版式", () => {
    const { rerender } = renderWithEvents([], 0);
    rerender([
      message(1, "environment_change", { content: "炉火暗了一截。" }),
      message(2, "say", {
        sourceActorId: "w1",
        targetActorId: "t1",
        content: "温娜对无名旅人说：「添柴。」",
      }),
    ]);

    const ambient = screen.getByRole("dialog", { name: "事件：环境" });
    expect(ambient.querySelector(".event-dialog--scene")).not.toBeNull();
    expect(ambient.querySelector(".event-portrait")).toBeNull();
    expect(ambient.querySelector(".event-scene__name")).toHaveTextContent("炉厅");
    expect(within(ambient).getByText("还有 1 条")).toBeInTheDocument();

    fireEvent.click(within(ambient).getByRole("button", { name: "跳过全部" }));
    expect(screen.queryByRole("dialog", { name: /^事件：/ })).not.toBeInTheDocument();
  });

  it("两个真名开关各自独立：事件弹窗的结构化名字随开关放宽", () => {
    const move = message(1, "move", {
      sourceActorId: "w1",
      stageId: "st2",
      payload: { fromStageId: "st1", toStageId: "st2" },
      content: "温娜从炉厅走进了灶房。",
    });

    const names = renderWithEvents([], 0, "viewer", { revealNames: true });
    names.rerender([move], "viewer", { revealNames: true });
    expect(screen.getByRole("dialog", { name: "事件：移动" })).toHaveTextContent(
      "温娜从炉厅走进了别处。",
    );
    expect(screen.getByRole("dialog", { name: "事件：移动" })).not.toHaveTextContent("灶房");

    names.rerender([move], "viewer", { revealNames: true, revealStageNames: true });
    expect(screen.getByRole("dialog", { name: "事件：移动" })).toHaveTextContent(
      "温娜从炉厅走进了灶房。",
    );
    names.unmount();

    const stages = renderWithEvents([], 0, "viewer", { revealStageNames: true });
    stages.rerender([move], "viewer", { revealStageNames: true });
    const byStages = screen.getByRole("dialog", { name: "事件：移动" });
    expect(byStages).toHaveTextContent("未命名者#2从炉厅走进了灶房。");
    expect(byStages).not.toHaveTextContent("温娜");
  });

  it("不同类别挑不同弹窗：移动标两端、死亡给倒下的人留立绘位", () => {
    const { rerender } = renderWithEvents([], 0);
    rerender([
      message(1, "move", {
        sourceActorId: "w1",
        stageId: "st2",
        payload: { fromStageId: "st1", toStageId: "st2" },
        content: "温娜从炉厅走进了灶房。",
      }),
      message(2, "death", {
        targetActorId: "g1",
        content: "戈特倒下了。",
      }),
    ]);

    const move = screen.getByRole("dialog", { name: "事件：移动" });
    expect(move.querySelector('[data-event-category="movement"]')).not.toBeNull();
    expect(move).toHaveTextContent("炉厅");
    expect(move).toHaveTextContent("别处");

    fireEvent.click(within(move).getByRole("button", { name: "下一个" }));
    const death = screen.getByRole("dialog", { name: "事件：死亡" });
    expect(death.querySelector('[data-portrait-actor="g1"]')).not.toBeNull();
    expect(death).toHaveTextContent("未命名者#3倒下了。");
  });
});
