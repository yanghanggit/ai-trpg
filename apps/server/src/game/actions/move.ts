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
import { ACTION_TOOL_NAMES } from "./tool-names";
import type { ResolvedMove } from "./types";

export type MoveExitOption = {
  gateKey: string;
  gateName: string;
  targetStageSeq: StageSeq;
  displayLabel: string;
};

export type MoveStageRef = { stageSeq: StageSeq; displayLabel: string };

export function buildMoveTool(
  exits: readonly MoveExitOption[],
  stageRefs: readonly MoveStageRef[],
): ToolDefinition {
  const gateKeys = [...new Set(exits.map((exit) => exit.gateKey))];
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
        "把一次移动加入计划：从当前舞台的一条通路前往一个相邻舞台。" +
        "必须同时给出通路与目的地，两者要对应同一条通道。",
      parameters: {
        type: "object",
        properties: {
          fromGateKey: {
            type: "string",
            description: "当前舞台上的通路 key（哪条通路）",
            ...(gateKeys.length > 0 ? { enum: gateKeys } : {}),
          },
          targetStageSeq: {
            type: "integer",
            description: "要前往的相邻舞台：填当前环境或工具列表里的目标舞台序号",
            ...(targetSeqs.length > 0 ? { enum: targetSeqs } : {}),
          },
        },
        required: ["fromGateKey", "targetStageSeq"],
      },
    },
  };
}

export function parseMove(args: Record<string, unknown>): MoveAction {
  const targetStageSeq = parseStageSeq(
    args.targetStageSeq,
    `${ACTION_TOOL_NAMES.move} 的 targetStageSeq`,
  );
  const fromGateKey = typeof args.fromGateKey === "string" ? args.fromGateKey.trim() : "";
  return {
    kind: "move",
    targetStageSeq,
    ...(fromGateKey.length === 0 ? {} : { fromGateKey }),
  };
}

function gateNameOf(stage: Pick<ResolvedMove["stage"], "gates">, gateKey: string): string {
  return stage.gates.find((gate) => gate.key === gateKey)?.name ?? gateKey;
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
  let fromGateKey: string | undefined;
  if (action.fromGateKey !== undefined) {
    const gate = stage.gates.find((candidate) => candidate.key === action.fromGateKey);
    if (!gate) {
      throw new GameError("invalid_action", `当前舞台没有这条通路: ${action.fromGateKey}`);
    }
    fromGateKey = gate.key;
  }

  const passage = await resolveDirectedPassage(
    executor,
    world.id,
    stage.id,
    targetStage.id,
    fromGateKey,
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
      action.fromGateKey === undefined
        ? `没有从 ${stage.name} 到 ${targetStage.name} 的通道`
        : `「${gateNameOf(stage, action.fromGateKey)}」不是从 ${stage.name} 通往 ${targetStage.name} 的通路`,
    );
  }
  if (passage.passage.state !== "open") {
    throw new GameError(
      "invalid_action",
      `从 ${stage.name} 的「${gateNameOf(stage, passage.passage.fromGateKey)}」通往 ${targetStage.name} 的通道还封着`,
    );
  }

  return {
    kind: "move",
    action,
    stage,
    targetStage,
    passageId: passage.passage.id,
    fromGateKey: passage.passage.fromGateKey,
    fromGateName: gateNameOf(stage, passage.passage.fromGateKey),
    toGateKey: passage.passage.toGateKey,
    toGateName: gateNameOf(targetStage, passage.passage.toGateKey),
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
          `# 舞台动态\n${mentionOf(address(actorRow.actor.id))}从「${resolved.fromGateName}」离开了${resolved.stage.name}。`,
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
    content: `${actorName}从${resolved.stage.name}的「${resolved.fromGateName}」离开，从${target.name}的「${resolved.toGateName}」进入${target.name}。`,
    // 行上的 `stageId` 只记目的地；起点与两端的通路都在这里。
    payload: {
      fromStageId: resolved.stage.id,
      toStageId: target.id,
      fromGateKey: resolved.fromGateKey,
      fromGateName: resolved.fromGateName,
      toGateKey: resolved.toGateKey,
      toGateName: resolved.toGateName,
    },
  });
  // 起点只记本端出口，终点只记本端入口。
  const leaveText = `${actorName}从「${resolved.fromGateName}」离开了${resolved.stage.name}。`;
  const enterText = `${actorName}从「${resolved.toGateName}」进入了${target.name}。`;

  // 此时移动者已在目标舞台，所以不会被自己收到。
  await appendCustomStageObservation(
    executor,
    gameId,
    target.id,
    actorRow.actor.id,
    (_observerId, address) =>
      renderEnvironmentChange(
        withAppearances(
          `# 环境变化\n${mentionOf(address(actorRow.actor.id))}从「${resolved.toGateName}」进入了${target.name}。`,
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
      fromGateKey: resolved.fromGateKey,
      fromGateName: resolved.fromGateName,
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
      toGateKey: resolved.toGateKey,
      toGateName: resolved.toGateName,
    },
    trace,
  );
  return `你从${resolved.stage.name}的「${resolved.fromGateName}」离开，经${target.name}的「${resolved.toGateName}」进入${target.name}。`;
}
