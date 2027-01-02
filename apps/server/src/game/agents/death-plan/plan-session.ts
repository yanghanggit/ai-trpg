import { GameError } from "../../errors";
import type { DeathAction } from "../../kernel/death-action";
import type { DeathPlan } from "../../kernel/plan/death";

/**
 * 死亡计划的草稿与终结：动作先暂存，调用终结工具才冻结。
 *
 * 未终结的草稿整份作废；终结后不可再写或重复终结。
 */
export type DeathPlanSession = {
  addAction(action: DeathAction): void;
  finish(): void;
  readonly plan: DeathPlan | null;
};

export function createDeathPlanSession(): DeathPlanSession {
  const actions: DeathAction[] = [];
  let finishedPlan: DeathPlan | null = null;

  const ensureOpen = (): void => {
    if (finishedPlan !== null) {
      throw new GameError("invalid_action", "计划已终结");
    }
  };

  return {
    addAction: (action) => {
      ensureOpen();
      if (actions.length > 0) {
        throw new GameError("invalid_action", "死亡计划里已经有一条动作");
      }
      actions.push(action);
    },
    finish: () => {
      ensureOpen();
      finishedPlan = { actions: actions.map((action) => ({ ...action })) };
    },
    get plan() {
      return finishedPlan;
    },
  };
}
