import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AnnounceDialog from "./AnnounceDialog";

describe("AnnounceDialog", () => {
  function renderDialog({
    message = "",
    audience = ["未命名者", "未命名者"],
    blockedReason = null,
    onConfirm = vi.fn(),
    onClose = vi.fn(),
  }: {
    message?: string;
    audience?: string[];
    blockedReason?: string | null;
    onConfirm?: (message: string) => void;
    onClose?: () => void;
  } = {}) {
    render(
      <AnnounceDialog
        message={message}
        stageName="炉厅"
        audience={audience}
        blockedReason={blockedReason}
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );
    return { onConfirm, onClose };
  }

  it("谁听得见：这一舞台与在场的人，认不出真名就写未命名者", () => {
    renderDialog();
    const panel = screen.getByRole("dialog", { name: "写这一句" });
    expect(within(panel).getByText("炉厅")).toBeInTheDocument();
    expect(within(panel).getByText("未命名者 · 未命名者")).toBeInTheDocument();
  });

  it("这一舞台只有我：听见那一行直说", () => {
    renderDialog({ audience: [] });
    expect(screen.getByText("这一舞台只有你")).toBeInTheDocument();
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
});
