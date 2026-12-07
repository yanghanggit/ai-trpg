import { visitedStagesForActor } from "../actor-state";
import { handleOf } from "../kernel/addressing";
import type { GameStateSlice } from "../kernel/types";
import { buildEdgeIndex } from "../stage-state";
import type { ViewerKnownWorld, ViewerPassage, ViewerPlace } from "./types";

/**
 * 一个角色知道的那部分世界：地图画的就是这一份。
 *
 * 已知的地方只有两类来源：他到过的舞台，与站在到过的舞台上看见的门后。前者给名字、
 * 给此刻的人数；后者只有地址——没去过就既没名字也不知道那边有几个人。
 *
 * 通路按方向给，并且只收「从他去过的那一头看过去」的那些：站在哪儿，就看得见哪儿
 * 的门，以及门此刻通着还是封着。
 *
 * 封着的门是有条件的：只有那头也去过才摆上来。一扇打不开的门后面是什么，他既没有
 * 名字也没有编号——摆出一个 `#7` 就等于凭空告诉他「那边有一处地方」。
 */
export function knownWorldOfActor(
  state: GameStateSlice,
  actorId: string,
  /** 那座舞台此刻看得见几个人（按观察者的感知规则数，隐匿的不算）。 */
  headcountOf: (stageId: string) => number,
): ViewerKnownWorld {
  const visited = visitedStagesForActor(state, actorId);
  const visitedIds = new Set(visited.map((stage) => stage.id));
  const stageById = new Map(state.world.stages.map((stage) => [stage.id, stage]));
  const edges = buildEdgeIndex(state.world.connections);

  const places: ViewerPlace[] = visited.map((stage) => ({
    stageId: stage.id,
    name: stage.name,
    ref: handleOf(stage.seq),
    headcount: headcountOf(stage.id),
    visited: true,
  }));
  const known = new Set(places.map((place) => place.stageId));

  /** 门后头一次出现时补一个地址；顺序沿用舞台序号，同一份状态永远同一条表。 */
  const encounters = (stageId: string): ViewerPlace | null => {
    if (known.has(stageId)) {
      return null;
    }
    const stage = stageById.get(stageId);
    if (stage === undefined) {
      return null;
    }
    known.add(stageId);
    return { stageId, name: null, ref: handleOf(stage.seq), headcount: null, visited: false };
  };

  const passages: ViewerPassage[] = [];
  for (const stage of visited) {
    for (const edge of edges.outgoing(stage.id)) {
      if (edge.passage === "sealed" && !visitedIds.has(edge.toStageId)) {
        continue;
      }
      const seen = encounters(edge.toStageId);
      if (seen !== null) {
        places.push(seen);
      }
      passages.push({ from: edge.fromStageId, to: edge.toStageId, passage: edge.passage });
    }
  }

  return { places, passages };
}
