import type { AffixFollowUp } from "./affixes";
import type { DeathTrigger } from "./death";
import type { ActorPlan } from "./plan/actor";
import type { StagePlan } from "./plan/stage";
import type { WorldPlan } from "./plan/world";
import type { SignatureNameState } from "./signature-name";
import type { MessageState, PlayerState, StageVisitState, WorldState } from "./world-state";

/** 一局的生命周期：active 进行中，closed 由运维关闭。 */
export type GameStatus = "active" | "closed";

export type GameState = {
  game: {
    id: string;
    ownerId: string;
    ownerUsername: string;
    name: string;
    slug: string;
    status: GameStatus;
    contentVersion: string;
    version: number;
    /** 回合时刻：已落账的回合数；0 是开局。 */
    turnClock: number;
    /** 行动轮时刻：已收轮的行动轮数；0 是开局。 */
    roundClock: number;
    createdAt: string;
    updatedAt: string;
  };
  player: PlayerState;
  world: WorldState;
  messages: MessageState[];
  /** 本局全部签名称呼（god view）；渲染层按观察者过滤后才进提示词。 */
  signatureNames: SignatureNameState[];
  /**
   * 访问历史，按 `firstVisitedAt` 升序；同一时刻并列时按舞台序号兜底（可复现）。
   * 用于地图、已访问候选与查看，不参与普通移动权限。
   */
  visits: StageVisitState[];
};

/**
 * 不带宽公共事件流的活状态。
 *
 * 判定与渲染只需要 world / stages / actors / items / visits / 签名称呼；
 * 公共事件流（`messages`）只服务控制面（回合交付、快照、本局回顾）。
 * 内部读路径用这个切片，不要为了拿一个 id 去装配事件流。
 */
export type GameStateSlice = Omit<GameState, "messages">;

/**
 * 回合结果的交付形状：活状态切片 + 公共事件流游标。
 *
 * 事件流随局线性增长，不随结果整份下发：调用方用 `messageCursor` 作 `afterSequence`
 * 增量拉取本回合的事件（`listGameMessages`），需要整份再显式取。
 */
export type TurnDelivery = {
  state: GameStateSlice;
  /** 回合结束时公共事件流里最大的 `sequence`；没有事件时为 0。 */
  messageCursor: number;
};

export type ActorTurnResult = TurnDelivery & {
  ok: boolean;
  /** 本回合交给落账层的计划（含 wait 兜底与排序）；是否落账看 `ok`。 */
  plan: ActorPlan;
  /** agent loop 有没有按计划终结；玩家提交的回合没有循环，省略。 */
  loopSuccess?: boolean;
  /** 这次落账后游戏编排是否需要补一个舞台回合；未落账时为 false。 */
  needsStage: boolean;
  /** 需要舞台回合时表达的那一处；省略为动手时所在的舞台。 */
  stage?: { id: string; name: string };
  /**
   * 这一回合的台词被审核挡下了：`plan` 里已经没有它们，其余动作照常落账。
   *
   * 只有玩家入口会填；整个回合都是台词时直接抛 `DialogueBlockedError`，不走到这里。
   */
  dialogueBlocked?: {
    reason: string;
    categories: readonly string[];
    failureKind?: string;
    auditId?: string;
  };
  /** 本次行动打死的目标；登记与收尾由编排层决定，这里只交事实。 */
  killed?: readonly DeathTrigger[];
  /** 这一回合之后该重算外观；渲染与失败处理归编排层。 */
  appearanceDue?: boolean;
  /** 被这次落账顺带改变穿戴引用的其他角色 id；外观由编排层重算。 */
  appearanceVictims?: readonly string[];
  /** 这一回合要补的词缀判定；跑哪一份、失败怎么记归编排层。 */
  affixFollowUps?: readonly AffixFollowUp[];
};

/** 一次施予的落账结果；`appearanceChanged` 的那些还要由推理端重算外观。 */
export type StageStatusEffectOutcome = {
  actorId: string;
  actorName: string;
  statusEffectName: string;
  /** 新增 / 只刷新了时长 / 什么都没变。 */
  change: "added" | "refreshed" | "unchanged";
  /** 这次变化改变了别人看得见的样子，需要重算外观。 */
  appearanceChanged: boolean;
};

export type StageTurnResult = TurnDelivery & {
  ok: boolean;
  /** 本回合产生的计划；没写也没终结时为 null，是否落账看 `ok`。 */
  plan: StagePlan | null;
  loopSuccess: boolean;
  /** 本回合施予的回执；`appearanceChanged` 的那些由 `advanceStage` 补外观重算。 */
  statusEffects: StageStatusEffectOutcome[];
};

export type WorldTurnResult = TurnDelivery & {
  ok: boolean;
  /** 本回合产生的计划；没写也没终结时为 null，是否落账看 `ok`。 */
  plan: WorldPlan | null;
  loopSuccess: boolean;
};

/** 回合的三个阶段：出计划（模型）、落账（写事务）、`finalizing`（落账之后的结算与送达）。 */
export type TurnStep = "planning" | "applying" | "finalizing";

/** 阶段回调：`detail` 只放一句人能读的补充（例如「第 2 次推理」）。 */
export type TurnStepReporter = (step: TurnStep, detail?: string) => void | Promise<void>;
