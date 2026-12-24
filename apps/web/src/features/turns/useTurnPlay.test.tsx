import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { draftWith, moveTo } from "../../test/turnDrafts";
import { advanceAfterPlayer, advanceEach } from "./advance";
import { EMPTY_DRAFT } from "./turnDraft";
import { JobFailure, type JobNotice } from "./turnJob";
import { useTurnPlay } from "./useTurnPlay";

const { submit } = vi.hoisted(() => ({ submit: vi.fn() }));

const { readStageMap } = vi.hoisted(() => ({ readStageMap: vi.fn() }));
const { fetchActiveTurnJobs } = vi.hoisted(() => ({ fetchActiveTurnJobs: vi.fn() }));

vi.mock("./advance", () => ({
  advanceEach: vi.fn(),
  advanceAfterPlayer: vi.fn(),
  createAdvancePort: vi.fn(() => ({ readStageMap })),
  needsStageOf: (job: { result?: { needsStage?: boolean } }) => job.result?.needsStage ?? true,
  expressStageOf: (job: { result?: { stage?: { id: string; name: string } } }) => job.result?.stage,
  stageOfActor: (stages: { id: string; actors: { id: string }[] }[], actorId: string) =>
    stages.find((stage) => stage.actors.some((actor) => actor.id === actorId)),
}));
vi.mock("./api", () => ({ fetchActiveTurnJobs, removeActionOrder: vi.fn() }));
vi.mock("./useSubmitAction", () => ({ useSubmitAction: () => ({ mutateAsync: submit }) }));

const controlled = { actorId: "a1", actorName: "拾骨人伊莱", stage: { id: "st1", name: "鸦葬岗" } };

function harness(target = controlled, plan?: Parameters<typeof useTurnPlay>[2]) {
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
    vi.mocked(advanceAfterPlayer).mockResolvedValue({ kind: "advanced", steps: [] });
    // 默认：提交之后我还在原地。
    readStageMap.mockReset();
    readStageMap.mockResolvedValue([{ id: "st1", name: "鸦葬岗", actors: [{ id: "a1" }] }]);
    fetchActiveTurnJobs.mockReset();
    fetchActiveTurnJobs.mockResolvedValue([]);
  });

  it("轮到我：提交 wait，再按回合结果补推我的舞台", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: controlled.actorName }],
    });
    submit.mockResolvedValue({ jobId: "j1", result: { needsStage: true } });

    const { result } = harness();
    act(() => result.current.step());

    await waitFor(() => expect(result.current.pending).toBe(false));

    // 空过就是这一条：一次真实回合，不是空记录。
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
      waiting: [{ actorId: "a1", actorName: controlled.actorName }],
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
      waiting: [{ actorId: "a1", actorName: controlled.actorName }],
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
      waiting: [{ actorId: "a1", actorName: controlled.actorName }],
    });
    submit.mockResolvedValue({ jobId: "j1", result: { needsStage: true } });
    // 走完之后人已经在墓碑后头那一间了。
    readStageMap.mockResolvedValue([{ id: "st7", name: "封尸窖", actors: [{ id: "a1" }] }]);
    const onSubmitted = vi.fn();

    const { result } = harness(controlled, {
      draft: draftWith({
        move: moveTo({ stageId: "st7", stageSeq: 7 }),
      }),
      onSubmitted,
    });
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(submit).toHaveBeenCalledWith({
      actions: [{ kind: "move", targetStageSeq: 7, fromAnchor: "塔门" }],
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
      waiting: [{ actorId: "a1", actorName: controlled.actorName }],
    });
    submit.mockResolvedValue({ jobId: "j1", result: { needsStage: true } });

    const { result } = harness(controlled, { draft: EMPTY_DRAFT });
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(submit).toHaveBeenCalledWith({ actions: [{ kind: "wait" }] });
  });

  it("换装草稿有净变化：走确认路径，不补 wait", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: controlled.actorName }],
    });
    const submitWear = vi.fn().mockResolvedValue({ jobId: "j1", result: { needsStage: false } });
    const { result } = harness(controlled, {
      draft: EMPTY_DRAFT,
      wearChanged: true,
      submitWear,
    });
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(submitWear).toHaveBeenCalledWith({ actions: [] });
    expect(submit).not.toHaveBeenCalled();
  });

  it("名单上出现不由本端控制的角色：报错，不替它勾格子", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a2", actorName: "收尸人卡尔" }],
    });

    const { result } = harness();
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    // 一局只有一个角色控制绑定：第二个说明有人还在别处接管，这台客户端不该吞掉它的回合。
    expect(result.current.notices[0]?.message).toContain("收尸人卡尔");
    expect(submit).not.toHaveBeenCalled();
    expect(advanceAfterPlayer).not.toHaveBeenCalled();
  });

  it("推不动的两种情形都要说话", async () => {
    vi.mocked(advanceEach).mockResolvedValue({ kind: "no-order" });
    const first = harness();
    act(() => first.result.current.step());
    await waitFor(() => expect(first.result.current.notices[0]?.message).toBe("这一局还没有顺位"));

    vi.mocked(advanceEach).mockResolvedValue({ kind: "idle", reason: "顺位没有下一位" });
    const second = harness();
    act(() => second.result.current.step());
    await waitFor(() => expect(second.result.current.notices[0]?.message).toBe("顺位没有下一位"));
  });

  it("附带作业还在跑时等它们结束再收尾", async () => {
    vi.mocked(advanceEach).mockResolvedValue({ kind: "idle", reason: "名单上已经没人了" });
    fetchActiveTurnJobs.mockResolvedValueOnce([{ jobId: "corpse-1" }]).mockResolvedValueOnce([]);

    const { result } = harness();
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(fetchActiveTurnJobs).toHaveBeenCalledTimes(2);
  });

  it("作业成功但落账后有缺口：给一条可收掉的降级提示", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: controlled.actorName }],
    });
    submit.mockResolvedValue({
      jobId: "j1",
      status: "succeeded",
      result: { ok: true, needsStage: false, incomplete: { appearance: "渲染超时" } },
    });

    const { result } = harness();
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(result.current.notices).toEqual([
      { tone: "degraded", message: "回合已落账，但外观未重算（渲染超时）", retryable: false },
    ]);
    act(() => result.current.dismissNotice(0));
    expect(result.current.notices).toEqual([]);
  });

  it("编排推过的作业带缺口也一起显示", async () => {
    const notice: JobNotice = {
      tone: "degraded",
      message: "回合已落账，但死亡名单未扫描：超时",
      retryable: false,
    };
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: ["agent"],
      notices: [notice],
    });

    const { result } = harness();
    act(() => result.current.step());
    await waitFor(() => expect(result.current.pending).toBe(false));

    expect(result.current.notices).toEqual([notice]);
  });

  it("作业失败按失败码分类：内容拒绝可收掉，审核不可用与视图过期保留", async () => {
    vi.mocked(advanceEach).mockResolvedValue({
      kind: "advanced",
      steps: [],
      waiting: [{ actorId: "a1", actorName: controlled.actorName }],
    });

    submit.mockRejectedValueOnce(new JobFailure("dialogue_blocked", "这个世界没有手机。"));
    const rejected = harness();
    act(() => rejected.result.current.step());
    await waitFor(() => expect(rejected.result.current.pending).toBe(false));
    expect(rejected.result.current.notices[0]).toMatchObject({
      tone: "rejected",
      message: "这个世界没有手机。",
    });

    submit.mockRejectedValueOnce(new JobFailure("dialogue_audit_unavailable", "审核暂时不可用"));
    const unavailable = harness();
    act(() => unavailable.result.current.step());
    await waitFor(() => expect(unavailable.result.current.pending).toBe(false));
    expect(unavailable.result.current.notices[0]).toMatchObject({
      tone: "unavailable",
      message: "审核暂时不可用",
    });

    submit.mockRejectedValueOnce(new JobFailure("stale_view", "视图已过期，重读后再推进"));
    const stale = harness();
    act(() => stale.result.current.step());
    await waitFor(() => expect(stale.result.current.pending).toBe(false));
    expect(stale.result.current.notices[0]).toMatchObject({
      tone: "stale",
      message: "视图已过期，重读后再推进",
    });
  });
});
