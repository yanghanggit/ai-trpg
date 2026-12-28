import type { TraceContext } from "../../debug/trace";
import type { WearOutcome } from "../actions/wear";
import type {
  AnnounceAction,
  BrawlAction,
  CallAction,
  CleaveAction,
  EquipAction,
  FitAction,
  GiveAction,
  HideAction,
  InspectAction,
  LootAction,
  MoveAction,
  PickupAction,
  RevealAction,
  SayAction,
  StealAction,
  StrikeAction,
  TeleportAction,
  UnequipAction,
  UseAction,
  WaitAction,
  WhisperAction,
} from "../kernel/actor-action";
import type { AffixFollowUp } from "../kernel/affixes";
import type { DeathTrigger } from "../kernel/death";
import type { TurnStepReporter } from "../kernel/game-state";
import type { ActorPlan, RouteFailure, RouteQuery } from "../kernel/plan";
import type { KnowledgeRecall } from "../memory/knowledge-recall";
import type {
  ActorRow,
  DropBagItemRow,
  ItemRow,
  StageItemRow,
  StageRow,
} from "../persistence/rows";

/** 已解析的名字绑定：目标序号换成签名 id，写入时不再依赖可变的展示名。 */
export type ResolvedIdentity = {
  targetSignatureSeq: number;
  name: string;
  actorId: string;
  signatureId: string;
};

export type ResolvedPlan = {
  actions: ResolvedAction[];
  identities: ResolvedIdentity[];
  routes: RouteQuery[];
  routeFailures: RouteFailure[];
};

/** 通过校验、已解析出具体对象的动作；`kind` 与动作类型一一对应。 */
export type ResolvedSay = {
  kind: "say";
  action: SayAction;
  stage: StageRow;
  target: ActorRow;
};

export type ResolvedWhisper = {
  kind: "whisper";
  action: WhisperAction;
  stage: StageRow;
  target: ActorRow;
};

export type ResolvedAnnounce = {
  kind: "announce";
  action: AnnounceAction;
  stage: StageRow;
};

/** 跨舞台传音：发话舞台与目标 actor 所在舞台分开保存，目标必须不在发话舞台。 */
export type ResolvedCall = {
  kind: "call";
  action: CallAction;
  stage: StageRow;
  target: ActorRow;
  /** 目标 actor 所在舞台；不是行动者落点。 */
  targetActorStage: StageRow;
};

export type ResolvedMove = {
  kind: "move";
  action: MoveAction;
  stage: StageRow;
  targetStage: StageRow;
  passageId: string;
  fromAnchorKey: string;
  fromAnchorName: string;
  toAnchorKey: string;
  toAnchorName: string;
};

export type ResolvedTeleport = {
  kind: "teleport";
  action: TeleportAction;
  stage: StageRow;
  targetStage: StageRow;
};

export type ResolvedWait = {
  kind: "wait";
  action: WaitAction;
  stage: StageRow;
};

export type ResolvedHide = {
  kind: "hide";
  action: HideAction;
  stage: StageRow;
};

export type ResolvedReveal = {
  kind: "reveal";
  action: RevealAction;
  stage: StageRow;
};

export type ResolvedStrike = {
  kind: "strike";
  action: StrikeAction;
  stage: StageRow;
  target: ActorRow;
  item: ItemRow;
};

export type ResolvedCleave = {
  kind: "cleave";
  action: CleaveAction;
  stage: StageRow;
  /** 已按武器 `maxTargets` 校验过的目标；顺序即结算顺序。 */
  targets: ActorRow[];
  item: ItemRow;
};

export type ResolvedBrawl = {
  kind: "brawl";
  action: BrawlAction;
  stage: StageRow;
  target: ActorRow;
};

export type ResolvedSteal = {
  kind: "steal";
  action: StealAction;
  stage: StageRow;
  target: ActorRow;
  transferItem: ItemRow;
};

export type ResolvedInspect = {
  kind: "inspect";
  action: InspectAction;
  stage: StageRow;
  target: ActorRow;
};

export type ResolvedLoot = {
  kind: "loot";
  action: LootAction;
  stage: StageRow;
  target: ActorRow;
  /** 本次从掉落背包搜走的道具，按请求顺序；省略名单时是掉落背包全部。 */
  items: DropBagItemRow[];
};

export type ResolvedGive = {
  kind: "give";
  action: GiveAction;
  stage: StageRow;
  target: ActorRow;
  transferItem: ItemRow;
};

export type ResolvedPickup = {
  kind: "pickup";
  action: PickupAction;
  stage: StageRow;
  stageItem: StageItemRow;
  /** 道具所在的锚点名字；反馈与观察要写出「从哪儿取下」。 */
  anchorName: string;
};

export type ResolvedUse = {
  kind: "use";
  action: UseAction;
  stage: StageRow;
  transferItem: ItemRow;
  target?: ActorRow;
  /** 指向当前舞台或其锚点，而非角色目标。 */
  targetsStage?: true;
  /** 已按当前舞台锚点校验过的名字。 */
  targetAnchorName?: string;
};

export type ResolvedFit = {
  kind: "fit";
  action: FitAction;
  stage: StageRow;
  transferItem: ItemRow;
  /** 已按当前舞台锚点校验过的名字。 */
  anchorName: string;
};

/** 两个换装动作同形：各自的参数 + 共用的落账输入（只有真会变的格子）。 */
export type ResolvedEquip = {
  kind: "equip";
  action: EquipAction;
  stage: StageRow;
  wear: WearOutcome;
};

export type ResolvedUnequip = {
  kind: "unequip";
  action: UnequipAction;
  stage: StageRow;
  wear: WearOutcome;
};

export type ResolvedAction =
  | ResolvedSay
  | ResolvedWhisper
  | ResolvedAnnounce
  | ResolvedCall
  | ResolvedMove
  | ResolvedTeleport
  | ResolvedWait
  | ResolvedHide
  | ResolvedReveal
  | ResolvedStrike
  | ResolvedCleave
  | ResolvedBrawl
  | ResolvedSteal
  | ResolvedInspect
  | ResolvedLoot
  | ResolvedGive
  | ResolvedPickup
  | ResolvedUse
  | ResolvedFit
  | ResolvedEquip
  | ResolvedUnequip;

export type SettleActorPlanOptions = {
  /** 回合轨迹；有值时记录计划、拒绝与落账。 */
  trace?: TraceContext;
  /** 阶段回调：落账前 `applying`。 */
  onStep?: TurnStepReporter;
  /** 本轮 query / recall_self 命中的条目；由落账写入 actor 检索记忆。 */
  knowledgeRecalls?: readonly KnowledgeRecall[];
  /** 解析前就确定的拒绝原因：照常写拒绝记忆，不解析计划。 */
  rejection?: string;
  /** 空计划或未收尾兜底 wait 时，附在行动结果后的提醒文案。 */
  waitFallbackNote?: string;
  /** 提交顺序与执行顺序不同时，附在末条行动结果后的实际顺序。 */
  orderNote?: string;
};

/** 应用计划的结果；`rejection` 是给调用方（尤其是玩家入口）看的原因。 */
export type SettlePlanResult = {
  ok: boolean;
  rejection?: string;
  /** 拒绝类别，与写入 memory 的 kind 一致；轨迹按它聚合。 */
  rejectionCode?: string;
  /** 实际落账的计划（已按类别排序；空计划兜底时是合成的 wait）。 */
  plan?: ActorPlan;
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
    /** 这次落账是否可能改变可见外观；见 `ActionResult.affectsAppearance`。 */
    affectsAppearance?: boolean;
    /** 这次动作是否先解除了隐匿；自动现身不额外占行动名额。 */
    revealed?: boolean;
  }[];
  /** 这一回合之后该重算外观（可见穿戴或效果变了）；渲染与状态效果那一条归编排层。 */
  appearanceDue?: boolean;
  /** 本次结算里被击杀的目标；要不要登记与收尾由编排层决定。 */
  killed?: DeathTrigger[];
};
