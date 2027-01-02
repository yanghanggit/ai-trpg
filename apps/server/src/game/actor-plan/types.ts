import type { TraceContext } from "../../var-files/trace";
import type { ResolvedAction } from "../actions/actor/types";
import type { AffixFollowUp } from "../kernel/affixes";
import type { DeathTrigger } from "../kernel/death";
import type { TurnStepReporter } from "../kernel/game-state";
import type { ActorPlan, RouteFailure, RouteQuery } from "../kernel/plan/actor";
import type { KnowledgeRecall } from "../memory/knowledge-recall";

/** 已解析的名字绑定：目标序号换成签名 id，写入时不再依赖可变的展示名。 */
export type ResolvedIdentity = {
  targetSignatureSeq: number;
  name: string;
  /** 观察者自己写的注释；空串表示不写。 */
  note: string;
  actorId: string;
  signatureId: string;
};

export type ResolvedPlan = {
  actions: ResolvedAction[];
  identities: ResolvedIdentity[];
  routes: RouteQuery[];
  routeFailures: RouteFailure[];
};

export type ApplyActorPlanOptions = {
  /** 回合轨迹；有值时记录计划、拒绝与落账。 */
  trace?: TraceContext;
  /** 阶段回调：落账前 `applying`。 */
  onStep?: TurnStepReporter;
  /** 本回合 query / recall_self 命中的条目；由落账写入 actor 检索记忆。 */
  knowledgeRecalls?: readonly KnowledgeRecall[];
  /** 解析前就确定的拒绝原因：照常写拒绝记忆，不解析计划。 */
  rejection?: string;
  /** 空计划或未终结兜底 wait 时，附在行动结果后的提醒文案。 */
  waitFallbackNote?: string;
  /** 提交顺序与执行顺序不同时，附在末条行动结果后的实际顺序。 */
  orderNote?: string;
  /** 落账事务消费的计划行 id；给了就必须在事务内删除一份就绪计划。 */
  consumePlanId?: string;
  /** 建 plan 时已记过 plan 轨迹，落账不再重复记。 */
  tracePlan?: boolean;
};

/** 应用计划的结果；`rejection` 是给调用方（尤其是玩家入口）看的原因。 */
export type ApplyActorPlanResult = {
  ok: boolean;
  rejection?: string;
  /** 拒绝类别，与写入 memory 的 kind 一致；轨迹按它聚合。 */
  rejectionCode?: string;
  /** 本回合交给落账层的计划（已排序；空计划兜底时是合成的 wait）；没产生计划时为 null，是否落账看 `ok`。 */
  plan: ActorPlan | null;
  affixFollowUps?: AffixFollowUp[];
  /**
   * 这次计划落账后是否需要舞台回合。
   *
   * 不落账时为 undefined；成功但全是本地/无舞台后果的动作时也明确给 false。
   */
  needsStage?: boolean;
  /** 需要舞台回合时表达的那一处；省略为动手时所在的舞台。 */
  stage?: { id: string; name: string } | null;
  /** 实际落账的动作事件（事务提交后才写轨迹）。 */
  applied?: {
    event: "applied";
    actionKind: string;
    feedback: string;
    /** 这次落账是否改变了行动者的穿戴引用；见 `ActionResult.affectsAppearance`。 */
    affectsAppearance?: boolean;
    /** 这次动作是否先解除了隐匿；自动现身不额外占行动名额。 */
    revealed?: boolean;
  }[];
  /** 这一回合之后该重算外观（穿戴引用或效果变了）；渲染与状态效果那一条归编排层。 */
  appearanceDue?: boolean;
  /** 被这次落账顺带改变穿戴引用的其他角色 id（离身自动脱装）；外观由编排层重算。 */
  appearanceVictims?: string[];
  /** 本次落账中被击杀的目标；登记与收尾由编排层决定。 */
  killed?: DeathTrigger[];
};
