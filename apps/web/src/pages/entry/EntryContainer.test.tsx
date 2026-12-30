import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { login } from "../../api/client";
import EntryContainer from "./EntryContainer";

const summary = {
  id: "g1",
  slug: "broken-bridge-inn",
  ownerId: "u1",
  ownerUsername: "player",
  worldName: "断桥客栈",
  name: "断桥客栈",
  status: "active",
  closedAt: null,
  closedBy: null,
  closeReason: null,
  abandonedAt: null,
  contentVersion: "dark-fantasy",
  version: 12,
  turnClock: 12,
  roundClock: 3,
  createdAt: "2026-04-12T09:00:00.000Z",
  updatedAt: "2026-04-12T09:30:00.000Z",
};

const snapshot = {
  snapshotId: "20260412T093000Z",
  createdAt: "2026-04-12T09:30:00.000Z",
  action: "到达客栈",
  dbVersion: 12,
  contentVersion: "dark-fantasy",
  parts: 5,
  path: "/tmp/snapshot-dir",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubApi() {
  const requests: Request[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    requests.push(request);
    const url = new URL(request.url);
    if (url.pathname.endsWith("/auth/login")) {
      const body = (await request.json()) as { username: string };
      const displayName = body.username === "player" ? "玩家" : "开发者";
      return json({
        token: "session-token",
        user: { id: "u1", username: body.username, displayName, isAdmin: false },
      });
    }
    if (url.pathname.endsWith("/auth/logout")) {
      return json({ ok: true });
    }
    if (url.pathname.endsWith("/me")) {
      return json({
        user: { id: "u1", username: "player", displayName: "玩家", isAdmin: false },
      });
    }
    if (url.pathname.endsWith("/games/content-packs")) {
      return json({ packs: ["dark-fantasy:crow-grave"] });
    }
    if (url.pathname.endsWith("/games") && request.method === "POST") {
      return json({ view: { game: { slug: "new-game" } } });
    }
    if (url.pathname.endsWith("/games") && request.method === "GET") {
      return json({ games: [summary] });
    }
    if (url.pathname.endsWith("/games/broken-bridge-inn/snapshots")) {
      return json({ dir: "/tmp", snapshots: [snapshot] });
    }
    if (url.pathname.endsWith("/games/broken-bridge-inn/snapshots/20260412T093000Z/restore")) {
      return json({
        from: {
          game: "broken-bridge-inn",
          snapshotId: "20260412T093000Z",
          gameId: "g1",
          contentVersion: "dark-fantasy",
          createdAt: "2026-04-12T09:30:00.000Z",
        },
        path: "/tmp/fork",
        game: { slug: "forked-game" },
      });
    }
    return json(
      { error: "not_found", message: `unexpected ${request.method} ${url.pathname}` },
      404,
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return requests;
}

function renderEntry() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<EntryContainer />} />
          <Route path="/g/:slug" element={<div>局内</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function loginAsPlayer() {
  renderEntry();
  fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "player" } });
  fireEvent.change(screen.getByLabelText("口令"), { target: { value: "123" } });
  fireEvent.click(screen.getByRole("button", { name: "登录" }));
  await screen.findByRole("heading", { name: "玩家大厅" });
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("EntryContainer", () => {
  it("登录后进入大厅；开始新游戏成功后进入新局", async () => {
    stubApi();
    await loginAsPlayer();

    expect(screen.getByText("player（玩家）")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /开始新游戏/ }));
    await screen.findByRole("heading", { name: "开始新游戏" });
    fireEvent.click(await screen.findByRole("button", { name: "创建新局并开始" }));

    await waitFor(() => expect(screen.getByText("局内")).toBeInTheDocument());
  });

  it("继续游戏列出我的 active 局并进入所选局", async () => {
    const requests = stubApi();
    await loginAsPlayer();

    fireEvent.click(screen.getByRole("button", { name: /继续游戏/ }));
    await screen.findByRole("heading", { name: "继续游戏" });
    fireEvent.click(await screen.findByRole("button", { name: "继续 断桥客栈" }));

    await waitFor(() => expect(screen.getByText("局内")).toBeInTheDocument());
    const listRequest = requests.find(
      (request) => new URL(request.url).pathname.endsWith("/games") && request.method === "GET",
    );
    expect(new URL(listRequest?.url ?? "").searchParams.get("status")).toBe("active");
  });

  it("读取旧存档：选局、选快照、restore 成功后进入新局；不调用 abandon", async () => {
    const requests = stubApi();
    await loginAsPlayer();

    fireEvent.click(screen.getByRole("button", { name: /读取旧存档/ }));
    await screen.findByRole("heading", { name: "读取旧存档" });
    fireEvent.click(await screen.findByRole("button", { name: "选择 断桥客栈" }));
    fireEvent.click(await screen.findByRole("button", { name: "选择快照 20260412T093000Z" }));
    fireEvent.click(screen.getByRole("button", { name: "读取此存档" }));

    await waitFor(() => expect(screen.getByText("局内")).toBeInTheDocument());
    expect(requests.some((request) => new URL(request.url).pathname.endsWith("/abandon"))).toBe(
      false,
    );
    const restore = requests.find(
      (request) =>
        request.method === "POST" &&
        new URL(request.url).pathname.endsWith(
          "/games/broken-bridge-inn/snapshots/20260412T093000Z/restore",
        ),
    );
    expect(restore).toBeDefined();
  });

  it("退出登录撤销会话并回到身份确认", async () => {
    const requests = stubApi();
    await loginAsPlayer();

    fireEvent.click(screen.getByRole("button", { name: /退出登录/ }));
    await screen.findByRole("heading", { name: "身份确认" });

    expect(window.sessionStorage.getItem("ai-trpg.session-token")).toBeNull();
    expect(requests.some((request) => new URL(request.url).pathname.endsWith("/auth/logout"))).toBe(
      true,
    );
  });

  it("标签页里已有令牌时先确认身份，直接进大厅", async () => {
    const requests = stubApi();
    await login({ username: "player", password: "123" });
    renderEntry();

    await screen.findByRole("heading", { name: "玩家大厅" });
    expect(screen.getByText("player（玩家）")).toBeInTheDocument();
    const me = requests.find((request) => new URL(request.url).pathname.endsWith("/me"));
    expect(me?.headers.get("Authorization")).toBe("Bearer session-token");
  });
});
