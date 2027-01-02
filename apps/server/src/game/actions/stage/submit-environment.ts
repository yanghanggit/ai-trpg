import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import type { StageAction } from "../../kernel/stage-action";
import type { Executor, StageRow } from "../../persistence/rows";
import { setStageEnvironment } from "../../persistence/stages";
import { STAGE_ACTION_TOOL_NAMES } from "../tool-names";
import { recordStageEvent } from "./record-event";

export function buildSubmitEnvironmentTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_ACTION_TOOL_NAMES.submit_environment,
      description:
        "提交本舞台 environment 的完整快照；它是普通写动作，不结束本回合。没有变化就不要调用。",
      parameters: {
        type: "object",
        properties: {
          environment: {
            type: "string",
            description:
              "更新后的完整 environment 快照；只写此刻可被观察到的状态，不含角色名、角色行动，也不要点名还没打通的通道对面是哪里。",
          },
        },
        required: ["environment"],
      },
    },
  };
}

export function parseEnvironment(args: Record<string, unknown>): string | undefined {
  const environment = typeof args.environment === "string" ? args.environment.trim() : "";
  return environment.length > 0 ? environment : undefined;
}

export async function applySubmitEnvironment(
  tx: Executor,
  input: {
    gameId: string;
    stage: StageRow;
    action: Extract<StageAction, { kind: "submit_environment" }>;
    trace: TraceContext | undefined;
  },
): Promise<void> {
  const { gameId, stage, action, trace } = input;
  if (action.environment === stage.environment) {
    return;
  }
  await setStageEnvironment(tx, stage.id, action.environment);
  await recordStageEvent(tx, {
    gameId,
    stageId: stage.id,
    content: `${stage.name}的环境发生了变化。\n${action.environment}`,
    meta: { eventKind: "environment_change" },
    actionKind: action.kind,
    trace,
  });
}
