import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import type { AnnounceAction } from "../../kernel/actor-action";
import { appendCommunicationObservations } from "../../observations/broadcast";
import { appendStageMemory } from "../../observations/direct";
import { appendPublicMessage } from "../../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../../persistence/rows";
import { ACTION_TOOL_NAMES } from "../tool-names";
import { actionTagsSchema, parseActionTags } from "./tags";
import type { ResolvedAnnounce } from "./types";

export function buildAnnounceTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.announce,
      description: "向当前舞台公开说一整段话。",
      parameters: {
        type: "object",
        properties: {
          message: {
            type: "string",
            description: "公开说出的整段台词：自然口语，不写动作、心理、旁白；多句写在同一段里",
          },
          tags: actionTagsSchema,
        },
        required: ["message", "tags"],
      },
    },
  };
}

export function parseAnnounce(args: Record<string, unknown>): AnnounceAction {
  const message = typeof args.message === "string" ? args.message : "";
  if (message.trim().length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.announce} 需要非空 message`);
  }
  const tags = parseActionTags(args.tags, ACTION_TOOL_NAMES.announce);
  return {
    kind: "announce",
    message,
    ...(tags === undefined ? {} : { tags }),
  };
}

export async function applyAnnounce(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedAnnounce,
  trace?: TraceContext,
): Promise<string> {
  const source = { id: actorRow.actor.id, name: actorRow.actor.name };
  await appendPublicMessage(executor, gameId, source.id, {
    kind: "announce",
    stageId: resolved.stage.id,
    content: `${source.name}公开说：${resolved.action.message}`,
  });
  await appendCommunicationObservations(
    executor,
    gameId,
    resolved.stage,
    {
      source,
      message: resolved.action.message,
      kind: "announce",
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${source.name}公开说：${resolved.action.message}`,
    { eventKind: "announce" },
    trace,
  );
  return `你（舞台：${resolved.stage.name}）公开说：${resolved.action.message}`;
}
