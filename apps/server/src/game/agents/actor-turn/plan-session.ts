import { countTurnActions, isDialogueKind } from "../../actions";
import { GameError } from "../../errors";
import {
  MAX_COGNITION_PER_TURN,
  MAX_DIALOGUE_ACTIONS_PER_TURN,
  MAX_NON_DIALOGUE_ACTIONS_PER_TURN,
} from "../../kernel/limits";
import type {
  ActorAction,
  ActorPlan,
  IdentityBinding,
  RouteFailure,
  RouteQuery,
} from "../../kernel/types";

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

/** 工具结果里的当前计划摘要与剩余对话额度。 */
export function describePlanProgress(plan: ActorPlan | null): string {
  const actions = plan?.actions ?? [];
  const { dialogues } = countTurnActions(actions);
  const remaining = Math.max(0, MAX_DIALOGUE_ACTIONS_PER_TURN - dialogues);
  const counts = new Map<string, number>();
  for (const action of actions) {
    const label = actionLabel(action);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const summary =
    counts.size === 0
      ? "（空）"
      : [...counts].map(([label, count]) => (count === 1 ? label : `${label}×${count}`)).join("、");
  return `当前计划（对话 ${dialogues}/${MAX_DIALOGUE_ACTIONS_PER_TURN} 句，剩余 ${remaining} 句）：${summary}`;
}

/**
 * 本轮计划的本子：动作、称呼、路线回忆先暂存在这里，收尾时冻结成计划；
 * 没等到收尾，就落账最后一次写入。
 *
 * 单独成模块是因为它有三条容易写错、又和 LLM 无关的规矩：
 * 两类行动条数上限（对话与其余动作）、收尾后再写要拒绝、模型忘记收尾时不能把已暂存的动作丢掉。
 * 第三条曾经真的丢过（轮次用尽后计划为空），现在由「每次写入都刷新快照」保证。
 */
export type TurnPlanSession = {
  /** 暂存一个行动；超过每回合上限直接拒绝。 */
  addAction(action: ActorAction): void;
  /** 记下一个称呼；同一个目标序号重复记时覆盖前一次。 */
  addIdentity(binding: IdentityBinding): "added" | "updated";
  readonly identities: readonly IdentityBinding[];
  /** 记下一条路线问题；同一条问题只记一次，返回是否真的记下。 */
  noteRoute(query: RouteQuery): boolean;
  noteRouteFailure(failure: RouteFailure): boolean;
  /** 收尾：冻结成计划；空计划与重复收尾都直接拒绝。 */
  finish(): void;
  readonly finished: boolean;
  /**
   * 本轮要落账的计划：收过尾就是冻结的那一份，否则是最后一次写入后的快照。
   * 从没写过任何东西时是 `null`。
   */
  readonly plan: ActorPlan | null;
};

export function createPlanSession(): TurnPlanSession {
  const actions: ActorAction[] = [];
  const identities: IdentityBinding[] = [];
  const routes: RouteQuery[] = [];
  const routeFailures: RouteFailure[] = [];
  let finishedPlan: ActorPlan | null = null;
  let snapshot: ActorPlan | null = null;

  const freeze = (): ActorPlan => {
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
    snapshot = plan;
    return plan;
  };

  const ensureOpen = (): void => {
    if (finishedPlan) {
      throw new GameError("invalid_action", "计划已收尾");
    }
  };

  /** 认知按三类合计计数：改名、路线、寻路失败都是一条结论。 */
  const ensureCognitionRoom = (): void => {
    const total = identities.length + routes.length + routeFailures.length;
    if (total >= MAX_COGNITION_PER_TURN) {
      throw new GameError(
        "invalid_action",
        `本轮最多 ${MAX_COGNITION_PER_TURN} 条认知；需要更多时请分几个回合`,
      );
    }
  };

  return {
    addAction: (action) => {
      ensureOpen();
      const { dialogues, others } = countTurnActions(actions);
      if (isDialogueKind(action.kind)) {
        if (dialogues >= MAX_DIALOGUE_ACTIONS_PER_TURN) {
          throw new GameError(
            "invalid_action",
            `本轮最多 ${MAX_DIALOGUE_ACTIONS_PER_TURN} 句对话；还要再说请分几个回合`,
          );
        }
      } else if (others >= MAX_NON_DIALOGUE_ACTIONS_PER_TURN) {
        throw new GameError(
          "invalid_action",
          `本轮最多 ${MAX_NON_DIALOGUE_ACTIONS_PER_TURN} 个非对话动作；需要连着做多个动作时，请分几个回合`,
        );
      }
      actions.push(action);
      freeze();
    },
    addIdentity: (binding) => {
      ensureOpen();
      const known = identities.find(
        (existing) => existing.targetSignatureSeq === binding.targetSignatureSeq,
      );
      if (known) {
        known.name = binding.name;
        freeze();
        return "updated";
      }
      ensureCognitionRoom();
      identities.push({ ...binding });
      freeze();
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
      freeze();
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
      freeze();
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
        throw new GameError("invalid_action", "计划中没有行动");
      }
      finishedPlan = freeze();
    },
    get finished() {
      return finishedPlan !== null;
    },
    get plan() {
      return finishedPlan ?? snapshot;
    },
  };
}
