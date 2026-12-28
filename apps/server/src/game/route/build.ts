import type { ActorWithStage } from "../actor-state/locate";
import { visitedStageIds } from "../actor-state/visit";
import type { GameStateSlice } from "../kernel/game-state";
import type { ConnectionState } from "../kernel/world-state";
import { resolveStageName } from "../stage-state/locate";
import type { RouteNode, RouteQuestion, RouteResolution, RouteWorld } from "./types";

/** 问路的两端准备：收窄世界图、把端点名解析成 id；不寻路，也不写记忆。 */

/** 收窄成一次路线回忆用的世界图；`visited` 恒含当前舞台。 */
export function routeWorldOf(input: {
  stages: readonly { id: string; seq: number; name: string; ordinal: number }[];
  connections: readonly Pick<ConnectionState, "fromStageId" | "toStageId" | "passage">[];
  visitedStageIds: Iterable<string>;
  currentStageId: string;
}): RouteWorld {
  const visited = new Set(input.visitedStageIds);
  visited.add(input.currentStageId);
  const stages: RouteNode[] = input.stages.map(({ id, seq, name, ordinal }) => ({
    id,
    seq,
    name,
    ordinal,
  }));
  return { stages, connections: input.connections, visited };
}

export function routeWorldFromState(state: GameStateSlice, current: ActorWithStage): RouteWorld {
  return routeWorldOf({
    stages: state.world.stages,
    connections: state.world.connections,
    visitedStageIds: visitedStageIds(state, current.actor.id),
    currentStageId: current.stage.id,
  });
}

/** 把端点名解析成舞台 id；不查知识账，解析不到时返回失败结论。 */
export function resolveRouteQuestion(
  state: GameStateSlice,
  current: ActorWithStage,
  question: RouteQuestion,
): RouteResolution {
  const to = resolveStageName(state, question.toStageRef);
  const fromRef = question.fromStageRef;
  const from =
    fromRef === undefined
      ? { ok: true as const, stage: current.stage }
      : resolveStageName(state, fromRef);
  if (!to.ok) {
    return {
      ok: false,
      failure: {
        ...(from.ok ? { fromStageId: from.stage.id } : { fromStageRef: fromRef }),
        toStageRef: question.toStageRef,
        reason: to.reason,
      },
    };
  }
  if (!from.ok) {
    return {
      ok: false,
      failure: { fromStageRef: fromRef, toStageRef: question.toStageRef, reason: from.reason },
    };
  }
  return { ok: true, query: { fromStageId: from.stage.id, toStageId: to.stage.id } };
}
