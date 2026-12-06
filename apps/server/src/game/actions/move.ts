import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import { mentionOf } from "../kernel/addressing";
import { renderAction, renderEnvironmentChange, withAppearances } from "../kernel/observation-text";
import type { MoveAction } from "../kernel/types";
import { resolveAdjacentStage } from "../lookup";
import { appendCustomStageObservation, appendStageMemory } from "../observations";
import { moveActorToStage } from "../persistence/actors";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor, WorldRow } from "../persistence/rows";
import { recordStageVisit } from "../persistence/visits";
import type { ResolvedMove } from "../settle-plan/types";
import { ACTION_TOOL_NAMES } from "./tool-names";

export function buildMoveTool(stageNames: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.move,
      description: "把一次移动加入计划：沿舞台连接前往一个相邻舞台。",
      parameters: {
        type: "object",
        properties: {
          targetStageName: {
            type: "string",
            description: "要前往的相邻舞台：舞台名 或 #编号",
            ...(stageNames.length > 0 ? { enum: [...stageNames] } : {}),
          },
        },
        required: ["targetStageName"],
      },
    },
  };
}

export function parseMove(args: Record<string, unknown>): MoveAction {
  const targetStageName =
    typeof args.targetStageName === "string" ? args.targetStageName.trim() : "";
  if (targetStageName.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.move} 需要非空 targetStageName`);
  }
  return { kind: "move", targetStageName };
}

export async function resolveMove(
  executor: Executor,
  world: WorldRow,
  stage: ResolvedMove["stage"],
  action: MoveAction,
): Promise<ResolvedMove> {
  const targetStage = await resolveAdjacentStage(executor, world, stage, action.targetStageName);
  return { kind: "move", action, stage, targetStage };
}

export async function applyMove(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedMove,
  now: Date,
  trace?: TraceContext,
): Promise<string> {
  const target = resolved.targetStage;
  // 离开观察要在移动前写：此时移动者仍在本舞台，观察者才能拿到他的引用。
  await appendCustomStageObservation(
    executor,
    gameId,
    resolved.stage.id,
    actorRow.actor.id,
    (_observerId, address) =>
      renderAction(
        withAppearances(
          `# 舞台动态\n${mentionOf(address(actorRow.actor.id))}离开了${resolved.stage.name}。`,
          [address(actorRow.actor.id)],
        ),
        resolved.stage.id,
      ),
    trace,
  );
  await moveActorToStage(executor, actorRow.actor.id, target.id, now);
  await recordStageVisit(executor, gameId, actorRow.actor.id, target.id, now);
  await appendPublicMessage(executor, gameId, actorRow.actor.id, {
    kind: "move",
    stageId: target.id,
    content: `${actorRow.actor.name}从${resolved.stage.name}走向${target.name}。`,
    // 行上的 `stageId` 只记目的地；起点只有这里记。
    payload: { fromStageId: resolved.stage.id, toStageId: target.id },
  });
  // 信息不对称：旧舞台只知道「他走了」，新舞台只知道「他来了」，完整路线只有移动者知道。
  const leaveText = `${actorRow.actor.name}离开了${resolved.stage.name}。`;
  const enterText = `${actorRow.actor.name}进入了${target.name}。`;

  // 此时移动者已在目标舞台，所以不会被自己收到。
  await appendCustomStageObservation(
    executor,
    gameId,
    target.id,
    actorRow.actor.id,
    (_observerId, address) =>
      renderEnvironmentChange(
        withAppearances(
          `# 环境变化\n${mentionOf(address(actorRow.actor.id))}进入了${target.name}。`,
          [address(actorRow.actor.id)],
        ),
        target.id,
      ),
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${leaveText}`,
    {
      eventKind: "move_leave",
    },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    target.id,
    `# 舞台事件\n${enterText}`,
    {
      eventKind: "move_enter",
    },
    trace,
  );
  return `你从${resolved.stage.name}抵达了${target.name}。`;
}
