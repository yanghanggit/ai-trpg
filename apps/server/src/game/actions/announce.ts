import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import { assertNoSystemReference } from "../kernel/addressing";
import type { AnnounceAction } from "../kernel/types";
import { appendCommunicationObservations, appendStageMemory } from "../observations";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedAnnounce } from "../settle-plan/types";
import { actionTagsSchema, parseActionTags } from "./tags";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildAnnounceTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.announce,
      description:
        "把一次公开宣告加入计划：向当前舞台的所有角色说一整段话，没有指定对象。同一回合的宣告合并在一次调用里。",
      parameters: {
        type: "object",
        properties: {
          message: {
            type: "string",
            description:
              "公开说出的整段台词：自然口语，不写动作、心理、旁白，少用比喻、格言；多句写在同一段里，不拆成多次 announce",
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
  assertNoSystemReference(message);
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
