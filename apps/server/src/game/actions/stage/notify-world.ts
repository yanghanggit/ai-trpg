import type { ToolDefinition } from "../../../llm/types";
import { type TraceContext, traceEvent } from "../../../var-files/trace";
import { GameError } from "../../errors";
import type { StageAction } from "../../kernel/stage-action";
import { appendWorldNotification } from "../../memory/world-channel";
import { appendStageMemory } from "../../observations/direct";
import type { Executor, StageRow, WorldRow } from "../../persistence/rows";
import { STAGE_ACTION_TOOL_NAMES } from "../tool-names";

/** 把一条需要世界知晓的舞台报告记进本回合，算本回合的一条写库动作。 */
export function buildNotifyWorldTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_ACTION_TOOL_NAMES.notify_world,
      description: `把一条需要世界知晓的舞台报告记进本回合，算本回合的一条写库动作。报告只写本舞台已发生的事实与需要裁决的问题，不写裁决、结论与后果；状态描述、担忧与请求知情都不是事实，不要报。`,
      parameters: {
        type: "object",
        properties: {
          content: {
            type: "string",
            description: "发给世界的舞台报告。",
          },
        },
        required: ["content"],
      },
    },
  };
}

export function parseWorldNotification(args: Record<string, unknown>): string {
  const content = typeof args.content === "string" ? args.content.trim() : "";
  if (content.length === 0) {
    throw new GameError(
      "invalid_action",
      `${STAGE_ACTION_TOOL_NAMES.notify_world} 需要非空 content`,
    );
  }
  return content;
}

export async function applyNotifyWorld(
  tx: Executor,
  input: {
    gameId: string;
    world: WorldRow;
    stage: StageRow;
    action: Extract<StageAction, { kind: "notify_world" }>;
    trace: TraceContext | undefined;
  },
): Promise<void> {
  const { gameId, world, stage, action, trace } = input;
  await appendWorldNotification(tx, gameId, world.id, stage, action.notification, trace);
  await appendStageMemory(
    tx,
    gameId,
    stage.id,
    `# 舞台事件\n${stage.name}向世界发出通知：${action.notification}`,
    { eventKind: "world_notification" },
    trace,
  );
  await traceEvent(trace, {
    event: "applied",
    actionKind: action.kind,
    feedback: action.notification,
  });
}
