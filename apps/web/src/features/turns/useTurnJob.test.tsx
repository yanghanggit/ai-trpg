import { describe, expect, it } from "vitest";
import type { PlayerTurn } from "./api";
import { isTerminalJob, outcomeOf, type TurnJob } from "./turnJob";

function job(overrides: Partial<TurnJob> = {}): TurnJob {
  const now = "2026-01-02T03:04:05.000Z";
  return {
    jobId: "job-1",
    kind: "turn.actor.player",
    queue: "turns",
    status: "pending",
    serializationKey: "turn:g",
    attempts: 0,
    maxAttempts: 1,
    error: null,
    errorCode: null,
    progress: null,
    cancelRequested: false,
    runAt: now,
    startedAt: null,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
    result: null,
    ...overrides,
  };
}

describe("作业终态", () => {
  it("只有三种终态会停下轮询", () => {
    expect(isTerminalJob(job({ status: "pending" }))).toBe(false);
    expect(isTerminalJob(job({ status: "running" }))).toBe(false);
    expect(isTerminalJob(job({ status: "succeeded" }))).toBe(true);
    expect(isTerminalJob(job({ status: "failed" }))).toBe(true);
    expect(isTerminalJob(job({ status: "canceled" }))).toBe(true);
  });

  it("失败码取作业留下的那个，不在客户端重新解释", () => {
    expect(outcomeOf(job({ status: "succeeded" }))).toMatchObject({ ok: true });
    expect(
      outcomeOf(job({ status: "failed", errorCode: "stale_view", error: "视图已过期" })),
    ).toMatchObject({ ok: false, code: "stale_view", message: "视图已过期" });
    // 取消没留错误文本时也要有可读的一句话。
    expect(outcomeOf(job({ status: "canceled" }))).toMatchObject({
      ok: false,
      code: "job_canceled",
    });
  });

  it("动作类型来自契约，不是客户端抄的联合", () => {
    const turn: PlayerTurn = { actions: [{ kind: "wait" }] };
    expect(turn.actions?.[0]?.kind).toBe("wait");
  });
});
