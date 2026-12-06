import type { GameStateSlice, StageActionKind, StageState } from "../../kernel/types";
import { adjacentStageNames, sealedStageNames } from "../../stage-state";
import type { AnchorPassage } from "../../stage-state/describe";

/** 仲裁动作的固定顺序：工具列表按它排，内容里声明的先后不影响模型看到的顺序。 */
export const STAGE_ACTION_KINDS = [
  "submit_environment",
  "notify_world",
  "open_passage",
  "add_anchor",
  "remove_anchor",
  "update_anchor",
] as const satisfies readonly StageActionKind[];

/**
 * 一个 stage 回合里「本舞台此刻能做什么、看得见什么」的派生结果。
 *
 * 提示词与工具表都从这里取，免得「提示词里说能开通道、工具列表里却没有」这种错位。
 */
export type StageTurnContext = {
  stage: StageState;
  /** 读出这一刻的游戏时刻：与 actor / world 共用同一只表。 */
  clock: number;
  /** 本舞台的仲裁能力清单（内容层声明）。 */
  allowed: readonly StageActionKind[];
  /** 可去的相邻舞台名。 */
  moves: string[];
  /** 未开启通道对面的舞台名。 */
  sealed: string[];
  /** 锚点 key → 它把守的出边；只在 stage 提示词里标在锚点行上。 */
  passageByAnchor: ReadonlyMap<string, AnchorPassage>;
  anchorLabels: string[];
  actorNames: string[];
};

/** 本舞台出边的锚点注释：关系只在 stage 提示词里出现，actor 视图不调用它。 */
export function passageNotesOf(
  connections: GameStateSlice["world"]["connections"],
  stages: readonly Pick<StageState, "id" | "name">[],
  stageId: string,
): Map<string, AnchorPassage> {
  const stagesById = new Map(stages.map((candidate) => [candidate.id, candidate]));
  const passageByAnchor = new Map<string, AnchorPassage>();
  for (const connection of connections) {
    if (connection.fromStageId !== stageId || connection.anchorKey === undefined) {
      continue;
    }
    const target = stagesById.get(connection.toStageId);
    if (target === undefined) {
      continue;
    }
    passageByAnchor.set(connection.anchorKey, {
      targetName: target.name,
      passage: connection.passage,
    });
  }
  return passageByAnchor;
}

export function stageTurnContext(state: GameStateSlice, stage: StageState): StageTurnContext {
  return {
    stage,
    clock: state.game.clock,
    allowed: stage.actions,
    moves: adjacentStageNames(state, stage.id),
    sealed: sealedStageNames(state, stage.id),
    passageByAnchor: passageNotesOf(state.world.connections, state.world.stages, stage.id),
    anchorLabels: stage.anchors.map((anchor) => anchor.label),
    actorNames: stage.actors.map((actor) => actor.name),
  };
}
