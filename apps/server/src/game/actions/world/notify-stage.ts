import type { ToolDefinition } from "../../../llm/types";
import { type TraceContext, traceEvent } from "../../../var-files/trace";
import { GameError } from "../../errors";
import { parseStageSeq, type StageSeq } from "../../kernel/addressing/refs";
import type { WorldAction } from "../../kernel/plan/world";
import { appendStageDirective } from "../../memory/world-channel";
import type { Executor, StageRow } from "../../persistence/rows";
import { WORLD_ACTION_TOOL_NAMES } from "../tool-names";

/** 构造 world 向 stage 下发裁决的工具。 */
export function buildNotifyStageTool(stageSeqs: readonly StageSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: WORLD_ACTION_TOOL_NAMES.notify_stage,
      description:
        "把一条世界裁决或世界级变化下发给指定舞台，写入该舞台 memory，供其下一回合读取。",
      parameters: {
        type: "object",
        properties: {
          stageSeq: {
            type: "integer",
            description: "接收世界裁决的舞台序号",
            ...(stageSeqs.length > 0 ? { enum: [...stageSeqs] } : {}),
          },
          content: {
            type: "string",
            description: "世界裁决或跨舞台变化；写清楚舞台应知道什么。",
          },
        },
        required: ["stageSeq", "content"],
      },
    },
  };
}

/** 解析下发裁决。 */
export function parseNotifyStage(args: Record<string, unknown>): WorldAction {
  const stageSeq = parseStageSeq(
    args.stageSeq,
    `${WORLD_ACTION_TOOL_NAMES.notify_stage} 的 stageSeq`,
  );
  const content = typeof args.content === "string" ? args.content.trim() : "";
  if (content.length === 0) {
    throw new GameError(
      "invalid_action",
      `${WORLD_ACTION_TOOL_NAMES.notify_stage} 需要非空 content`,
    );
  }
  return { kind: "notify_stage", stageSeq, content };
}

export async function applyNotifyStage(
  tx: Executor,
  input: {
    gameId: string;
    worldId: string;
    stage: Pick<StageRow, "id" | "name">;
    action: Extract<WorldAction, { kind: "notify_stage" }>;
    trace: TraceContext | undefined;
  },
): Promise<void> {
  const { gameId, worldId, stage, action, trace } = input;
  await appendStageDirective(tx, gameId, stage.id, worldId, action.content, trace);
  await traceEvent(trace, {
    event: "applied",
    actionKind: action.kind,
    detail: { stageName: stage.name },
  });
}
