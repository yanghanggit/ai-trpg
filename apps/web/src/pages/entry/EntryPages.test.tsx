import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ContinuePage from "./ContinuePage";
import LoadPage from "./LoadPage";
import LobbyPage from "./LobbyPage";
import LoginPage from "./LoginPage";
import NewGamePage from "./NewGamePage";
import type { EntryGameSummary, EntrySnapshot, RestoreSnapshotRequest } from "./types";

const identity = { username: "player", displayName: "玩家" };

const game: EntryGameSummary = {
  slug: "broken-bridge-inn",
  name: "断桥客栈",
  contentVersion: "dark-fantasy",
  status: "active",
  turnClock: 12,
  roundClock: 3,
  updatedAt: "2026-04-12T09:30:00.000Z",
};

const snapshot: EntrySnapshot = {
  snapshotId: "20260412T093000Z",
  createdAt: "2026-04-12T09:30:00.000Z",
  action: "到达客栈",
  dbVersion: 12,
  contentVersion: "dark-fantasy",
  parts: 5,
};

describe("入口各层", () => {
  it("Layer 1：提交登录表单并把账号口令交给回调", async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(<LoginPage data={{ hint: "测试提示" }} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByLabelText("用户名"), { target: { value: " player " } });
    fireEvent.change(screen.getByLabelText("口令"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    expect(await screen.findByRole("button", { name: "登录" })).toBeEnabled();
    expect(onSubmit).toHaveBeenCalledWith({ username: "player", password: "123" });
    expect(screen.getByText("测试提示")).toBeInTheDocument();
  });

  it("Layer 1：登录失败时显示错误并恢复按钮", async () => {
    render(
      <LoginPage
        data={{}}
        onSubmit={async () => {
          throw new Error("用户名或密码不正确");
        }}
      />,
    );

    fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "player" } });
    fireEvent.change(screen.getByLabelText("口令"), { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("用户名或密码不正确");
    expect(screen.getByRole("button", { name: "登录" })).toBeEnabled();
  });

  it("Layer 2：显示用户身份，四个入口交给回调", async () => {
    const handlers = {
      onNewGame: vi.fn(),
      onContinue: vi.fn(),
      onLoad: vi.fn(),
      onExit: vi.fn(async () => undefined),
    };
    render(<LobbyPage identity={identity} {...handlers} />);

    expect(screen.getByText("player（玩家）")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /开始新游戏/ }));
    fireEvent.click(screen.getByRole("button", { name: /继续游戏/ }));
    fireEvent.click(screen.getByRole("button", { name: /读取旧存档/ }));
    fireEvent.click(screen.getByRole("button", { name: /退出登录/ }));

    await waitFor(() => expect(handlers.onExit).toHaveBeenCalled());
    expect(handlers.onNewGame).toHaveBeenCalled();
    expect(handlers.onContinue).toHaveBeenCalled();
    expect(handlers.onLoad).toHaveBeenCalled();
  });

  it("Layer 2：退出失败时显示错误", async () => {
    render(
      <LobbyPage
        identity={identity}
        onNewGame={() => undefined}
        onContinue={() => undefined}
        onLoad={() => undefined}
        onExit={async () => {
          throw new Error("退出登录失败");
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /退出登录/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("退出登录失败");
  });

  it("Layer 3-新游戏：选内容包建局；读取失败时禁用开始", async () => {
    const onCreate = vi.fn(async () => undefined);
    const { rerender } = render(
      <NewGamePage
        data={{ packs: ["dark-fantasy:crow-grave"] }}
        onBack={() => undefined}
        onCreate={onCreate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "创建新局并开始" }));
    expect(await screen.findByRole("button", { name: "创建新局并开始" })).toBeEnabled();
    expect(onCreate).toHaveBeenCalledWith({ seed: "dark-fantasy:crow-grave" });

    rerender(
      <NewGamePage
        data={{ packsError: "内容包读取失败" }}
        onBack={() => undefined}
        onCreate={onCreate}
      />,
    );
    expect(screen.getByText("内容包读取失败")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "创建新局并开始" })).toBeDisabled();
  });

  it("Layer 3-继续：列出我的局；空列表与读取失败有说明", () => {
    const onContinue = vi.fn();
    const { rerender } = render(
      <ContinuePage data={{ games: [game] }} onBack={() => undefined} onContinue={onContinue} />,
    );

    expect(screen.getByText("断桥客栈")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "继续 断桥客栈" }));
    expect(onContinue).toHaveBeenCalledWith(game);

    rerender(
      <ContinuePage data={{ games: [] }} onBack={() => undefined} onContinue={onContinue} />,
    );
    expect(screen.getByText("还没有可继续的局。")).toBeInTheDocument();

    rerender(
      <ContinuePage
        data={{ gamesError: "无法读取我的局" }}
        onBack={() => undefined}
        onContinue={onContinue}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("无法读取我的局");
  });

  it("Layer 3-读旧档：先选局，再选快照并确认；回调拿到源局与快照", async () => {
    const onChooseGame = vi.fn();
    const onRestore = vi.fn(async (_input: RestoreSnapshotRequest) => undefined);
    const { rerender } = render(
      <LoadPage
        data={{ step: "pick-game", games: [game] }}
        onBack={() => undefined}
        onChooseGame={onChooseGame}
        onBackToGames={() => undefined}
        onRestore={onRestore}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "选择 断桥客栈" }));
    expect(onChooseGame).toHaveBeenCalledWith(game);

    rerender(
      <LoadPage
        data={{ step: "pick-snapshot", game, snapshots: [snapshot] }}
        onBack={() => undefined}
        onChooseGame={onChooseGame}
        onBackToGames={() => undefined}
        onRestore={onRestore}
      />,
    );

    expect(screen.getByRole("button", { name: "读取此存档" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "选择快照 20260412T093000Z" }));
    fireEvent.click(screen.getByRole("button", { name: "读取此存档" }));

    await waitFor(() => expect(onRestore).toHaveBeenCalledWith({ game, snapshot }));
    expect(screen.getByText(/源局会被自动放弃/)).toBeInTheDocument();
  });

  it("Layer 3-读旧档：没有快照与读档失败都有说明", async () => {
    const props = {
      onBack: () => undefined,
      onChooseGame: () => undefined,
      onBackToGames: () => undefined,
    };
    const { rerender } = render(
      <LoadPage
        data={{ step: "pick-snapshot", game, snapshots: [] }}
        {...props}
        onRestore={async () => undefined}
      />,
    );
    expect(screen.getByText("这一局还没有快照。")).toBeInTheDocument();

    rerender(
      <LoadPage
        data={{ step: "pick-snapshot", game, snapshots: [snapshot] }}
        {...props}
        onRestore={async () => {
          throw new Error("这一局还有活跃作业在跑，等终态后再读档");
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "选择快照 20260412T093000Z" }));
    fireEvent.click(screen.getByRole("button", { name: "读取此存档" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("活跃作业");
  });
});
