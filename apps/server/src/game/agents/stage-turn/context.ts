import type {
  GameStateSlice,
  PassageState,
  StageActionKind,
  StagePassageState,
  StageState,
} from "../../kernel/types";
import { isAlive } from "../../lookup";
import { adjacentStageNames, sealedStageNames } from "../../stage-state";
import type { AnchorPassage } from "../../stage-state/describe";

/** 仲裁动作的固定顺序：工具列表按它排，内容里声明的先后不影响模型看到的顺序。 */
export const STAGE_ACTION_KINDS = [
  "submit_environment",
  "apply_status_effect",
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
  /** 锚点 key → 它邻接的通道；只在 stage 提示词里标在锚点行上。 */
  passageByAnchor: ReadonlyMap<string, readonly AnchorPassage[]>;
  anchorLabels: string[];
  actorNames: string[];
  /** 可施予的状态效果名；空表示这座舞台不施予任何效果。 */
  effectNames: string[];
  /** 可以成为施予目标的角色名：本舞台、活着的都算。 */
  effectTargetNames: string[];
};

/** 本舞台可走方向的锚点注释；只给 stage 提示词。 */
export function passageNotesOf(
  passages: readonly StagePassageState[],
  stages: readonly Pick<StageState, "id" | "name">[],
  stageId: string,
): Map<string, AnchorPassage[]> {
  const stagesById = new Map(stages.map((candidate) => [candidate.id, candidate]));
  const notes = new Map<string, AnchorPassage[]>();
  const add = (anchorKey: string, targetName: string, passage: PassageState) => {
    const list = notes.get(anchorKey) ?? [];
    list.push({ targetName, passage });
    notes.set(anchorKey, list);
  };
  for (const passage of passages) {
    if (passage.fromStageId === stageId && passage.forward !== "none") {
      const target = stagesById.get(passage.toStageId);
      if (target !== undefined) {
        add(passage.fromAnchorKey, target.name, passage.forward);
      }
    }
    if (passage.toStageId === stageId && passage.backward !== "none") {
      const target = stagesById.get(passage.fromStageId);
      if (target !== undefined) {
        add(passage.toAnchorKey, target.name, passage.backward);
      }
    }
  }
  return notes;
}

export function stageTurnContext(state: GameStateSlice, stage: StageState): StageTurnContext {
  return {
    stage,
    clock: state.game.clock,
    allowed: stage.actions,
    moves: adjacentStageNames(state, stage.id),
    sealed: sealedStageNames(state, stage.id),
    passageByAnchor: passageNotesOf(state.world.passages, state.world.stages, stage.id),
    anchorLabels: stage.anchors.map((anchor) => anchor.label),
    actorNames: stage.actors.map((actor) => actor.name),
    effectNames: stage.statusEffects.map((effect) => effect.name),
    // 隐匿者也可以被施予：效果照常落上，只是不广播、不写别人的记忆。
    effectTargetNames: stage.actors.filter((actor) => isAlive(actor)).map((actor) => actor.name),
  };
}
