import type { TraceContext } from "../../../debug/trace";
import type { agentLoop } from "../../../llm/agent-loop";
import type { ChatCompletionService } from "../../../llm/protocol";

/** 外观渲染的依赖：服务、日志与所属回合的轨迹。 */
export type AppearanceOptions = {
  service: ChatCompletionService;
  logger?: Parameters<typeof agentLoop>[0]["logger"];
  /** 所属回合的轨迹；有值则把这次推理并入该回合。 */
  trace?: TraceContext;
  maxRounds?: number;
};

/**
 * 一次外观任务的输入。
 *
 * 业务只决定「要不要广播」与失败时怎么称呼这次任务；渲染输入由锁定公式从状态里取，
 * 调用方不再拼任务文本——那是公式的一部分，拼错了 key 就不准。
 */
export type AppearanceTask = {
  /** 生成后是否把可见变化写成观察；广播策略归调用方。 */
  notify: boolean;
  /** 中文名，用于失败原因与轨迹。 */
  label: string;
};

/** 一次外观任务的成果：文本、是否复用旧快照，或没生成时的原因。 */
export type AppearanceOutcome = {
  ok: boolean;
  appearance: string | null;
  /** 输入命中已有快照，这次没有调用模型。 */
  reused: boolean;
  /** 没生成时的原因：loop 失败，或模型没调用提交工具。 */
  reason?: string;
};
