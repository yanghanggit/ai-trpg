import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import type { EmanateAction } from "../../kernel/actor-action";
import { renderEmanate } from "../../kernel/observation-text/emanate";
import { appendCustomStageObservation } from "../../observations/broadcast";
import { appendStageMemory } from "../../observations/direct";
import { appendPublicMessage } from "../../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../../persistence/rows";
import { ACTION_TOOL_NAMES } from "../tool-names";
import { actionTagsSchema, parseActionTags } from "./tags";
import type { ResolvedEmanate } from "./types";

/** 工具说明把非语言表示与台词分开，避免模型写成对白。 */
export function buildEmanateTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.emanate,
      description: "向当前舞台发出无语言语义的公开表示。",
      parameters: {
        type: "object",
        properties: {
          message: {
            type: "string",
            description:
              "发出的整段表示：写具体的可见可闻表现，不写台词与引号，不写心理；多句写在同一段里",
          },
          tags: actionTagsSchema,
        },
        required: ["message", "tags"],
      },
    },
  };
}

export function parseEmanate(args: Record<string, unknown>): EmanateAction {
  const message = typeof args.message === "string" ? args.message : "";
  if (message.trim().length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.emanate} 需要非空 message`);
  }
  const tags = parseActionTags(args.tags, ACTION_TOOL_NAMES.emanate);
  return {
    kind: "emanate",
    message,
    ...(tags === undefined ? {} : { tags }),
  };
}

export async function applyEmanate(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedEmanate,
  trace?: TraceContext,
): Promise<string> {
  const source = { id: actorRow.actor.id, name: actorRow.actor.name };
  await appendPublicMessage(executor, gameId, source.id, {
    kind: "emanate",
    stageId: resolved.stage.id,
    content: `${source.name}发出：${resolved.action.message}`,
  });
  await appendCustomStageObservation(
    executor,
    gameId,
    resolved.stage.id,
    source.id,
    (_observerId, address) =>
      renderEmanate(resolved.stage, { source, message: resolved.action.message }, address),
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${source.name}发出：${resolved.action.message}`,
    { eventKind: "emanate" },
    trace,
  );
  return `你（舞台：${resolved.stage.name}）发出：${resolved.action.message}`;
}
