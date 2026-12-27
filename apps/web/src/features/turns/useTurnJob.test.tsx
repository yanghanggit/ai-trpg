import {
  isTerminalJob,
  type Job,
  jobFailureNotice,
  jobNoticesOf,
  outcomeOf,
} from "@ai-trpg/api-client/job";
import type { PlayerTurn } from "@ai-trpg/api-client/orchestration";
import { describe, expect, it } from "vitest";

function job(overrides: Partial<Job> = {}): Job {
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

describe("作业提示读数", () => {
  it("失败码决定提示类别与是否可重试", () => {
    expect(jobFailureNotice("dialogue_blocked", "这个世界没有手机。")).toEqual({
      tone: "rejected",
      message: "这个世界没有手机。",
      retryable: false,
    });
    expect(jobFailureNotice("invalid_action", "目标不在场")).toMatchObject({
      tone: "rejected",
      retryable: false,
    });
    expect(jobFailureNotice("dialogue_audit_unavailable", "审核暂不可用")).toMatchObject({
      tone: "unavailable",
      retryable: true,
    });
    expect(jobFailureNotice("model_failed", "模型调用失败")).toMatchObject({
      tone: "unavailable",
      retryable: true,
    });
    expect(jobFailureNotice("stale_view", "视图已过期")).toMatchObject({
      tone: "stale",
      retryable: true,
    });
    expect(jobFailureNotice("job_canceled", "作业被取消")).toMatchObject({
      tone: "canceled",
      retryable: false,
    });
  });

  it("成功作业的缺口合成一条降级提示；没有缺口就不提示", () => {
    expect(jobNoticesOf(job({ status: "succeeded", result: { ok: true } }))).toEqual([]);
    expect(
      jobNoticesOf(
        job({
          status: "succeeded",
          result: {
            ok: true,
            dialogueBlocked: {
              reason: "这个世界没有手机。",
              categories: ["out_of_world"],
            },
            incomplete: { appearance: "渲染超时", deathScan: "模型超时" },
          },
        }),
      ),
    ).toEqual([
      {
        tone: "degraded",
        message:
          "回合已落账，但有台词未通过审核（这个世界没有手机。）；外观未重算（渲染超时）；死亡名单未扫描（模型超时）",
        retryable: false,
      },
    ]);
  });

  it("终态失败读失败码，非终态不出提示", () => {
    expect(jobNoticesOf(job({ status: "running" }))).toEqual([]);
    expect(
      jobNoticesOf(job({ status: "failed", errorCode: "stale_view", error: "视图已过期" })),
    ).toEqual([{ tone: "stale", message: "视图已过期", retryable: true }]);
    expect(jobNoticesOf(job({ status: "canceled", errorCode: null, error: null }))).toEqual([
      { tone: "canceled", message: "作业被取消", retryable: false },
    ]);
  });
});
