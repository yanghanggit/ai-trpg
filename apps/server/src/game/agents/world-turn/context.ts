import { actionsInPhase } from "../../actions/catalog";
import type { GameStateSlice } from "../../kernel/game-state";
import type { WorldActionKind } from "../../kernel/plan/world";

/**
 * world 回合的能力视图：只收世界声明且属于 world 回合的动作。
 *
 * 提示词与工具表从这里取同一份过滤结果，不各自重算。
 */
export type WorldTurnContext = {
  state: GameStateSlice;
  /** 本世界声明且属于 world 回合的动作。 */
  allowed: readonly WorldActionKind[];
};

export function worldTurnContext(state: GameStateSlice): WorldTurnContext {
  return {
    state,
    allowed: actionsInPhase(state.world.actions, "world-turn"),
  };
}
