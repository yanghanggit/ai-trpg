import { randomUUID } from "node:crypto";
import { DEFAULT_ERROR_RETRIES, loopErrorReason } from "../../../llm";
import { agentLoop } from "../../../llm/agent-loop";
import { DEFAULT_APPEARANCE_MAX_ROUNDS } from "../../default-rounds";
import { GameError } from "../../errors";
import { buildSubmitAppearanceTool, parseAppearance } from "./prompt";
import type { AppearanceSubject } from "./subject";
import type { AppearanceOptions } from "./types";

/** 一次渲染的产出：文本，或没生成时的原因。 */
export type RenderedAppearance = {
  appearance: string | null;
  reason?: string;
};

/**
 * 渲染：按样式包与任务文本跑一次推理。
 *
 * `messages` 只有一条静态 system（样式包），没有历史、也没有借来的记忆——
 * 外观是无状态渲染，同一组输入就该产出同一段文本。
 */
export async function renderAppearance(
  subject: AppearanceSubject,
  options: AppearanceOptions,
  label: string,
): Promise<RenderedAppearance> {
  const maxRounds = options.maxRounds ?? DEFAULT_APPEARANCE_MAX_ROUNDS;
  let submitted: string | null = null;
  const submitAppearanceTool = buildSubmitAppearanceTool();

  const loop = await agentLoop({
    name: subject.actor.name,
    inputMessage: subject.inputMessage,
    messages: [{ type: "system", content: subject.stylePack }],
    tools: [submitAppearanceTool],
    handlers: {
      [submitAppearanceTool.function.name]: (args) => {
        if (submitted !== null) {
          throw new GameError("invalid_action", "外观已提交");
        }
        submitted = parseAppearance(args, actorNamesOf(subject));
        return "外观已提交";
      },
    },
    terminalTools: [submitAppearanceTool],
    service: options.service,
    maxRounds,
    errorRetries: DEFAULT_ERROR_RETRIES,
    loopId: randomUUID(),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.trace ? { trace: options.trace } : {}),
  });

  if (!loop.success) {
    return { appearance: null, reason: loopErrorReason(loop) ?? "推理未完成" };
  }
  return submitted === null
    ? {
        appearance: null,
        reason: `模型未调用 ${submitAppearanceTool.function.name} 提交${label}`,
      }
    : { appearance: submitted };
}

/** 世界面守卫要的名字表：产出不能出现名字与编号。 */
function actorNamesOf(subject: AppearanceSubject): string[] {
  return subject.state.world.stages.flatMap((stage) => stage.actors.map((present) => present.name));
}
