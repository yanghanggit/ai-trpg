/**
 * 驱动一局所需的 LLM 依赖。
 *
 * 与 `game/` 内部的 `*Options` 分开：这里是「一次操作要带哪些服务」，
 * 传输入口（CLI / HTTP）都注入同一组默认实现，测试可换成假服务。
 */

import type { DeathPlanBehavior } from "../game/agents/death-plan/turn";
import type { DialogueJudge } from "../game/agents/dialogue-audit/types";
import type { TurnStepReporter } from "../game/kernel/game-state";
import type { ChatCompletionService } from "../llm/protocol";
import type { Logger } from "../logging";

/** 收尾交给谁：进程内直驱 `inline`，请求面 `job`。 */
export type DeathDispatch = "inline" | "job";

/** 两份推理依赖：词缀用 `service`，落账之后的结算用 `inferenceService`。 */
export type TurnServices = {
  service: ChatCompletionService;
  inferenceService: ChatCompletionService;
  logger?: Logger;
  /**
   * 阶段回调：只用来告诉调用方「现在在做什么」。
   *
   * 引擎不关心谁在听（作业层用它写进度、测试用它断言顺序），也不允许在这里塞状态。
   */
  onStep?: TurnStepReporter;
  /** 收尾调度：直接入口默认 inline，回合作业显式传 job。 */
  deathDispatch?: DeathDispatch;
  /** 死亡计划；不给用 `runDeathPlan`，`null` 关掉掉落步骤。 */
  drop?: DeathPlanBehavior | null;
  /** 玩家台词审核器；不传就用真实审核器，测试与离线环境可以注入。 */
  judge?: DialogueJudge;
  /** 回合结束后审计新增的 actor 记忆；省略读 `TRPG_AUDIT_NAMES`。 */
  auditNameLeaks?: boolean;
};

/**
 * 这一回合的收尾交给谁：进程内直驱 `inline`，请求面 `job`；省略按直驱算。
 * 驱动面见 docs/background-jobs.md。
 */
export function deathDispatchOf(services: { deathDispatch?: DeathDispatch }): DeathDispatch {
  return services.deathDispatch ?? "inline";
}

/** 只跑一次推理的入口（探针、舞台 / 世界回合、压缩、死亡）。 */
export type LlmServices = {
  service: ChatCompletionService;
  logger?: Logger;
  /** 同 `TurnServices.onStep`。 */
  onStep?: TurnStepReporter;
};
