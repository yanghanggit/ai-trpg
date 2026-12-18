import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import { type AddressLookup, actionRef, assertNoSystemReference } from "../kernel/addressing";
import type { SayAction } from "../kernel/types";
import { appendCommunicationObservations, appendStageMemory } from "../observations";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedSay } from "../settle-plan/types";
import { actionTagsSchema, parseActionTags } from "./tags";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildSayTool(targets: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.say,
      description:
        "把一次公开说话加入计划：对当前舞台的一个角色说一整段话，舞台内其他角色也能听见。对同一对象的说话合并在一次调用里。",
      parameters: {
        type: "object",
        properties: {
          targetActorHandle: {
            type: "string",
            description: "当前舞台内唯一的说话对象：用同舞台角色列表里的名字 或 #编号 引用",
            ...(targets.length > 0 ? { enum: [...targets] } : {}),
          },
          message: {
            type: "string",
            description:
              "说出口的整段台词：自然口语，不写动作、心理、旁白，少用比喻、格言；多句写在同一段里，不拆成多次 say",
          },
          tags: actionTagsSchema,
        },
        required: ["targetActorHandle", "message", "tags"],
      },
    },
  };
}

export function parseSay(args: Record<string, unknown>): SayAction {
  const message = typeof args.message === "string" ? args.message : "";
  const targetActorHandle =
    typeof args.targetActorHandle === "string" ? args.targetActorHandle.trim() : "";
  if (message.trim().length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.say} 需要非空 message`);
  }
  assertNoSystemReference(message);
  if (targetActorHandle.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.say} 需要非空 targetActorHandle`);
  }
  const tags = parseActionTags(args.tags, ACTION_TOOL_NAMES.say);
  return {
    kind: "say",
    targetActorHandle,
    message,
    ...(tags === undefined ? {} : { tags }),
  };
}

export function resolveSay(
  stage: ResolvedSay["stage"],
  actorId: string,
  action: SayAction,
  target: ResolvedSay["target"],
): ResolvedSay {
  assertNoSystemReference(action.message);
  if (target.id === actorId) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.say} 的目标不能是自己`);
  }
  return { kind: "say", action, stage, target };
}

export async function applySay(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedSay,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<string> {
  const source = { id: actorRow.actor.id, name: actorRow.actor.name };
  const target = { id: resolved.target.id, name: resolved.target.name };
  await appendPublicMessage(executor, gameId, source.id, {
    kind: "say",
    stageId: resolved.stage.id,
    targetActorId: target.id,
    content: `${source.name}对${target.name}说：${resolved.action.message}`,
  });
  await appendCommunicationObservations(
    executor,
    gameId,
    resolved.stage,
    {
      source,
      message: resolved.action.message,
      kind: "say",
      target,
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${source.name}对${target.name}说：${resolved.action.message}`,
    { eventKind: "say" },
    trace,
  );
  return `你对${actionRef(address(target.id))}说（舞台：${resolved.stage.name}）：${resolved.action.message}`;
}
