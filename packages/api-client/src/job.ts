/**
 * 作业的读法：终态、失败码、结果形状。
 *
 * 这些只依赖契约里的 `Job`，与谁在轮询无关，所以放在契约包里给两个客户端共用——
 * 玩家端与管理后台对「这一步成功了没有」必须给出同一个答案。
 */

import type { components } from "./schema";

/** 一条作业；形状就是生成契约里的那一份，不另立页面类型。 */
export type Job = components["schemas"]["Job"];

/** 作业结果摘要：成功与否、事件游标、落了哪些动作、收尾是否正常。 */
export type JobResult = components["schemas"]["JobResult"];

/** 终态：有了就不会再变，轮询与订阅都可以停。 */
const TERMINAL_STATUSES: readonly Job["status"][] = ["succeeded", "failed", "canceled"];

export function isTerminalJob(job: Job): boolean {
  return TERMINAL_STATUSES.includes(job.status);
}

/** 作业失败时抛出来的东西：带业务错误码，调用方按码分支，不解析文本。 */
export class JobFailure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "JobFailure";
    this.code = code;
  }
}

export type TurnOutcome =
  | { ok: true; job: Job }
  | { ok: false; job: Job; code: string; message: string };

/**
 * 把终态收成一份调用方要的形状。
 *
 * 失败码取作业留下的那个，不在客户端重新解释：作业层不认识业务，它留下什么码就是什么。
 */
export function outcomeOf(job: Job): TurnOutcome {
  if (job.status === "succeeded") {
    return { ok: true, job };
  }
  return {
    ok: false,
    job,
    code: job.errorCode ?? (job.status === "canceled" ? "job_canceled" : "job_failed"),
    message: job.error ?? (job.status === "canceled" ? "作业被取消" : "作业失败"),
  };
}

/** 作业提示类别，决定呈现通道与能否收掉。 */
export type JobNoticeTone = "rejected" | "unavailable" | "stale" | "canceled" | "degraded";

export type JobNotice = {
  tone: JobNoticeTone;
  message: string;
  /** 重读/重试可能成功；规则拒绝与已落账缺口为 false。 */
  retryable: boolean;
};

const REJECTED_FAILURE_CODES = new Set([
  "dialogue_blocked",
  "invalid_action",
  "invalid_state",
  "not_found",
]);

/** 失败码 → 提示读数；按机器码分类，不解析服务端文案。 */
export function jobFailureNotice(code: string, message: string): JobNotice {
  const text = message.trim().length === 0 ? "作业失败" : message;
  if (code === "stale_view") {
    return { tone: "stale", message: text, retryable: true };
  }
  if (code === "job_canceled") {
    return { tone: "canceled", message: text, retryable: false };
  }
  if (REJECTED_FAILURE_CODES.has(code)) {
    return { tone: "rejected", message: text, retryable: false };
  }
  return { tone: "unavailable", message: text, retryable: true };
}

/** 终态失败与成功后的缺口合成界面提示；不进入世界事件流。 */
export function jobNoticesOf(job: Job): JobNotice[] {
  if (job.status === "failed" || job.status === "canceled") {
    const outcome = outcomeOf(job);
    return outcome.ok ? [] : [jobFailureNotice(outcome.code, outcome.message)];
  }
  if (job.status !== "succeeded") {
    return [];
  }
  const result = job.result;
  if (result === null || result === undefined) {
    return [];
  }
  const gaps: string[] = [];
  if (result.dialogueBlocked !== undefined) {
    const reason = result.dialogueBlocked.reason.trim();
    gaps.push(reason.length === 0 ? "有台词未通过审核" : `有台词未通过审核（${reason}）`);
  }
  if (result.incomplete?.appearance !== undefined) {
    gaps.push(`外观未重算（${result.incomplete.appearance}）`);
  }
  if (result.incomplete?.deathScan !== undefined) {
    gaps.push(`死亡名单未扫描（${result.incomplete.deathScan}）`);
  }
  if (gaps.length === 0) {
    return [];
  }
  return [{ tone: "degraded", message: `回合已落账，但${gaps.join("；")}`, retryable: false }];
}
