import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import TurnRunningDialog from "./TurnRunningDialog";

it("回合弹窗居中阻塞：显示转圈与进度，按 ESC 不关闭", () => {
  render(<TurnRunningDialog progress="第 3/4 轮" />);

  const dialog = screen.getByRole("dialog", { name: "回合进行中" });
  expect(dialog).toHaveTextContent("第 3/4 轮");
  expect(dialog).toHaveTextContent("完成后会自动刷新");
  expect(dialog.querySelector(".busy-dialog__spinner")).not.toBeNull();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();

  const cancel = new Event("cancel", { cancelable: true });
  fireEvent(dialog, cancel);
  expect(cancel.defaultPrevented).toBe(true);
});
