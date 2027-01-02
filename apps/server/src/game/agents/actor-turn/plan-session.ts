import { TURN_LIMITS } from "../../actions/actor/turn-limits";
import {
  ACTION_CLASS_LABELS,
  actionClassOf,
  isDialogueKind,
  turnActionViolation,
} from "../../actions/catalog";
import { GameError } from "../../errors";
import type { ActionClass, ActorAction } from "../../kernel/actor-action";
import type { ActorPlan, IdentityBinding, RouteFailure, RouteQuery } from "../../kernel/plan/actor";

/** 一次动作在计划摘要里的短写；对话带目标，其余只写 kind。 */
function actionLabel(action: ActorAction): string {
  switch (action.kind) {
    case "say":
    case "whisper":
      return `${action.kind}→${action.targetSignatureSeq}`;
    case "call":
      return `call→${action.targetActorName}`;
    default:
      return action.kind;
  }
}

/** 暂存动作后给模型的事实行：动作段已锁定到该类；未锁定（空计划或只暂存对话）时返回空串。 */
export function describeSegmentLock(locked: ActionClass | null): string {
  if (locked === null) {
    return "";
  }
  const label = ACTION_CLASS_LABELS[locked];
  return `动作段已锁定为${label}类：本回合后续只能继续${label}类动作或终结，其它类别请下回合再提交。`;
}

/** 工具回执与迭代提示里的当前计划摘要：动作、对话与认知额度。 */
export function describePlanProgress(plan: ActorPlan | null): string {
  const actions = plan?.actions ?? [];
  const dialogues = actions.filter((action) => isDialogueKind(action.kind)).length;
  const remaining = Math.max(0, TURN_LIMITS.dialogue - dialogues);
  const cognition =
    (plan?.identities?.length ?? 0) +
    (plan?.routes?.length ?? 0) +
    (plan?.routeFailures?.length ?? 0);
  const counts = new Map<string, number>();
  for (const action of actions) {
    const label = actionLabel(action);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const summary =
    counts.size === 0
      ? cognition > 0
        ? "（无动作）"
        : "（空）"
      : [...counts].map(([label, count]) => (count === 1 ? label : `${label}×${count}`)).join("、");
  const cognitionText = cognition > 0 ? `，认知 ${cognition}/${TURN_LIMITS.cognition} 条` : "";
  return `当前计划（对话 ${dialogues}/${TURN_LIMITS.dialogue} 句，剩余 ${remaining} 句${cognitionText}）：${summary}`;
}

/**
 * 本回合的一次性草稿本兼提交门，不是持久会话：动作与认知先暂存在这里，
 * 只有 `finish` 冻结过的计划才落账。
 *
 * 未终结的草稿只供逐次工具回执展示进度；回合结束时未冻结的草稿整份作废，
 * 由结算按一次 `wait` 兜底并把原因写进记忆。
 */
export type TurnPlanSession = {
  /** 暂存一个行动；超过每回合上限或跨动作段类别直接拒绝。 */
  addAction(action: ActorAction): void;
  /** 记下一个称呼；同一个目标序号重复记时覆盖前一次（名字与注释一起覆盖）。 */
  addIdentity(binding: IdentityBinding): "added" | "updated";
  readonly identities: readonly IdentityBinding[];
  /** 记下一条路线问题；同一条问题只记一次，返回是否真的记下。 */
  noteRoute(query: RouteQuery): boolean;
  noteRouteFailure(failure: RouteFailure): boolean;
  /** 终结：冻结成计划；空计划与重复终结都直接拒绝。 */
  finish(): void;
  readonly finished: boolean;
  /** 已冻结、可落账的计划；未终结时是 `null`。 */
  readonly plan: ActorPlan | null;
  /** 当前暂存草稿（供工具回执展示）；什么都没写过时是 `null`。 */
  readonly draft: ActorPlan | null;
  /** 本回合已锁定的动作段类别；对话不锁定，尚未暂存动作段时是 `null`。 */
  readonly lockedSegmentClass: ActionClass | null;
};

export function createPlanSession(): TurnPlanSession {
  const actions: ActorAction[] = [];
  const identities: IdentityBinding[] = [];
  const routes: RouteQuery[] = [];
  const routeFailures: RouteFailure[] = [];
  let finishedPlan: ActorPlan | null = null;
  let draft: ActorPlan | null = null;

  const snapshot = (): ActorPlan => {
    const plan: ActorPlan = { actions: actions.map((action) => ({ ...action })) };
    if (identities.length > 0) {
      plan.identities = identities.map((item) => ({ ...item }));
    }
    if (routes.length > 0) {
      plan.routes = routes.map((item) => ({ ...item }));
    }
    if (routeFailures.length > 0) {
      plan.routeFailures = routeFailures.map((item) => ({ ...item }));
    }
    draft = plan;
    return plan;
  };

  const ensureOpen = (): void => {
    if (finishedPlan) {
      throw new GameError("invalid_action", "计划已终结");
    }
  };

  /** 认知按三类合计计数：改名、路线、寻路失败都是一条结论。 */
  const ensureCognitionRoom = (): void => {
    const total = identities.length + routes.length + routeFailures.length;
    if (total >= TURN_LIMITS.cognition) {
      throw new GameError(
        "invalid_action",
        `本回合最多 ${TURN_LIMITS.cognition} 条认知；需要更多时请分几个回合`,
      );
    }
  };

  return {
    addAction: (action) => {
      ensureOpen();
      const violation = turnActionViolation([...actions, action]);
      if (violation !== undefined) {
        throw new GameError("invalid_action", violation);
      }
      actions.push(action);
      snapshot();
    },
    addIdentity: (binding) => {
      ensureOpen();
      const known = identities.find(
        (existing) => existing.targetSignatureSeq === binding.targetSignatureSeq,
      );
      if (known) {
        known.name = binding.name;
        known.note = binding.note;
        snapshot();
        return "updated";
      }
      ensureCognitionRoom();
      identities.push({ ...binding });
      snapshot();
      return "added";
    },
    get identities() {
      return identities;
    },
    noteRoute: (query) => {
      ensureOpen();
      const duplicate = routes.some(
        (item) => item.fromStageId === query.fromStageId && item.toStageId === query.toStageId,
      );
      if (duplicate) {
        return false;
      }
      ensureCognitionRoom();
      routes.push({ ...query });
      snapshot();
      return true;
    },
    noteRouteFailure: (failure) => {
      ensureOpen();
      const duplicate = routeFailures.some(
        (item) =>
          item.toStageRef === failure.toStageRef &&
          item.fromStageId === failure.fromStageId &&
          item.fromStageRef === failure.fromStageRef,
      );
      if (duplicate) {
        return false;
      }
      ensureCognitionRoom();
      routeFailures.push({ ...failure });
      snapshot();
      return true;
    },
    finish: () => {
      ensureOpen();
      if (
        actions.length === 0 &&
        identities.length === 0 &&
        routes.length === 0 &&
        routeFailures.length === 0
      ) {
        throw new GameError("invalid_action", "计划中没有行动；原地观望请先加入 wait");
      }
      finishedPlan = snapshot();
    },
    get finished() {
      return finishedPlan !== null;
    },
    get plan() {
      return finishedPlan;
    },
    get draft() {
      return draft;
    },
    get lockedSegmentClass() {
      const first = actions.find((action) => !isDialogueKind(action.kind));
      return first === undefined ? null : actionClassOf(first.kind);
    },
  };
}
