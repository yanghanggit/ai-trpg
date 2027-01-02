import { actionsInPhase } from "../../actions/catalog";
import { type StageSeq, stageSeqOf } from "../../kernel/addressing/refs";
import type { GameStateSlice } from "../../kernel/game-state";
import type { StageActionKind } from "../../kernel/stage-action";
import type { PassageState } from "../../kernel/stage-gate";
import type { StageState } from "../../kernel/stage-state";
import type { StagePassageState } from "../../kernel/world-state";
import { isAlive } from "../../lookup";
import type { GatePassage } from "../../stage-state/gates";
import { adjacentStageNames, sealedStages } from "../../stage-state/neighbors";

/** 仲裁动作的固定顺序：工具列表按它排，内容里声明的先后不影响模型看到的顺序。 */
export const STAGE_ACTION_KINDS = [
  "submit_environment",
  "add_status_effect",
  "notify_world",
  "open_passage",
  "update_zone",
  "update_gate",
] as const satisfies readonly StageActionKind[];

/**
 * 一个 stage 回合里「本舞台此刻能做什么、看得见什么」的派生结果。
 *
 * 提示词与工具表都从这里取，免得「提示词里说能开通道、工具列表里却没有」这种错位。
 */
export type StageTurnContext = {
  stage: StageState;
  /** 读出这一刻的回合时刻：与 actor / world 共用同一只表。 */
  turnClock: number;
  /** 本舞台的仲裁能力清单（内容层声明）。 */
  allowed: readonly StageActionKind[];
  /** 可去的相邻舞台名。 */
  moves: string[];
  /** 未开启通道对面的舞台。 */
  sealed: StageStageRef[];
  /** 通路 key → 它邻接的通道；stage 提示词用。 */
  passageByGate: ReadonlyMap<string, readonly GatePassage[]>;
  zoneKeys: string[];
  gateKeys: string[];
  /** 可成为施予目标的角色 key：本舞台活着的。 */
  statusEffectTargetKeys: string[];
};

export type StageStageRef = { stageSeq: StageSeq; name: string };

/** 本舞台可走方向的通路注释；stage 提示词用。 */
export function passageNotesOf(
  passages: readonly StagePassageState[],
  stages: readonly Pick<StageState, "id" | "name" | "seq">[],
  stageId: string,
): Map<string, GatePassage[]> {
  const stagesById = new Map(stages.map((candidate) => [candidate.id, candidate]));
  const notes = new Map<string, GatePassage[]>();
  const add = (gateKey: string, targetName: string, passage: PassageState, stageSeq: number) => {
    const list = notes.get(gateKey) ?? [];
    list.push({ targetName, passage, stageSeq });
    notes.set(gateKey, list);
  };
  for (const passage of passages) {
    if (passage.fromStageId === stageId && passage.forward !== "none") {
      const target = stagesById.get(passage.toStageId);
      if (target !== undefined) {
        add(passage.fromGateKey, target.name, passage.forward, target.seq);
      }
    }
    if (passage.toStageId === stageId && passage.backward !== "none") {
      const target = stagesById.get(passage.fromStageId);
      if (target !== undefined) {
        add(passage.toGateKey, target.name, passage.backward, target.seq);
      }
    }
  }
  return notes;
}

export function stageTurnContext(state: GameStateSlice, stage: StageState): StageTurnContext {
  return {
    stage,
    turnClock: state.game.turnClock,
    allowed: actionsInPhase(stage.actions, "stage-turn"),
    moves: adjacentStageNames(state, stage.id),
    sealed: sealedStages(state, stage.id).map((item) => ({
      stageSeq: stageSeqOf(item.seq),
      name: item.name,
    })),
    passageByGate: passageNotesOf(state.world.passages, state.world.stages, stage.id),
    zoneKeys: stage.zones.map((zone) => zone.key),
    gateKeys: stage.gates.map((gate) => gate.key),
    // 隐匿者也可以被施予：效果照常落上，只是不广播、不写别人的记忆。
    statusEffectTargetKeys: stage.actors
      .filter((actor) => isAlive(actor))
      .map((actor) => actor.key),
  };
}
