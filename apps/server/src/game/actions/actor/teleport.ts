import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import type { TeleportAction } from "../../kernel/actor-action";
import { mentionOf } from "../../kernel/addressing/projection";
import { UNNAMED_STAGE_LABEL } from "../../kernel/addressing/refs";
import { renderAction, renderEnvironmentChange } from "../../kernel/observation-text/action";
import { withAppearances } from "../../kernel/observation-text/text";
import { appendCustomStageObservation } from "../../observations/broadcast";
import { appendStageMemory } from "../../observations/direct";
import { moveActorToStage } from "../../persistence/actors";
import { appendPublicMessage } from "../../persistence/game-messages";
import type { ActorWithStageRow, Executor, WorldRow } from "../../persistence/rows";
import { loadStageInWorldByName } from "../../persistence/stages";
import { recordStageVisit } from "../../persistence/visits";
import { ACTION_TOOL_NAMES } from "../tool-names";
import type { ResolvedTeleport } from "./types";

export function buildTeleportTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.teleport,
      description: `传送到一个舞台；写它的真名，「${UNNAMED_STAGE_LABEL}」只是展示占位，不是舞台名。一次跳跃，不查通道也没有门，不沿路径移动，也不产生中间舞台的观察。`,
      parameters: {
        type: "object",
        properties: {
          targetStageName: {
            type: "string",
            description: "目标舞台的真名；服务端按名字解析舞台",
          },
        },
        required: ["targetStageName"],
      },
    },
  };
}

/** 传送只按真名解析并校验目标存在、非当前舞台、两端未禁传。 */
export function parseTeleport(args: Record<string, unknown>): TeleportAction {
  const targetStageName =
    typeof args.targetStageName === "string" ? args.targetStageName.trim() : "";
  if (targetStageName.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.teleport} 需要非空 targetStageName`);
  }
  return { kind: "teleport", targetStageName };
}

export async function resolveTeleport(
  executor: Executor,
  world: WorldRow,
  stage: ResolvedTeleport["stage"],
  action: TeleportAction,
): Promise<ResolvedTeleport> {
  const targetStage = await loadStageInWorldByName(
    executor,
    world.id,
    action.targetStageName.trim(),
  );
  if (!targetStage) {
    throw new GameError("invalid_action", `目标舞台不存在: ${action.targetStageName}`);
  }
  if (targetStage.id === stage.id) {
    throw new GameError("invalid_action", "不能传送到当前舞台");
  }
  if (stage.teleportBlocked) {
    throw new GameError("invalid_action", `当前舞台禁止传送: ${stage.name}`);
  }
  if (targetStage.teleportBlocked) {
    throw new GameError("invalid_action", `目标舞台禁止传送: ${targetStage.name}`);
  }
  return { kind: "teleport", action, stage, targetStage };
}

export async function applyTeleport(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedTeleport,
  now: Date,
  trace?: TraceContext,
): Promise<string> {
  const target = resolved.targetStage;
  const actorName = actorRow.actor.name;
  const sourceName = resolved.stage.name;
  const targetName = target.name;

  // 离开与到达是瞬时事实：源舞台看到消失，目标舞台看到出现。
  await appendCustomStageObservation(
    executor,
    gameId,
    resolved.stage.id,
    actorRow.actor.id,
    (_observerId, address) =>
      renderAction(
        withAppearances(`# 舞台动态\n${mentionOf(address(actorRow.actor.id))}在原地消失了。`, [
          address(actorRow.actor.id),
        ]),
        resolved.stage.id,
      ),
    trace,
  );
  await moveActorToStage(executor, actorRow.actor.id, target.id, now);
  await recordStageVisit(executor, gameId, actorRow.actor.id, target.id, now);
  await appendPublicMessage(executor, gameId, actorRow.actor.id, {
    kind: "teleport",
    stageId: target.id,
    content: `${actorRow.actor.name}从${resolved.stage.name}传送到${target.name}。`,
    // 同 move：行上的 `stageId` 只记目的地，起点在这里。
    payload: { fromStageId: resolved.stage.id, toStageId: target.id },
  });
  await appendCustomStageObservation(
    executor,
    gameId,
    target.id,
    actorRow.actor.id,
    (_observerId, address) =>
      renderEnvironmentChange(
        withAppearances(`# 环境变化\n${mentionOf(address(actorRow.actor.id))}凭空出现在这里。`, [
          address(actorRow.actor.id),
        ]),
        target.id,
      ),
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${actorName}传送离开了${sourceName}。`,
    { eventKind: "teleport_leave", targetStageId: target.id },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    target.id,
    `# 舞台事件\n${actorName}传送抵达了${targetName}。`,
    { eventKind: "teleport_enter", targetStageId: resolved.stage.id },
    trace,
  );
  return `你从${sourceName}传送到了${targetName}；没有经过任何门。`;
}
