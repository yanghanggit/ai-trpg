import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import type { WaitAction } from "../kernel/actor-action";
import { mentionOf } from "../kernel/addressing/projection";
import { renderAction } from "../kernel/observation-text/action";
import { withAppearances } from "../kernel/observation-text/text";
import { appendCustomStageObservation } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedWait } from "../settle-plan/types";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildWaitTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.wait,
      description: "把一次等待加入计划：留在原地继续观察，不改变舞台、道具或角色状态。",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  };
}

export function parseWait(): WaitAction {
  return { kind: "wait" };
}

export function resolveWait(stage: ResolvedWait["stage"], action: WaitAction): ResolvedWait {
  return { kind: "wait", action, stage };
}

export async function applyWait(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedWait,
  trace?: TraceContext,
): Promise<string> {
  const content = `${actorRow.actor.name}留在原地，继续观察四周。`;
  await appendPublicMessage(executor, gameId, actorRow.actor.id, {
    kind: "wait",
    stageId: resolved.stage.id,
    content,
  });
  await appendCustomStageObservation(
    executor,
    gameId,
    resolved.stage.id,
    actorRow.actor.id,
    (_observerId, address) =>
      renderAction(
        withAppearances(
          `# 舞台动态\n${mentionOf(address(actorRow.actor.id))}留在原地，继续观察四周。`,
          [address(actorRow.actor.id)],
        ),
        resolved.stage.id,
      ),
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${content}`,
    {
      eventKind: "wait",
    },
    trace,
  );
  return "你留在原地，继续观察四周。";
}
