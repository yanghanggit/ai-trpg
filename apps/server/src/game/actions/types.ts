import type {
  AnnounceAction,
  BrawlAction,
  CallAction,
  CleaveAction,
  EmanateAction,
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
import type { StageContainerKind } from "../kernel/stage-container";
import type {
  ActorRow,
  DroppedItemRow,
  ItemRow,
  StageItemRow,
  StageRow,
} from "../persistence/rows";
import type { WearOutcome } from "./wear";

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

export type ResolvedEmanate = {
  kind: "emanate";
  action: EmanateAction;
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
  fromGateKey: string;
  fromGateName: string;
  toGateKey: string;
  toGateName: string;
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
  /** 本次从掉落道具搜走的道具，按请求顺序；省略名单时是全部掉落道具。 */
  items: DroppedItemRow[];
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
  /** 道具所在的容器类型与名字，用于反馈与观察。 */
  containerKind: StageContainerKind;
  containerName: string;
};

export type ResolvedUse = {
  kind: "use";
  action: UseAction;
  stage: StageRow;
  transferItem: ItemRow;
  target?: ActorRow;
  /** 指向当前舞台或其布景，而非角色目标。 */
  targetsStage?: true;
  /** 已按当前舞台布景道具校验过的名字。 */
  targetItemName?: string;
};

export type ResolvedFit = {
  kind: "fit";
  action: FitAction;
  stage: StageRow;
  transferItem: ItemRow;
  /** 已按当前舞台布景道具校验过的名字。 */
  targetItemName: string;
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
  | ResolvedEmanate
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
