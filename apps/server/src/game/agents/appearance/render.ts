import { randomUUID } from "node:crypto";
import { DEFAULT_ERROR_RETRIES, loopErrorReason } from "../../../llm";
import { agentLoop } from "../../../llm/agent-loop";
import type { ChatCompletionService } from "../../../llm/protocol";
import { GameError } from "../../errors";
import {
  buildSubmitAppearanceTool,
  parseAppearance,
  SUBMIT_APPEARANCE_TOOL_FINGERPRINT,
} from "./prompt";
import type { AppearanceOptions, AppearanceRenderer } from "./types";

/** 默认渲染器：一次推理，由模型用终结工具交出文本。 */
export function llmAppearanceRenderer(deps: {
  service: ChatCompletionService;
}): AppearanceRenderer {
  return {
    id: `llm:${SUBMIT_APPEARANCE_TOOL_FINGERPRINT}`,
    async render(input, context) {
      let submitted: string | null = null;
      const submitAppearanceTool = buildSubmitAppearanceTool();

      const loop = await agentLoop({
        site: "appearance",
        name: context.actorName,
        inputMessage: input.task,
        messages: [{ type: "system", content: input.stylePack }],
        tools: [submitAppearanceTool],
        handlers: {
          [submitAppearanceTool.function.name]: (args) => {
            if (submitted !== null) {
              throw new GameError("invalid_action", "外观已提交");
            }
            submitted = parseAppearance(args, context.forbiddenNames);
            return "外观已提交";
          },
        },
        terminalTools: [submitAppearanceTool],
        service: deps.service,
        maxRounds: context.maxRounds,
        errorRetries: DEFAULT_ERROR_RETRIES,
        loopId: randomUUID(),
        ...(context.logger ? { logger: context.logger } : {}),
        ...(context.trace ? { trace: context.trace } : {}),
      });

      if (!loop.success) {
        return { text: null, reason: loopErrorReason(loop) ?? "推理未完成" };
      }
      return submitted === null
        ? {
            text: null,
            reason: `模型未调用 ${submitAppearanceTool.function.name} 提交${context.label}`,
          }
        : { text: submitted };
    },
  };
}

/** 显式 `renderer` 优先；否则用 `service` 造默认 LLM 渲染器。 */
export function appearanceRendererOf(options: AppearanceOptions): AppearanceRenderer {
  if (options.renderer) {
    return options.renderer;
  }
  if (!options.service) {
    throw new GameError("invalid_state", "外观渲染需要 service 或 renderer");
  }
  return llmAppearanceRenderer({ service: options.service });
}
