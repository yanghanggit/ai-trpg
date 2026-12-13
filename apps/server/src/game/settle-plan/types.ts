import type { TraceContext } from "../../debug/trace";
import type { ChatCompletionService } from "../../llm/protocol";
import type { Logger } from "../../logging";
import type { WearOutcome } from "../actions/wear";
import type { AffixRequest } from "../agents/affixes";
import type { DropBehavior } from "../agents/drop";
import type {
  ActionKind,
  AnnounceAction,
  BrawlAction,
  CallAction,
  CleaveAction,
  DeathReport,
  DeathTaskState,
  EquipAction,
  FitAction,
  GiveAction,
  HideAction,
  InspectAction,
  LootAction,
  MoveAction,
  PickupAction,
  RevealAction,
  RouteFailure,
  RouteQuery,
  SayAction,
  StealAction,
  StrikeAction,
  TeleportAction,
  TurnStepReporter,
  UnequipAction,
  UseAction,
  WaitAction,
  WhisperAction,
} from "../kernel/types";
import type { ActorRow, ItemRow, StageItemRow, StageRow } from "../persistence/rows";

/** 已解析的名字绑定：句柄换成签名 id，写入时不再依赖可变的展示名。 */
export type ResolvedIdentity = {
  handle: string;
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

/** 跨舞台传音：source stage 与 target stage 分开保存，目标必须不在 source stage。 */
export type ResolvedCall = {
  kind: "call";
  action: CallAction;
  stage: StageRow;
  target: ActorRow;
  targetStage: StageRow;
};

export type ResolvedMove = {
  kind: "move";
  action: MoveAction;
  stage: StageRow;
  targetStage: StageRow;
  passageId: string;
  fromAnchorKey: string;
  fromAnchorLabel: string;
  toAnchorKey: string;
  toAnchorLabel: string;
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
  /** 本次搜走的道具，按请求顺序；省略名单时是尸体身上的全部。 */
  items: ItemRow[];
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
  /** 道具所在的锚点标签；反馈与观察要写出「从哪儿取下」。 */
  anchorLabel: string;
};

export type ResolvedUse = {
  kind: "use";
  action: UseAction;
  stage: StageRow;
  transferItem: ItemRow;
  target?: ActorRow;
  targetStage?: StageRow;
  /** 已按当前舞台锚点校验过的标签。 */
  targetAnchor?: string;
};

export type ResolvedFit = {
  kind: "fit";
  action: FitAction;
  stage: StageRow;
  transferItem: ItemRow;
  /** 已按当前舞台锚点校验过的标签。 */
  anchorLabel: string;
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

/** 一次行动里被击杀的目标：触发死亡任务时用它记触发动作的顺序与动作种类。 */
export type DeathTrigger = {
  actorId: string;
  stageId: string;
  actionIndex: number;
  /** 致死动作种类；情景条件用它还原死因。 */
  kind: ActionKind;
};

/** 死亡收尾的调度方式：CLI 直接跑完，HTTP/作业路径只宣布后入队。 */
export type DeathDispatch = "inline" | "job";

/** 结算的推理端依赖：词缀、外观、死亡收尾各自按需取用。 */
export type IncrementOptions = {
  /** 词缀补充效果需要 LLM agent。 */
  service?: ChatCompletionService;
  /** 落账后的推理阶段（换装外观、尸体外观、掉落）需要 LLM；不传则只跑确定性的部分。 */
  inferenceService?: ChatCompletionService;
  /** 子阶段的失败只进日志与返回值，不抛给调用方。 */
  logger?: Logger;
  /** 回合轨迹；有值时记录计划、拒绝、落账与子阶段结果。 */
  trace?: TraceContext;
  /** 死亡收尾调度；默认 inline，作业路径显式传 job。 */
  deathDispatch?: DeathDispatch;
  /** 掉落实现；不给用 `dropCorpseMaterials`，`null` 关掉。 */
  drop?: DropBehavior | null;
  /** 这次回合的状态效果结算改动了看得见的集合；换装之外的第二条重算理由。 */
  effectsChangedAppearance?: boolean;
  /** 回合结束后 actor 是否还活着；状态效果打死时为 false，外观交给死亡管线。 */
  actorAlive?: boolean;
};

export type SettleActorPlanOptions = IncrementOptions & {
  /**
   * 这一份计划算不算一个回合；默认 true。
   *
   * 玩家入口的换装编辑传 false：落账照做（索引、事件、版本），但不推时钟、不写记忆、
   * 不重算外观——外观留到玩家「交出去」的那一次回合。
   */
  countsAsTurn?: boolean;
  /** 回合结束后审计新增的 actor 记忆；默认读 TRPG_AUDIT_NAMES。 */
  auditNameLeaks?: boolean;
  /** 阶段回调：落账前 `applying`，增量推理 `finalizing`。放结算层，玩家入口才能共用。 */
  onStep?: TurnStepReporter;
};

/** 应用计划的结果；`rejection` 是给调用方（尤其是玩家入口）看的原因。 */
export type SettlePlanResult = {
  ok: boolean;
  rejection?: string;
  /** 拒绝类别，与写入 memory 的 kind 一致；轨迹按它聚合。 */
  rejectionCode?: string;
  affixRequests?: AffixRequest[];
  /**
   * 这次计划落账后是否需要舞台回合。
   *
   * 不落账时为 undefined；成功但全是本地/无舞台后果的动作时也明确给 false。
   */
  needsStage?: boolean;
  /** 需要舞台回合时表达的那一处；省略为动手时所在的舞台。 */
  stage?: { id: string; name: string } | null;
  /** 落账前这一位就立着：外观欠一次重算（玩家攒下的换装编辑）。 */
  appearanceStale?: boolean;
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
  /** 这次行动之后的逐个死者报告；业务失败不撤销这次行动。 */
  death?: DeathReport[];
  /** 本次行动触发的死亡任务；job 模式由上层入队，inline 模式已跑完。 */
  deathTasks?: DeathTaskState[];
  /** 取死者名单这一步没能跑起来的原因（例如数据库错误）；行动本身仍然成功。 */
  deathError?: string;
  /** 结算后的外观重算没做成的原因；行动与落账都已生效，缺的只是这一段增量。 */
  appearanceError?: string;
  /** 本次结算里被击杀的目标，只在引擎内部用来登记死亡任务。 */
  killed?: DeathTrigger[];
};
