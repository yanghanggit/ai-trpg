import type { GrantedStatusEffect } from "./actor-state";
import type { ItemSeq, SignatureSeq, StageSeq } from "./addressing/refs";
import type { EquipmentSlot } from "./item-kinds";

/** 自由台词标签；用于同语言匹配口语例句，省略或空数组不参与匹配。 */
type DialogueTags = string[];

export type SayAction = {
  kind: "say";
  targetSignatureSeq: SignatureSeq;
  message: string;
  tags?: DialogueTags;
};

/** 对同舞台的一个角色耳语，只有对方能听见。 */
export type WhisperAction = {
  kind: "whisper";
  targetSignatureSeq: SignatureSeq;
  message: string;
  tags?: DialogueTags;
};

export type AnnounceAction = {
  kind: "announce";
  message: string;
  tags?: DialogueTags;
};

/** 用目标真名跨舞台传话；双方都要有 call 能力，目标必须不在当前舞台，只有目标听见。 */
export type CallAction = {
  kind: "call";
  /** 目标的真名；不接受序号或 id。 */
  targetActorName: string;
  message: string;
  tags?: DialogueTags;
};

export type MoveAction = {
  kind: "move";
  /** 模型工具与结构化入口给出的目标舞台序号。 */
  targetStageSeq?: StageSeq;
  /** 玩家/控制面按舞台 id 或真名给出的原始入口；在计划解析期处理并校验。 */
  targetStageName?: string;
  /** 本端通路 key；外部入口必填，进程内便捷入口可省略。 */
  fromGateKey?: string;
};

/** 传送到一个真名能解析到、且未被 teleport_blocked 的舞台；一次一跳，不沿路径移动。 */
export type TeleportAction = {
  kind: "teleport";
  targetStageName: string;
};

export type WaitAction = {
  kind: "wait";
};

/** 用武器攻击同舞台角色；武器隐式取自 `equipment.weapon`，且必须提供 `strike`。 */
export type StrikeAction = {
  kind: "strike";
  targetSignatureSeq: SignatureSeq;
};

/**
 * 用武器同时攻击同舞台的多个角色；武器隐式取自 `equipment.weapon`，且必须提供 `cleave`。
 *
 * 目标是列表，但动作层不自己定上限：一次能命中几个由武器的 `maxTargets` 决定，
 * 结算端按每把武器静态复核。
 */
export type CleaveAction = {
  kind: "cleave";
  targetSignatureSeqs: SignatureSeq[];
};

/** 用身体攻击同舞台角色；不读道具，伤害只来自自身 stats。 */
export type BrawlAction = {
  kind: "brawl";
  targetSignatureSeq: SignatureSeq;
};

export type StealAction = {
  kind: "steal";
  targetSignatureSeq: SignatureSeq;
  itemSeq: ItemSeq;
};

/**
 * 看同舞台目标随身携带的全部道具；活人与尸体都可以看。
 *
 * 这是一次要占行动的动作，不是免费读取：清单进自己的行动事实（写进记忆），
 * 查看一律留痕，目标会知道。
 */
export type InspectAction = {
  kind: "inspect";
  targetSignatureSeq: SignatureSeq;
};

/**
 * 从同舞台的尸体上搜走道具；不点名就搜刮全部。
 *
 * 与 `steal` 按对象分工：`steal` 只对活人，`loot` 只对尸体；
 * 尸体上什么都能拿（含穿戴），而且是在场可见的公开行为。
 */
export type LootAction = {
  kind: "loot";
  targetSignatureSeq: SignatureSeq;
  /** 要取走的道具序号；省略表示搜刮尸体身上的全部道具。 */
  itemSeqs?: ItemSeq[];
};

/** 把自己持有的一件道具交给同舞台的一个角色；尸体也可以是接收方。 */
export type GiveAction = {
  kind: "give";
  targetSignatureSeq: SignatureSeq;
  itemSeq: ItemSeq;
};

export type PickupAction = {
  kind: "pickup";
  /** 道具所在的锚点 key：道具地址是 (锚点 key, 道具序号)。 */
  targetAnchorKey: string;
  itemSeq: ItemSeq;
};

/**
 * 使用自己持有的一件道具，作用于一个角色或当前舞台。
 *
 * 所有引用道具的动作都遵循同一原则：动作是触发者，道具只是输入；
 * 每个动作最多引用一件道具，由动作声明是否必需与允许的类别。
 */
export type UseAction = {
  kind: "use";
  itemSeq: ItemSeq;
  targetSignatureSeq?: SignatureSeq;
  /** 只接受当前所在舞台的序号。 */
  targetStageSeq?: StageSeq;
  /** 当前舞台的可交互锚点 key；必须来自该舞台的 `anchors`。 */
  targetAnchorKey?: string;
  /** 当前舞台上的一件 scenery 布景道具序号；与 targetAnchorKey 二选一。 */
  targetItemSeq?: ItemSeq;
};

/**
 * 把自己持有的一件道具对上当前舞台的一个具象物：锚点或 scenery 布景。
 *
 * 抽象通路本身不是目标；作用于角色的通用使用走 `use`。能不能试由角色有没有这个动作决定，
 * 试了会发生什么写在道具的 `affixes.fit` 里。
 */
export type FitAction = {
  kind: "fit";
  itemSeq: ItemSeq;
  /** 当前舞台的可交互锚点 key；与 targetItemSeq 二选一。 */
  targetAnchorKey?: string;
  /** 当前舞台上的一件 scenery 布景道具序号；与 targetAnchorKey 二选一。 */
  targetItemSeq?: ItemSeq;
};

/**
 * 穿上：按道具序号寻址，槽位一律由大类推出（`EQUIPMENT_SLOT_KINDS` 一一对应），没有槽位参数。
 *
 * 一次可以给多件——「把这一套换上」是一个动作，不是几个。同一批里两件要进同一个槽会被
 * 整批拒绝：一个槽只放得下一件。
 */
export type EquipAction = {
  kind: "equip";
  itemSeqs: ItemSeq[];
};

/**
 * 脱下：给道具序号或槽位，至少一个，可以混着给。
 *
 * 两种写法指的都是槽（道具按索引反查占着哪一格）。一次可以脱多件，同一个槽被点到两遍
 * 不算矛盾，同样只算一个动作。
 */
export type UnequipAction = {
  kind: "unequip";
  itemSeqs?: ItemSeq[];
  slots?: EquipmentSlot[];
};

/** 隐匿起来：旁人不再被动看见你。 */
export type HideAction = { kind: "hide" };

/** 主动现身：解除隐匿，并让同舞台旁人看见。 */
export type RevealAction = { kind: "reveal" };

/** 一次 actor 行动；具体动作平级。 */
export type ActorAction =
  | SayAction
  | WhisperAction
  | AnnounceAction
  | CallAction
  | MoveAction
  | TeleportAction
  | WaitAction
  | HideAction
  | RevealAction
  | StrikeAction
  | CleaveAction
  | BrawlAction
  | StealAction
  | InspectAction
  | LootAction
  | GiveAction
  | PickupAction
  | UseAction
  | FitAction
  | EquipAction
  | UnequipAction;

export type ActionKind = ActorAction["kind"];

/** 回合动作类别：对话独立成段，动作段四类互斥；事件动作不在其中。 */
export type ActionClass = "dialogue" | "self" | "wear" | "external" | "position";

/**
 * 动作的两个来源，也是权限模型的唯一分界：
 *
 * - `InnateActionKind`：角色自身固有，由内容层逐角色显式声明；
 * - `CarriedActionKind`：由外部携带者授予，角色无法固有声明。分两种：
 *   穿戴中的道具借出 `SlotActionKind`（`strike` / `cleave`），卸下即收回；
 *   身上声明了使用词缀的道具借出 `HeldActionKind`（`use`），转手即收回。
 */
export type SlotActionKind = Extract<ActionKind, "strike" | "cleave">;

export type HeldActionKind = Extract<ActionKind, "use">;

export type CarriedActionKind = SlotActionKind | HeldActionKind;

export type InnateActionKind = Exclude<ActionKind, CarriedActionKind>;

/** 事件动作：不在回合计划里执行，只在对应事件发生时按角色声明检查。 */
export type EventActionKind = "drop";

/** 角色可声明的全部动作：回合固有动作 ∪ 事件动作。 */
export type DeclaredActionKind = InnateActionKind | EventActionKind;

/** 四个沟通动作；观察与提示词按这组区分「对谁说话、谁能听见」。 */
export type CommunicationKind = Extract<ActionKind, "say" | "whisper" | "announce" | "call">;

/** 会改变道具归属或使用状态的六个动作；道具观察按这组分叉文本。 */
export type ItemEventKind = Extract<
  ActionKind,
  "steal" | "loot" | "give" | "pickup" | "use" | "fit"
>;

/** stage 的一次仲裁动作；与 actor / world 的计划同构，都是有序动作列表。 */
export type StageAction =
  | { kind: "submit_environment"; environment: string }
  | { kind: "apply_status_effect"; targetActorKey: string; effect: GrantedStatusEffect }
  | { kind: "notify_world"; notification: string }
  | { kind: "open_passage"; targetStageSeq: StageSeq }
  | {
      kind: "add_anchor";
      key: string;
      name: string;
      look: string;
      situation?: string;
    }
  | { kind: "remove_anchor"; targetAnchorKey: string }
  | {
      kind: "update_anchor";
      targetAnchorKey: string;
      name: string;
      situation?: string;
    }
  | {
      kind: "update_gate";
      targetGateKey: string;
      name: string;
      situation?: string;
    };

/** 舞台能执行的动作；能力清单成员，由 `StageAction` 派生。 */
export type StageActionKind = StageAction["kind"];
