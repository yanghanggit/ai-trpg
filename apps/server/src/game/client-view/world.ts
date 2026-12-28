import { visitedStagesForActor } from "../actor-state/visit";
import { stageSeqOf, UNNAMED_STAGE_LABEL } from "../kernel/addressing/refs";
import type { GameStateSlice } from "../kernel/game-state";
import { buildEdgeIndex } from "../stage-state/graph";
import type { ViewerKnownWorld, ViewerPassage, ViewerPlace } from "./types";

/**
 * 角色已知的世界：去过的舞台给名字与人数；站在去过的地方看见的门后只给舞台序号与展示占位。
 * 封着的门只有那头也去过才摆上来。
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
    stageSeq: stageSeqOf(stage.seq),
    displayLabel: stage.name,
    headcount: headcountOf(stage.id),
    visited: true,
  }));
  const known = new Set(places.map((place) => place.stageId));

  /** 门后头一次出现时补一个占位节点；顺序沿用舞台序号。 */
  const encounters = (stageId: string): ViewerPlace | null => {
    if (known.has(stageId)) {
      return null;
    }
    const stage = stageById.get(stageId);
    if (stage === undefined) {
      return null;
    }
    known.add(stageId);
    return {
      stageId,
      name: null,
      stageSeq: stageSeqOf(stage.seq),
      displayLabel: UNNAMED_STAGE_LABEL,
      headcount: null,
      visited: false,
    };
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
