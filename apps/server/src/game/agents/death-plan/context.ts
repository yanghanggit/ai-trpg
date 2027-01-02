import { actionAllowedInPhase, DEATH_ACTION_KINDS } from "../../actions/catalog";
import type { ActorWithStage } from "../../actor-state/locate";
import type { DeathActionKind } from "../../kernel/death-action";
import type { GameStateSlice } from "../../kernel/game-state";

/** 死亡计划的上下文：死者、死亡阶段能力与防泄漏用的全量角色名。 */
export type DeathPlanContext = {
  current: ActorWithStage;
  /** 死者声明且属于死亡阶段的动作。 */
  allowed: readonly DeathActionKind[];
  /** 世界面文本守卫用的全量角色名。 */
  actorNames: string[];
};

export function deathPlanContext(state: GameStateSlice, current: ActorWithStage): DeathPlanContext {
  return {
    current,
    allowed: DEATH_ACTION_KINDS.filter((kind) =>
      actionAllowedInPhase(current.actor.actions, kind, "death"),
    ),
    actorNames: state.world.stages.flatMap((stage) => stage.actors.map((actor) => actor.name)),
  };
}
