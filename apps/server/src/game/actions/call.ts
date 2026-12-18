import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { allowedActionKinds } from "../actions";
import { GameError } from "../errors";
import { assertNoSystemReference, isHandleRef } from "../kernel/addressing";
import { renderCall } from "../kernel/observation-text";
import type { CallAction } from "../kernel/types";
import { resolveActionSources } from "../lookup";
import { appendDirectObservation } from "../observations";
import { resolveActorByNameInWorld } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import type { Executor, WorldRow } from "../persistence/rows";
import type { ResolvedCall } from "../settle-plan/types";
import { actionTagsSchema, parseActionTags } from "./tags";
import { ACTION_TOOL_NAMES } from "./tool-names";

/**
 * 用目标的真名跨舞台传话。
 *
 * 目标必须写 `actors.name`（真名），不接受 #编号 或 id；必须在其他舞台，
 * 且双方都必须拥有 `call` 能力。只有目标听见；
 * 传音不在结构上携带发起人：要让对方知道是谁，得自己写进 message。
 */
export function buildCallTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.call,
      description:
        "把一次跨舞台传音加入计划：只有目标能听见。传音不会自动暴露你是谁；想让对方知道，就把自称写进 message。一次调用是一整段传音，对同一对象的传音合并在一次调用里。",
      parameters: {
        type: "object",
        properties: {
          targetActorName: {
            type: "string",
            description: "目标的真名（不在当前舞台、具备远程通讯能力；不是引用或 id）",
          },
          message: {
            type: "string",
            description:
              "传过去的整段台词：自然口语，不写动作、心理、旁白，少用比喻、格言；多句写在同一段里，不拆成多次 call",
          },
          tags: actionTagsSchema,
        },
        required: ["targetActorName", "message", "tags"],
      },
    },
  };
}

export function parseCall(args: Record<string, unknown>): CallAction {
  const message = typeof args.message === "string" ? args.message : "";
  const targetActorName =
    typeof args.targetActorName === "string" ? args.targetActorName.trim() : "";
  if (message.trim().length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.call} 需要非空 message`);
  }
  assertNoSystemReference(message);
  if (targetActorName.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.call} 需要非空 targetActorName`);
  }
  if (isHandleRef(targetActorName)) {
    throw new GameError(
      "invalid_action",
      `${ACTION_TOOL_NAMES.call} 的目标必须使用真名，不能用编号占位`,
    );
  }
  const tags = parseActionTags(args.tags, ACTION_TOOL_NAMES.call);
  return {
    kind: "call",
    targetActorName,
    message,
    ...(tags === undefined ? {} : { tags }),
  };
}

export async function resolveCall(
  executor: Executor,
  world: WorldRow,
  stage: ResolvedCall["stage"],
  actorId: string,
  action: CallAction,
): Promise<ResolvedCall> {
  assertNoSystemReference(action.message);
  if (isHandleRef(action.targetActorName)) {
    throw new GameError(
      "invalid_action",
      `${ACTION_TOOL_NAMES.call} 的目标必须使用真名，不能用编号占位`,
    );
  }
  const target = await resolveActorByNameInWorld(executor, world.id, action.targetActorName);
  if (target.actor.id === actorId) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.call} 的目标不能是自己`);
  }
  if (target.stage.id === stage.id) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.call} 只能对不在当前舞台的角色使用`);
  }
  // 与 `resolvePlan` 用同一份合并口径，避免两处各算一遍。
  const targetSources = await resolveActionSources(executor, target.actor);
  if (
    !allowedActionKinds(target.actor.actions, targetSources.slot, targetSources.held).includes(
      "call",
    )
  ) {
    throw new GameError("invalid_action", `目标没有传音能力: ${target.actor.name}`);
  }
  return {
    kind: "call",
    action,
    stage,
    target: target.actor,
    targetActorStage: target.stage,
  };
}

export async function applyCall(
  executor: Executor,
  gameId: string,
  resolved: ResolvedCall,
  trace?: TraceContext,
): Promise<string> {
  const target = resolved.target;
  const targetActorStage = resolved.targetActorStage;
  await appendPublicMessage(executor, gameId, null, {
    kind: "call",
    stageId: targetActorStage.id,
    targetActorId: target.id,
    content: `隔空传音给${target.name}：${resolved.action.message}`,
  });
  await appendDirectObservation(
    executor,
    gameId,
    targetActorStage.id,
    target.id,
    renderCall(targetActorStage, { target: { id: target.id }, message: resolved.action.message }),
    trace,
  );
  return `你把话传到了对方那里：${resolved.action.message}`;
}
