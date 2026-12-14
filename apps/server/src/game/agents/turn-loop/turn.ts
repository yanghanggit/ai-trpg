import type { TraceContext } from "../../../debug/trace";
import { type AgentLoopInput, type AgentLoopResult, agentLoop } from "../../../llm/agent-loop";
import type { ToolDefinition } from "../../../llm/types";
import type { Logger } from "../../../logging";
import { DEFAULT_ERROR_RETRIES } from "../../default-rounds";

const DEFAULT_MAX_TERMINAL_NUDGES = 2;

/** 一次推理回合的可选项：轮数预算、终止工具纠偏与通讯重试口径；缺省按回合默认。 */
export type TurnLoopOptions = {
  maxRounds?: number;
  maxTerminalNudges?: number;
  /** 最后一轮的临时提示：拼在本次请求上，不进记忆。 */
  finalRoundHint?: string;
  /** 可重试的通讯失败就地重发的次数；省略时用 `DEFAULT_ERROR_RETRIES`。 */
  errorRetries?: number;
  /** 重试退避基数（毫秒）；省略时 500。 */
  errorRetryDelayMs?: number;
  mutateMessages?: boolean;
  onRound?: (round: number, maxRounds: number) => void;
  loopId?: string;
  logger?: Logger;
  trace?: TraceContext;
};

/** 模型没调用终止工具就 stop 时的纠偏提示。 */
export function buildTerminalNudge(terminalTools: readonly ToolDefinition[]): string {
  const names = terminalTools.map((tool) => tool.function.name).join("、");
  return `你尚未调用要求的终止工具（${names}）就结束了回复。请勿以普通文本直接作答，必须通过工具调用提交最终结果；如仍需读取或写入数据，请先完成相应工具调用，最后再调用终止工具提交。`;
}

/**
 * 一次推理回合：必须成功调用 `terminalTools` 之一才算完成。
 *
 * 未调用终止工具就 stop 时注入纠偏提示并强制 `toolChoice: "required"`，最多 `maxTerminalNudges` 次。
 */
export async function runTurnLoop(
  input: AgentLoopInput,
  terminalTools: readonly ToolDefinition[],
  options: TurnLoopOptions = {},
): Promise<AgentLoopResult> {
  const {
    maxRounds,
    maxTerminalNudges = DEFAULT_MAX_TERMINAL_NUDGES,
    finalRoundHint,
    errorRetries = DEFAULT_ERROR_RETRIES,
    errorRetryDelayMs,
    mutateMessages,
    onRound,
    loopId,
    logger,
    trace,
  } = options;
  if (!Number.isInteger(maxTerminalNudges) || maxTerminalNudges < 0) {
    throw new RangeError("maxTerminalNudges 必须为 >= 0 的整数");
  }
  const terminalNames = new Set(terminalTools.map((tool) => tool.function.name));
  let nudges = 0;

  return agentLoop(input, {
    ...(mutateMessages === undefined ? {} : { mutateMessages }),
    ...(maxRounds === undefined ? {} : { maxRounds }),
    ...(onRound === undefined ? {} : { onRound }),
    ...(loopId === undefined ? {} : { loopId }),
    ...(logger === undefined ? {} : { logger }),
    ...(trace === undefined ? {} : { trace }),
    retry: {
      attempts: errorRetries,
      ...(errorRetryDelayMs === undefined ? {} : { delayMs: errorRetryDelayMs }),
    },
    beforeRound: ({ round, maxRounds: total, prompt }) => {
      const hinted =
        round === total && finalRoundHint
          ? prompt.length > 0
            ? `${prompt}\n\n${finalRoundHint}`
            : finalRoundHint
          : prompt;
      return nudges > 0 ? { prompt: hinted, toolChoice: "required" } : { prompt: hinted };
    },
    onStop: () => {
      nudges += 1;
      if (nudges > maxTerminalNudges) {
        logger?.warn(
          `[turn_loop:${input.name}] LLM 连续 ${maxTerminalNudges} 次未调用终止工具即停止，中止`,
        );
        return { action: "fail" };
      }
      logger?.warn(
        `[turn_loop:${input.name}] LLM 未调用终止工具即 stop，注入纠偏提示重试（第 ${nudges}/${maxTerminalNudges} 次）`,
      );
      return { action: "retry", message: buildTerminalNudge(terminalTools) };
    },
    onToolResults: ({ outcomes }) =>
      outcomes.some((outcome) => outcome.succeeded && terminalNames.has(outcome.name))
        ? "done"
        : "continue",
  });
}
