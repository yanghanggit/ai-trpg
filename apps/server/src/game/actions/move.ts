import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { GameError } from "../errors";
import type { MoveAction } from "../kernel/actor-action";
import { mentionOf } from "../kernel/addressing/projection";
import { parseStageSeq, type StageSeq } from "../kernel/addressing/refs";
import { renderAction, renderEnvironmentChange } from "../kernel/observation-text/action";
import { withAppearances } from "../kernel/observation-text/text";
import { resolveStageByControlRef, resolveStageBySeq } from "../lookup";
import { appendCustomStageObservation } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { moveActorToStage } from "../persistence/actors";
import { resolveDirectedPassage } from "../persistence/edges";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor, WorldRow } from "../persistence/rows";
import { recordStageVisit } from "../persistence/visits";
import type { ResolvedMove } from "../settle-plan/types";
import { ACTION_TOOL_NAMES } from "./tool-names";

export type MoveExitOption = {
  anchorKey: string;
  anchorName: string;
  targetStageSeq: StageSeq;
  displayLabel: string;
};

export type MoveStageRef = { stageSeq: StageSeq; displayLabel: string };

export function buildMoveTool(
  exits: readonly MoveExitOption[],
  stageRefs: readonly MoveStageRef[],
): ToolDefinition {
  const anchorKeys = [...new Set(exits.map((exit) => exit.anchorKey))];
  const targetSeqs = [
    ...new Set([
      ...stageRefs.map((ref) => ref.stageSeq),
      ...exits.map((exit) => exit.targetStageSeq),
    ]),
  ];
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.move,
      description:
        "把一次移动加入计划：从当前舞台的一扇通道口前往一个相邻舞台。" +
        "必须同时给出出口与目的地，两者要对应同一条通道。",
      parameters: {
        type: "object",
        properties: {
          fromAnchorKey: {
            type: "string",
            description: "当前舞台上的通道口锚点 key（哪扇门）",
            ...(anchorKeys.length > 0 ? { enum: anchorKeys } : {}),
          },
          targetStageSeq: {
            type: "integer",
            description: "要前往的相邻舞台：填当前环境或工具列表里的目标舞台序号",
            ...(targetSeqs.length > 0 ? { enum: targetSeqs } : {}),
          },
        },
        required: ["fromAnchorKey", "targetStageSeq"],
      },
    },
  };
}

export function parseMove(args: Record<string, unknown>): MoveAction {
  const targetStageSeq = parseStageSeq(
    args.targetStageSeq,
    `${ACTION_TOOL_NAMES.move} 的 targetStageSeq`,
  );
  const fromAnchorKey = typeof args.fromAnchorKey === "string" ? args.fromAnchorKey.trim() : "";
  return {
    kind: "move",
    targetStageSeq,
    ...(fromAnchorKey.length === 0 ? {} : { fromAnchorKey }),
  };
}

function anchorNameOf(stage: Pick<ResolvedMove["stage"], "anchors">, anchorKey: string): string {
  return stage.anchors.find((anchor) => anchor.key === anchorKey)?.name ?? anchorKey;
}

export async function resolveMove(
  executor: Executor,
  world: WorldRow,
  stage: ResolvedMove["stage"],
  action: MoveAction,
): Promise<ResolvedMove> {
  const targetStage =
    action.targetStageSeq !== undefined
      ? await resolveStageBySeq(executor, world, action.targetStageSeq)
      : action.targetStageName !== undefined
        ? await resolveStageByControlRef(executor, world, action.targetStageName)
        : (() => {
            throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.move} 缺少目标舞台`);
          })();
  let fromAnchorKey: string | undefined;
  if (action.fromAnchorKey !== undefined) {
    const anchor = stage.anchors.find((candidate) => candidate.key === action.fromAnchorKey);
    if (!anchor) {
      throw new GameError("invalid_action", `当前舞台没有这个出口: ${action.fromAnchorKey}`);
    }
    fromAnchorKey = anchor.key;
  }

  const passage = await resolveDirectedPassage(
    executor,
    world.id,
    stage.id,
    targetStage.id,
    fromAnchorKey,
  );
  if (passage.kind === "ambiguous") {
    throw new GameError(
      "invalid_action",
      `从 ${stage.name} 到 ${targetStage.name} 有多条通道，请指定出口`,
    );
  }
  if (passage.kind === "none") {
    throw new GameError(
      "invalid_action",
      action.fromAnchorKey === undefined
        ? `没有从 ${stage.name} 到 ${targetStage.name} 的通道`
        : `「${anchorNameOf(stage, action.fromAnchorKey)}」不是从 ${stage.name} 通往 ${targetStage.name} 的出口`,
    );
  }
  if (passage.passage.state !== "open") {
    throw new GameError(
      "invalid_action",
      `从 ${stage.name} 的「${anchorNameOf(stage, passage.passage.fromAnchorKey)}」通往 ${targetStage.name} 的通道还封着`,
    );
  }

  return {
    kind: "move",
    action,
    stage,
    targetStage,
    passageId: passage.passage.id,
    fromAnchorKey: passage.passage.fromAnchorKey,
    fromAnchorName: anchorNameOf(stage, passage.passage.fromAnchorKey),
    toAnchorKey: passage.passage.toAnchorKey,
    toAnchorName: anchorNameOf(targetStage, passage.passage.toAnchorKey),
  };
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
  const actorName = actorRow.actor.name;
  // 离开观察要在移动前写：此时移动者仍在本舞台，观察者才能拿到他的引用。
  await appendCustomStageObservation(
    executor,
    gameId,
    resolved.stage.id,
    actorRow.actor.id,
    (_observerId, address) =>
      renderAction(
        withAppearances(
          `# 舞台动态\n${mentionOf(address(actorRow.actor.id))}从「${resolved.fromAnchorName}」离开了${resolved.stage.name}。`,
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
    content: `${actorName}从${resolved.stage.name}的「${resolved.fromAnchorName}」离开，从${target.name}的「${resolved.toAnchorName}」进入${target.name}。`,
    // 行上的 `stageId` 只记目的地；起点与两端的通道口都在这里。
    payload: {
      fromStageId: resolved.stage.id,
      toStageId: target.id,
      fromAnchorKey: resolved.fromAnchorKey,
      fromAnchorName: resolved.fromAnchorName,
      toAnchorKey: resolved.toAnchorKey,
      toAnchorName: resolved.toAnchorName,
    },
  });
  // 起点只记本端出口，终点只记本端入口。
  const leaveText = `${actorName}从「${resolved.fromAnchorName}」离开了${resolved.stage.name}。`;
  const enterText = `${actorName}从「${resolved.toAnchorName}」进入了${target.name}。`;

  // 此时移动者已在目标舞台，所以不会被自己收到。
  await appendCustomStageObservation(
    executor,
    gameId,
    target.id,
    actorRow.actor.id,
    (_observerId, address) =>
      renderEnvironmentChange(
        withAppearances(
          `# 环境变化\n${mentionOf(address(actorRow.actor.id))}从「${resolved.toAnchorName}」进入了${target.name}。`,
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
      fromAnchorKey: resolved.fromAnchorKey,
      fromAnchorName: resolved.fromAnchorName,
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
      toAnchorKey: resolved.toAnchorKey,
      toAnchorName: resolved.toAnchorName,
    },
    trace,
  );
  return `你从${resolved.stage.name}的「${resolved.fromAnchorName}」离开，经${target.name}的「${resolved.toAnchorName}」进入${target.name}。`;
}
