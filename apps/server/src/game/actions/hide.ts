import type { ToolDefinition } from "../../llm/types";
import type { HideAction } from "../kernel/actor-action";
import { setActorConcealed } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedHide } from "../settle-plan/types";
import { CONCEALMENT_BOUNDARY_SENTENCE } from ".";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildHideTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.hide,
      description: `把一次隐匿加入计划：旁人不再被动看见你。${CONCEALMENT_BOUNDARY_SENTENCE}`,
      parameters: { type: "object", properties: {}, required: [] },
    },
  };
}

export function parseHide(): HideAction {
  return { kind: "hide" };
}

export function resolveHide(stage: ResolvedHide["stage"], action: HideAction): ResolvedHide {
  return { kind: "hide", action, stage };
}

/** 隐入暗处：记一条受众为当事人的公共事件；不写舞台/世界记忆或旁人观察。 */
export async function applyHide(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  stage: ResolvedHide["stage"],
  now: Date,
): Promise<string> {
  if (actorRow.actor.concealed) {
    return "你已经在隐匿中。";
  }
  await setActorConcealed(executor, actorRow.actor.id, true, now);
  actorRow.actor.concealed = true;
  await appendPublicMessage(executor, gameId, actorRow.actor.id, {
    kind: "hide",
    stageId: stage.id,
    content: `${actorRow.actor.name}隐入暗处。`,
  });
  return `你隐入暗处，旁人暂时看不见你。`;
}
