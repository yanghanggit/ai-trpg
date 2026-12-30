import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useEnsureActionOrder } from "./useActionOrder";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../../api/client", () => ({ api: { GET: get, POST: post } }));

function order(id: string) {
  return {
    id,
    layout: "lanes",
    status: "active",
    createdAt: "2026-01-02T03:04:05.000Z",
    completedAt: null,
    gameClock: 0,
    gameVersion: 0,
    slots: [],
    nextActors: [],
    worldTurnPending: false,
    stageTurns: [],
  };
}

function ok(data: unknown) {
  return { data, response: new Response(null, { status: 200 }) };
}

function conflict() {
  return {
    error: { code: "invalid_state", message: "已有进行中的行动顺位，先收工或移除它" },
    response: new Response(null, { status: 409 }),
  };
}

function harness(queryClient: QueryClient) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StrictMode>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </StrictMode>
  );
  return renderHook(() => useEnsureActionOrder("game-1", true), { wrapper });
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe("useEnsureActionOrder", () => {
  it("StrictMode 下只发一次创建请求，不因第二次 409 留下失败状态", async () => {
    let current: ReturnType<typeof order> | null = null;
    let posts = 0;
    get.mockImplementation(async () => ok({ order: current }));
    post.mockImplementation(async () => {
      posts += 1;
      if (current !== null) {
        return conflict();
      }
      current = order(`o${posts}`);
      return ok({ order: current });
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { result } = harness(queryClient);
    await waitFor(() => expect(result.current.data?.id).toBe("o1"));
    expect(posts).toBe(1);

    // 完整一遍收尾删除后，下一条顺位由同一 effect 自动开出来。
    current = null;
    await queryClient.invalidateQueries({ queryKey: ["games", "game-1", "action-order"] });
    await waitFor(() => expect(result.current.data?.id).toBe("o2"));
    expect(posts).toBe(2);
  });

  it("撞上并发创建（409）时重读已有顺位，之后仍能继续自动开下一条", async () => {
    let current: ReturnType<typeof order> | null = null;
    let posts = 0;
    get.mockImplementation(async () => ok({ order: current }));
    post.mockImplementation(async () => {
      posts += 1;
      if (posts === 1) {
        current = order("existing");
        return conflict();
      }
      current = order(`o${posts}`);
      return ok({ order: current });
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { result } = harness(queryClient);
    await waitFor(() => expect(result.current.data?.id).toBe("existing"));

    current = null;
    await queryClient.invalidateQueries({ queryKey: ["games", "game-1", "action-order"] });
    await waitFor(() => expect(result.current.data?.id).toBe("o2"));
    expect(posts).toBe(2);
  });
});
