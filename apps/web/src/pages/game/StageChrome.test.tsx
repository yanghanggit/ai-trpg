import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StageNoticeLines } from "./StageChrome";

describe("StageNoticeLines", () => {
  it("降级提示用 status，不抢成失败，可以收掉", () => {
    const onDismiss = vi.fn();
    render(
      <StageNoticeLines
        items={[{ tone: "degraded", message: "回合已落账，但外观未重算（渲染超时）" }]}
        onDismiss={onDismiss}
      />,
    );

    const line = screen.getByRole("status");
    expect(line).toHaveTextContent("回合已落账，但外观未重算（渲染超时）");
    expect(line).toHaveClass("game__notice-fact");
    fireEvent.click(screen.getByRole("button", { name: "收掉这条提示" }));
    expect(onDismiss).toHaveBeenCalledWith(0);
  });

  it("规则拒绝可收掉；设施故障与视图过期保留", () => {
    const onDismiss = vi.fn();
    render(
      <StageNoticeLines
        items={[
          { tone: "rejected", message: "这一步不合规" },
          { tone: "unavailable", message: "服务暂不可用" },
          { tone: "stale", message: "视图已过期，重读后再推进" },
        ]}
        onDismiss={onDismiss}
      />,
    );

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(3);
    expect(alerts[0]).toHaveClass("game__notice-error--note");
    expect(alerts[1]).not.toHaveClass("game__notice-error--note");
    expect(alerts[2]).toHaveClass("game__notice-error--note");
    expect(screen.getAllByRole("button", { name: "收掉这条提示" })).toHaveLength(1);
  });
});
