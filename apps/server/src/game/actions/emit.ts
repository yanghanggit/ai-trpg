import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { EmitAction } from "../kernel/actor-action";
import { renderEmit } from "../kernel/observation-text/emit";
import { appendCustomStageObservation } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import { actionTagsSchema, parseActionTags } from "./tags";
import { ACTION_TOOL_NAMES } from "./tool-names";
import type { ResolvedEmit } from "./types";

/** 工具说明把非语言表示与台词分开，避免模型写成对白。 */
export function buildEmitTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.emit,
      description:
        "把一次非语言公开表示加入计划：向当前舞台的所有角色发出无语言语义的表示（叫声、姿态、气味、光、威吓等），没有指定对象。只写可见可闻的表现本身，不写翻译成人话的台词。同一回合的表示合并在一次调用里。",
      parameters: {
        type: "object",
        properties: {
          message: {
            type: "string",
            description:
              "发出的整段表示：写具体的可见可闻表现（声音、姿态、气味、光等），不写人类台词与引号，不写心理；多句写在同一段里，不拆成多次 emit",
          },
          tags: actionTagsSchema,
        },
        required: ["message", "tags"],
      },
    },
  };
}

export function parseEmit(args: Record<string, unknown>): EmitAction {
  const message = typeof args.message === "string" ? args.message : "";
  if (message.trim().length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.emit} 需要非空 message`);
  }
  const tags = parseActionTags(args.tags, ACTION_TOOL_NAMES.emit);
  return {
    kind: "emit",
    message,
    ...(tags === undefined ? {} : { tags }),
  };
}

export async function applyEmit(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedEmit,
  trace?: TraceContext,
): Promise<string> {
  const source = { id: actorRow.actor.id, name: actorRow.actor.name };
  await appendPublicMessage(executor, gameId, source.id, {
    kind: "emit",
    stageId: resolved.stage.id,
    content: `${source.name}发出：${resolved.action.message}`,
  });
  await appendCustomStageObservation(
    executor,
    gameId,
    resolved.stage.id,
    source.id,
    (_observerId, address) =>
      renderEmit(resolved.stage, { source, message: resolved.action.message }, address),
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${source.name}发出：${resolved.action.message}`,
    { eventKind: "emit" },
    trace,
  );
  return `你（舞台：${resolved.stage.name}）发出：${resolved.action.message}`;
}
