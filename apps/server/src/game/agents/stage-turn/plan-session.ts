import type { GateWrite } from "../../actions/stage/update-gate";
import type { ZoneWrite } from "../../actions/stage/update-zone";
import { GameError } from "../../errors";
import type { StageSeq } from "../../kernel/addressing/refs";
import type { StagePlan } from "../../kernel/plan/stage";
import type { StageAction } from "../../kernel/stage-action";

/**
 * stage 本回合计划的本子：写进去就算数。
 *
 * 一次仲裁可以同时改 environment、开通道、发通知，写入直接进入计划；模型忘记终结时，
 * 已写下的仲裁照样生效。终结后不可再写或重复终结。
 * environment 与 world 通知是快照，重复提交后一次覆盖前一次；
 * 通道的第二次写入当场拒绝，避免等落账才被打回。区域、通路与施予不设每回合条数上限。
 */
export type StagePlanSession = {
  /** environment 是快照：同一回合重复提交后一次覆盖前一次。 */
  setEnvironment(environment: string): void;
  addNotification(notification: string): void;
  addStatusEffect(action: Extract<StageAction, { kind: "add_status_effect" }>): void;
  addPassage(targetStageSeq: StageSeq): void;
  addZone(action: ZoneWrite): void;
  addGate(action: GateWrite): void;
  finish(): void;
  /** 本回合要落账的仲裁计划；一次都没写过时是 `null`（= 回合没走完）。 */
  readonly plan: StagePlan | null;
};

export function createStagePlanSession(): StagePlanSession {
  const actions: StageAction[] = [];
  let plan: StagePlan | null = null;
  let confirmed = false;

  const snapshot = (): StagePlan => {
    plan = { actions: actions.map((action) => ({ ...action })) };
    return plan;
  };

  const ensureOpen = (): void => {
    if (confirmed) {
      throw new GameError("invalid_action", "计划已终结");
    }
  };

  const count = (kind: StageAction["kind"]): number =>
    actions.filter((action) => action.kind === kind).length;

  return {
    setEnvironment: (environment) => {
      ensureOpen();
      const index = actions.findIndex((action) => action.kind === "submit_environment");
      if (index >= 0) {
        actions[index] = { kind: "submit_environment", environment };
      } else {
        actions.push({ kind: "submit_environment", environment });
      }
      snapshot();
    },
    addNotification: (notification) => {
      ensureOpen();
      const index = actions.findIndex((action) => action.kind === "notify_world");
      if (index >= 0) {
        actions[index] = { kind: "notify_world", notification };
      } else {
        actions.push({ kind: "notify_world", notification });
      }
      snapshot();
    },
    addStatusEffect: (action) => {
      ensureOpen();
      // 不设条数上限：什么时候、给几个人，是本舞台设定说了算的事。
      actions.push(action);
      snapshot();
    },
    addPassage: (targetStageSeq) => {
      ensureOpen();
      if (count("open_passage") >= 1) {
        throw new GameError("invalid_action", "本回合最多打开一条通道");
      }
      actions.push({ kind: "open_passage", targetStageSeq });
      snapshot();
    },
    addZone: (action) => {
      ensureOpen();
      actions.push(action);
      snapshot();
    },
    addGate: (action) => {
      ensureOpen();
      actions.push(action);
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
