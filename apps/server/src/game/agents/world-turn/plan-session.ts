import { GameError } from "../../errors";
import type { WorldAction, WorldPlan } from "../../kernel/plan/world";

/**
 * world 本回合计划的本子：写进去就刷新快照。
 *
 * 与 stage 同一条约定：模型忘记终结或迭代耗尽时，已暂存的动作照样落账；终结后不可再写或重复终结。
 * 同一舞台本回合只留一条通知，后一次覆盖前一次；不同舞台各自保留。
 * 与 actor 不同的是，空计划是合法的 no-op——「这一回合没有世界级变更」是常见结论。
 */
export type WorldPlanSession = {
  add(action: WorldAction): void;
  finish(): void;
  readonly plan: WorldPlan | null;
};

export function createWorldPlanSession(): WorldPlanSession {
  const actions: WorldAction[] = [];
  let plan: WorldPlan | null = null;
  let confirmed = false;

  const snapshot = (): WorldPlan => {
    plan = { actions: actions.map((action) => ({ ...action })) };
    return plan;
  };

  const ensureOpen = (): void => {
    if (confirmed) {
      throw new GameError("invalid_action", "计划已终结");
    }
  };

  return {
    add: (action) => {
      ensureOpen();
      const index = actions.findIndex((item) => item.stageSeq === action.stageSeq);
      if (index >= 0) {
        actions[index] = action;
      } else {
        actions.push(action);
      }
      snapshot();
    },
    finish: () => {
      ensureOpen();
      confirmed = true;
      snapshot();
    },
    get plan() {
      return plan;
    },
  };
}
