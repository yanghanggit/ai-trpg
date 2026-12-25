import type { GameMessage } from "../games/useGameMessages";
import type { EventContext, EventDisplayMode } from "./eventContext";

/** 只有当事人可见的事件 kind；受众规则归服务端 `message-audience.ts`，这里按展示需要镜像一份。 */
export const PRIVATE_EVENT_KINDS: ReadonlySet<string> = new Set([
  "whisper",
  "call",
  "steal",
  "hide",
]);

const RELOCATION_EVENT_KINDS: ReadonlySet<string> = new Set(["move", "teleport"]);

function payloadText(message: GameMessage, key: string): string | null {
  const value = message.payload[key];
  return typeof value === "string" ? value : null;
}

/**
 * 观看者视角的展示边界：默认放行，只拦私有动作、别舞台、隐匿者。
 * `full` 不过这一层；被拦下的事件仍留在记录里。
 */
export function isEventVisible(
  message: GameMessage,
  context: EventContext,
  mode: EventDisplayMode,
): boolean {
  if (mode === "full") {
    return true;
  }

  const viewerId = context.viewerActorId;
  const sourceId = message.sourceActorId;
  const targetId = message.targetActorId;

  if (PRIVATE_EVENT_KINDS.has(message.kind)) {
    return sourceId === viewerId || targetId === viewerId;
  }

  if (sourceId !== null && sourceId !== viewerId) {
    const source = context.actors.get(sourceId);
    if (source?.concealed === true) {
      return false;
    }
  }

  if (message.stageId === null) {
    return true;
  }

  if (message.stageId === context.stageId) {
    if (sourceId === null || sourceId === viewerId || targetId === viewerId) {
      return true;
    }
    if (context.stageActorIds.has(sourceId)) {
      return true;
    }
    const source = context.actors.get(sourceId);
    return source !== undefined && !source.concealed && source.stageId === context.stageId;
  }

  if (RELOCATION_EVENT_KINDS.has(message.kind)) {
    return payloadText(message, "fromStageId") === context.stageId;
  }

  return false;
}
