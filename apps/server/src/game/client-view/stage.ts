import type { Database } from "../../db/pool";
import { getGameStateSlice } from "../game-state";
import { isAlive } from "../lookup";
import { getMemoryState } from "../memory/store";
import { findStage } from "../stage-state/locate";
import { outgoingStages } from "../stage-state/neighbors";
import { viewerAnchors } from "./anchors";
import { viewerGates } from "./gates";
import { stageLog } from "./log";
import { passagesOfStage } from "./passages";
import { gameOf } from "./project";
import type { StageView } from "./types";

/**
 * 舞台看到的世界面：本舞台、在场角色、全部出边（含封着的）、记忆日志。
 *
 * 与 actor 视图的区别在出口：舞台要裁决开通道，所以它需要看见封着的边，
 * 而不像角色那样只看见能走的。日志同样按 stage 自己的白名单挑。
 */
export async function getStageView(
  db: Database,
  gameRef: string,
  stageRef: string,
): Promise<StageView> {
  const state = await getGameStateSlice(db, gameRef);
  const stage = findStage(state, stageRef);
  const memory = await getMemoryState(db, state.game.id, "stage", stage.id);

  return {
    game: gameOf(state),
    viewer: { stageId: stage.id, name: stage.name },
    stage: {
      id: stage.id,
      name: stage.name,
      environment: stage.environment,
      anchors: viewerAnchors(stage),
      // 舞台自己的投影没有观察者：通路上的名字照直写。
      gates: viewerGates(
        stage,
        passagesOfStage(
          state,
          stage.id,
          (targetId) =>
            state.world.stages.find((candidate) => candidate.id === targetId)?.name ?? null,
        ),
      ),
      actors: stage.actors.map((actor) => ({
        actorId: actor.id,
        name: actor.name,
        appearance: actor.appearance.text,
        alive: isAlive(actor),
        concealed: actor.concealed,
      })),
      exits: outgoingStages(state, stage.id).map(({ stage: target, passage }) => ({
        stageId: target.id,
        name: target.name,
        passage,
      })),
    },
    log: stageLog(memory?.messages ?? []),
  };
}
