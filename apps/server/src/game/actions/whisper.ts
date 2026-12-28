import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { WhisperAction } from "../kernel/actor-action";
import { type AddressLookup, actionRef } from "../kernel/addressing/projection";
import type { SignatureSeq } from "../kernel/addressing/refs";
import { appendCommunicationObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedWhisper } from "../settle-plan/types";
import { actionTagsSchema, parseActionTags } from "./tags";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildWhisperTool(targets: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.whisper,
      description:
        "把一次耳语加入计划：对当前舞台的一个角色低声说一整段话，只有对方能听见。对同一对象的耳语合并在一次调用里。",
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: targetSeqSchema(
            targets,
            "当前舞台内唯一的耳语对象：填同舞台角色名单里的目标序号",
          ),
          message: {
            type: "string",
            description:
              "低声说出的整段台词：自然口语，不写动作、心理、旁白，少用比喻、格言；多句写在同一段里，不拆成多次 whisper",
          },
          tags: actionTagsSchema,
        },
        required: ["targetSignatureSeq", "message", "tags"],
      },
    },
  };
}

export function parseWhisper(args: Record<string, unknown>): WhisperAction {
  const message = typeof args.message === "string" ? args.message : "";
  if (message.trim().length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.whisper} 需要非空 message`);
  }
  const targetSignatureSeq = parseTargetSeq(args, ACTION_TOOL_NAMES.whisper);
  const tags = parseActionTags(args.tags, ACTION_TOOL_NAMES.whisper);
  return {
    kind: "whisper",
    targetSignatureSeq,
    message,
    ...(tags === undefined ? {} : { tags }),
  };
}

export function resolveWhisper(
  stage: ResolvedWhisper["stage"],
  actorId: string,
  action: WhisperAction,
  target: ResolvedWhisper["target"],
): ResolvedWhisper {
  if (target.id === actorId) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.whisper} 的目标不能是自己`);
  }
  return { kind: "whisper", action, stage, target };
}

export async function applyWhisper(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedWhisper,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<string> {
  const source = { id: actorRow.actor.id, name: actorRow.actor.name };
  const target = { id: resolved.target.id, name: resolved.target.name };
  await appendPublicMessage(executor, gameId, source.id, {
    kind: "whisper",
    stageId: resolved.stage.id,
    targetActorId: target.id,
    content: `${source.name}对${target.name}耳语：${resolved.action.message}`,
  });
  await appendCommunicationObservations(
    executor,
    gameId,
    resolved.stage,
    {
      source,
      message: resolved.action.message,
      kind: "whisper",
      target,
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${source.name}对${target.name}耳语。`,
    { eventKind: "whisper" },
    trace,
  );
  return `你对${actionRef(address(target.id))}耳语（舞台：${resolved.stage.name}）：${resolved.action.message}`;
}
