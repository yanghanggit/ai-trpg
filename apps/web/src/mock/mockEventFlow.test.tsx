import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { mockPages } from "./mockPages";

const inn = mockPages.find((page) => page.key === "game-inn");

function page() {
  if (inn === undefined) {
    throw new Error("目录里没有断桥客栈那一屏");
  }
  return inn;
}

async function playOnce(expectedNote: RegExp) {
  const key = document.querySelector<HTMLButtonElement>(".play-fab");
  if (key === null) {
    throw new Error("这一屏没有推动键");
  }
  fireEvent.click(key);
  // 点击立刻弹回合弹窗，事件先压住。
  expect(key).toBeDisabled();
  const running = screen.getByRole("dialog", { name: "回合进行中" });
  expect(running).toHaveTextContent(expectedNote);
  expect(screen.queryByRole("dialog", { name: /^事件：/ })).not.toBeInTheDocument();
  await waitFor(() => {
    expect(document.querySelector(".play-fab")).not.toBeDisabled();
    expect(screen.queryByRole("dialog", { name: "回合进行中" })).not.toBeInTheDocument();
  });
}

async function openPopup(name: RegExp) {
  return screen.findByRole("dialog", { name });
}

function advancePopup(dialog: HTMLElement) {
  const next = within(dialog).queryByRole("button", { name: /下一个|知道了/ });
  if (next === null) {
    throw new Error("事件弹窗没有下一个/知道了");
  }
  fireEvent.click(next);
}

describe("mock 的事件弹窗流程", () => {
  it("轮到旅人：部署卡牌推进，先弹玩家回合的事件，再推 NPC 弹它的事件", async () => {
    render(<MemoryRouter>{page().renderFixture("ready")}</MemoryRouter>);

    // 进局停在 36 条基线：历史不弹窗，右下角已经是我的回合。
    expect(document.querySelector(".event-dialog")).toBeNull();
    expect(document.querySelector(".play-fab--mine")).not.toBeNull();

    // 部署：卸下旧斗篷（只改草稿），再一并交出去。
    fireEvent.click(screen.getByRole("button", { name: /主角 无名旅人#1/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
        name: /旧斗篷/,
      }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "旧斗篷" })).getByRole("button", { name: "卸下" }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "旧斗篷" })).getByRole("button", { name: "关闭" }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色详情" })).getByRole("button", {
        name: "关闭",
      }),
    );

    await playOnce(/正在提交你的回合/);

    // 玩家回合的事件：卸下与外观重算各一条，逐个翻。
    const unequip = await openPopup(/^事件：卸下$/);
    expect(unequip).toHaveTextContent("无名旅人#1卸下了旧斗篷（护甲）。");
    expect(unequip.querySelector('[data-portrait-actor="t1"]')).not.toBeNull();
    advancePopup(unequip);

    const appearance = await openPopup(/^事件：外观$/);
    expect(appearance).toHaveTextContent("可见外观变了");
    expect(within(appearance).getByRole("button", { name: "知道了" })).toBeInTheDocument();
    advancePopup(appearance);
    expect(screen.queryByRole("dialog", { name: /^事件：/ })).not.toBeInTheDocument();

    // 推进 NPC：温娜的回合先出一句对话、再出一条环境变化。
    await playOnce(/正在执行.*回合/);
    const dialogue = await openPopup(/^事件：对话$/);
    expect(dialogue).toHaveTextContent("未命名者#2对无名旅人#1说：「火要灭了，谁去添把柴。」");
    expect(dialogue).not.toHaveTextContent("温娜");
    advancePopup(dialogue);

    const ambient = await openPopup(/^事件：环境$/);
    expect(ambient.querySelector(".event-dialog--scene")).not.toBeNull();
    expect(ambient).toHaveTextContent("炉火又矮下去一截");
    advancePopup(ambient);

    // 再推戈特：耳语与等待，各用对应的弹窗。
    await playOnce(/正在执行.*回合/);
    const whisper = await openPopup(/^事件：耳语$/);
    expect(whisper).toHaveTextContent("未命名者#3对无名旅人#1耳语");
    expect(whisper).not.toHaveTextContent("戈特");
    advancePopup(whisper);
    const wait = await openPopup(/^事件：等待$/);
    expect(wait).toHaveTextContent("留在原地");
    advancePopup(wait);
  });
});
