import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { draftWith, moveTo } from "../../test/turnDrafts";
import { advanceAfterPlayer, advanceEach } from "./advance";
import { EMPTY_DRAFT } from "./turnDraft";
import { useTurnPlay } from "./useTurnPlay";

const { submit } = vi.hoisted(() => ({ submit: vi.fn() }));

const { readStageMap } = vi.hoisted(() => ({ readStageMap: vi.fn() }));

vi.mock("./advance", () => ({
  advanceEach: vi.fn(),
  advanceAfterPlayer: vi.fn(),
  createAdvancePort: vi.fn(() => ({ readStageMap })),
  needsStageOf: (job: { result?: { needsStage?: boolean } }) => job.result?.needsStage ?? true,
  expressStageOf: (job: { result?: { stage?: { id: string; name: string } } }) => job.result?.stage,
  stageOfActor: (stages: { id: string; actors: { id: string }[] }[], actorId: string) =>
    stages.find((stage) => stage.actors.some((actor) => actor.id === actorId)),
}));
vi.mock("./api", () => ({ removeActionOrder: vi.fn() }));
vi.mock("./useSubmitAction", () => ({ useSubmitAction: () => ({ mutateAsync: submit }) }));

const seat = { actorId: "a1", actorName: "拾骨人伊莱", stage: { id: "st1", name: "鸦葬岗" } };

function harness(target = seat, plan?: Parameters<typeof useTurnPlay>[2]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useTurnPlay("crow-run-1", target, plan), { wrapper });
}

describe("useTurnPlay", () => {
  beforeEach(() => {
    vi.mocked(advanceEach).mockReset();
    vi.mocked(advanceAfterPlayer).mockReset();
    submit.mockReset();
    // 默认：提交之后我还在原地。
    readStageMap.mockReset();
    readStageMap.mockResolvedValue([{ id: "st1", name: "鸦葬岗", actors: [{ id: "a1" }] }]);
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
    expect(submit).toHaveBeenCalledWith({ actions: [{ kind: "wait" }] });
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

  it("攒了一趟：提交 move；接着推的是走到的那一间，不是动手那一间", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: seat.actorName }],
    });
    submit.mockResolvedValue({ jobId: "j1", result: { needsStage: true } });
    // 走完之后人已经在墓碑后头那一间了。
    readStageMap.mockResolvedValue([{ id: "st7", name: "封尸窖", actors: [{ id: "a1" }] }]);
    const onSubmitted = vi.fn();

    const { result } = harness(seat, {
      draft: draftWith({
        move: moveTo({ stageId: "st7" }),
        identities: [{ target: "#2", name: "卡尔" }],
      }),
      mode: "free",
      onSubmitted,
    });
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    // 走动与改名同车：它不占动作名额。
    expect(submit).toHaveBeenCalledWith({
      actions: [{ kind: "move", to: "st7", fromAnchor: "塔门" }],
      identities: [{ target: "#2", name: "卡尔" }],
    });
    expect(onSubmitted).toHaveBeenCalled();
    expect(advanceAfterPlayer).toHaveBeenCalledWith(
      expect.anything(),
      { id: "st7", name: "封尸窖" },
      { needsStage: true, expressStage: undefined },
    );
  });

  it("没攒下这一趟：照旧是 wait", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: seat.actorName }],
    });
    submit.mockResolvedValue({ jobId: "j1", result: { needsStage: true } });

    const { result } = harness(seat, { draft: EMPTY_DRAFT, mode: "free" });
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(submit).toHaveBeenCalledWith({ actions: [{ kind: "wait" }] });
  });

  it("欠外观：攒下的那一趟这一回合带不走，只交 wait 与称呼", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: seat.actorName }],
    });
    submit.mockResolvedValue({ jobId: "j1", result: { needsStage: true } });

    const { result } = harness(seat, {
      draft: draftWith({
        move: moveTo({ stageId: "st7" }),
        identities: [{ target: "#2", name: "卡尔" }],
      }),
      mode: "wearOnly",
    });
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    // 键上写的是「更新外观」，提交的就必须是 wait——这一趟留在草稿里，没被悄悄丢掉。
    expect(submit).toHaveBeenCalledWith({
      actions: [{ kind: "wait" }],
      identities: [{ target: "#2", name: "卡尔" }],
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
