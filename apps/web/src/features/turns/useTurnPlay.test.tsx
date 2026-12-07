import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { advanceAfterPlayer, advanceEach } from "./advance";
import { useTurnPlay } from "./useTurnPlay";

const { submit } = vi.hoisted(() => ({ submit: vi.fn() }));

vi.mock("./advance", () => ({
  advanceEach: vi.fn(),
  advanceAfterPlayer: vi.fn(),
  createAdvancePort: vi.fn(() => ({})),
  needsStageOf: (job: { result?: { needsStage?: boolean } }) => job.result?.needsStage ?? true,
  expressStageOf: (job: { result?: { stage?: { id: string; name: string } } }) => job.result?.stage,
}));
vi.mock("./api", () => ({ removeActionOrder: vi.fn() }));
vi.mock("./useSubmitAction", () => ({ useSubmitAction: () => ({ mutateAsync: submit }) }));

const seat = { actorId: "a1", actorName: "拾骨人伊莱", stage: { id: "st1", name: "鸦葬岗" } };

function harness(target = seat) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useTurnPlay("crow-run-1", target), { wrapper });
}

describe("useTurnPlay", () => {
  beforeEach(() => {
    vi.mocked(advanceEach).mockReset();
    vi.mocked(advanceAfterPlayer).mockReset();
    submit.mockReset();
  });

  it("轮到我：提交 wait，再按回合结果补推我的舞台", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: seat.actorName }],
    });
    submit.mockResolvedValue({ jobId: "j1", result: { needsStage: true } });

    const { result } = harness();
    act(() => result.current.step());

    await waitFor(() => expect(result.current.pending).toBe(false));

    // 「更新外观」与「空过」都是这一条：一次动作回合，不是一个空记录。
    expect(submit).toHaveBeenCalledWith({ action: { kind: "wait" } });
    expect(advanceAfterPlayer).toHaveBeenCalledWith(
      expect.anything(),
      { id: "st1", name: "鸦葬岗" },
      { needsStage: true, expressStage: undefined },
    );
  });

  it("轮到我但不需要舞台回合：只补 world 那一步", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: seat.actorName }],
    });
    submit.mockResolvedValue({ jobId: "j1", result: { needsStage: false } });

    const { result } = harness();
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(advanceAfterPlayer).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      needsStage: false,
      expressStage: undefined,
    });
  });

  it("回合结果指定了到达地：按结果推，不用我的旧舞台", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: seat.actorName }],
    });
    submit.mockResolvedValue({
      jobId: "j1",
      result: { needsStage: true, stage: { id: "st2", name: "断钟中殿" } },
    });

    const { result } = harness();
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(advanceAfterPlayer).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      needsStage: true,
      expressStage: { id: "st2", name: "断钟中殿" },
    });
  });

  it("名单上出现不由本端决定的玩家席位：报错，不替它勾格子", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a2", actorName: "收尸人卡尔" }],
    });

    const { result } = harness();
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    // 一局只有一个席位：第二个说明有人还在别处接管，这台客户端不该吞掉它的回合。
    expect(result.current.note).toContain("收尸人卡尔");
    expect(submit).not.toHaveBeenCalled();
    expect(advanceAfterPlayer).not.toHaveBeenCalled();
  });

  it("推不动的两种情形都要说话", async () => {
    vi.mocked(advanceEach).mockResolvedValue({ kind: "no-order" });
    const first = harness();
    act(() => first.result.current.step());
    await waitFor(() => expect(first.result.current.note).toBe("这一局还没有顺位"));

    vi.mocked(advanceEach).mockResolvedValue({ kind: "idle", reason: "顺位没有下一位" });
    const second = harness();
    act(() => second.result.current.step());
    await waitFor(() => expect(second.result.current.note).toBe("顺位没有下一位"));
  });
});
