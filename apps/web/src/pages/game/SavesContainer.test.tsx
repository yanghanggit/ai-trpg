import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SavesContainer from "./SavesContainer";

const snapshot = {
  snapshotId: "20260412T093000Z",
  createdAt: "2026-04-12T09:30:00.000Z",
  action: "到达客栈",
  dbVersion: 12,
  contentVersion: "dark-fantasy",
  parts: 5,
  path: "/tmp/snapshot-dir",
};

const nextSnapshot = {
  ...snapshot,
  snapshotId: "20260412T100000Z",
  createdAt: "2026-04-12T10:00:00.000Z",
  action: null,
  dbVersion: 13,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderSaves() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SavesContainer slug="mock-inn" gameName="断桥客栈的故事" onClose={() => undefined} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SavesContainer", () => {
  it("列出存档；存一份后刷新列表并提示已存档", async () => {
    const requests: Request[] = [];
    let saved = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        requests.push(request);
        const url = new URL(request.url);
        if (url.pathname.endsWith("/games/mock-inn/snapshots")) {
          return json({ dir: "/tmp", snapshots: saved ? [nextSnapshot, snapshot] : [snapshot] });
        }
        if (url.pathname.endsWith("/games/mock-inn/snapshot") && request.method === "POST") {
          saved = true;
          return json({
            path: "/tmp/next",
            manifest: { snapshotId: "20260412T100000Z" },
            game: {},
          });
        }
        return json({ error: "not_found", message: "unexpected" }, 404);
      }),
    );

    renderSaves();
    expect(await screen.findAllByText("断桥客栈的故事")).toHaveLength(1);
    expect(screen.queryByText(/到达客栈|v12/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "存档" }));
    await screen.findByText("已存档");
    await waitFor(() => {
      expect(screen.getAllByText("断桥客栈的故事")).toHaveLength(2);
    });
    expect(screen.queryByText(/快照/)).toBeNull();
    expect(screen.queryByRole("button", { name: /读取|读档/ })).toBeNull();

    const post = requests.find(
      (request) =>
        request.method === "POST" &&
        new URL(request.url).pathname.endsWith("/games/mock-inn/snapshot"),
    );
    expect(post).toBeDefined();
    expect(await post?.json()).toEqual({});
  });

  it("服务端拒绝存档时显示原因", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        const url = new URL(request.url);
        if (url.pathname.endsWith("/games/mock-inn/snapshots")) {
          return json({ dir: "/tmp", snapshots: [] });
        }
        if (url.pathname.endsWith("/games/mock-inn/snapshot") && request.method === "POST") {
          return json(
            { error: "invalid_state", message: "这一局还有活跃作业在跑，等终态后再存档" },
            409,
          );
        }
        return json({ error: "not_found", message: "unexpected" }, 404);
      }),
    );

    renderSaves();
    await screen.findByText("这一局还没有存档。");
    fireEvent.click(screen.getByRole("button", { name: "存档" }));
    await waitFor(() => {
      expect(screen.getByText("这一局还有活跃作业在跑，等终态后再存档")).toBeInTheDocument();
    });
  });
});
