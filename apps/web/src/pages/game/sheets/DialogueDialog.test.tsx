import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DialogueDialog from "./DialogueDialog";

describe("DialogueDialog", () => {
  function renderDialog({
    kind = "say" as const,
    message = "",
    targetLabel = "#2 卡尔",
    blockedReason = null,
    onConfirm = vi.fn(),
    onClose = vi.fn(),
  }: {
    kind?: "say" | "whisper";
    message?: string;
    targetLabel?: string;
    blockedReason?: string | null;
    onConfirm?: (message: string) => void;
    onClose?: () => void;
  } = {}) {
    render(
      <DialogueDialog
        kind={kind}
        message={message}
        targetLabel={targetLabel}
        blockedReason={blockedReason}
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );
    return { onConfirm, onClose };
  }

  it("对谁说与谁听得见：说话是这一舞台的人，耳语只有他", () => {
    const { unmount } = render(
      <DialogueDialog
        kind="say"
        message=""
        targetLabel="#2 卡尔"
        blockedReason={null}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("#2 卡尔")).toBeInTheDocument();
    expect(screen.getByText("这一舞台上的人")).toBeInTheDocument();
    unmount();

    render(
      <DialogueDialog
        kind="whisper"
        message=""
        targetLabel="#2 卡尔"
        blockedReason={null}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("只有他")).toBeInTheDocument();
  });

  it("写进去按「确定」才交出去；「关闭」就是不写", () => {
    const { onConfirm, onClose } = renderDialog({ message: "旧的那一句" });
    const field: HTMLTextAreaElement = screen.getByRole("textbox", { name: "要说的内容" });
    expect(field.value).toBe("旧的那一句");

    fireEvent.change(field, { target: { value: "今夜谁都别上楼" } });
    // 改在面板里，没按「确定」之前不往外走。
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    expect(onConfirm).toHaveBeenCalledWith("今夜谁都别上楼");

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("此刻写不了：输入与「确定」都停着，理由写在面板里", () => {
    renderDialog({ blockedReason: "正在提交这一回合" });
    expect(screen.getByRole("textbox", { name: "要说的内容" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "确定" })).toBeDisabled();
    expect(screen.getByText("正在提交这一回合")).toBeInTheDocument();
  });

  it("标题就是这个动作的名字", () => {
    renderDialog({ kind: "whisper" });
    const panel = screen.getByRole("dialog", { name: "耳语" });
    expect(within(panel).getByRole("heading", { name: "耳语" })).toBeInTheDocument();
  });
});
