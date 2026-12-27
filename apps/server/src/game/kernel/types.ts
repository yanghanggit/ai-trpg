import type { GameplayRules } from "@ai-trpg/engine/rules/gameplay-rules";
import type { Stats } from "@ai-trpg/engine/stats";
import type { ItemSeq, SignatureSeq, StageSeq } from "./addressing/refs";
import type { MessagePayload } from "./message-payload";
import type { StatusEffect, StatusEffectInput } from "./status-effects";

/**
 * 一条事件的受众：舞台公开或只有当事人知道，与是否入账、是否写记忆无关。
 *
 * 公共事件行不存它，由 `messageAudienceOf` 按 `kind` 现算；
 * 观察 metadata 里的同名字段是另一件事——那个观察者收到了什么。
 */
export type MessageVisibility = "stage" | "private";

/** 道具大类；每个大类对应一个运行时子类。 */
export type ItemKind = "weapon" | "armor" | "accessory" | "consumable" | "valuable" | "material";

/**
 * 道具大类的展示名；枚举改了这里跟着变，渲染与契约都读这一份。
 *
 * 三个可穿戴大类与它们的槽同名（武器 / 护甲 / 饰品），所以「大类」与「槽」不用翻译。
 * 「装备」是这三类共有的上位说法，只出现在槽位集合、穿戴索引与 `equip` / `unequip` 上。
 */
export const ITEM_KIND_LABELS: Record<ItemKind, string> = {
  weapon: "武器",
  armor: "护甲",
  accessory: "饰品",
  consumable: "消耗品",
  valuable: "贵重品",
  material: "材料",
};

/** 可堆叠大类：同一个背包或锚点内同 key 合并计数；其余大类同 key 只能出现一件。 */
export function isStackableKind(kind: ItemKind): boolean {
  return kind === "consumable" || kind === "material";
}

/** 装备大类：武器、护甲与饰品。 */
export function isEquipmentKind(kind: ItemKind): kind is "weapon" | "armor" | "accessory" {
  return kind === "weapon" || kind === "armor" || kind === "accessory";
}

/**
 * actor 的穿戴槽：槽里只记录道具实例序号，道具自身不知道被谁穿戴。
 * 开发期只保留一武器、一护甲（合并副手/头/身体/足部）、一饰品。
 */
export const EQUIPMENT_SLOTS = ["weapon", "armor", "accessory"] as const;
export type EquipmentSlot = (typeof EQUIPMENT_SLOTS)[number];
export type EquipmentSlots = Partial<Record<EquipmentSlot, number>>;

/** 快照里的穿戴项；道具之后可能改名或删除，所以必须存当时的副本。 */
export type AppearanceWornItem = {
  slot: EquipmentSlot;
  itemId: string;
  name: string;
  kind: ItemKind;
  look: string;
};

/** 参与外观的状态效果：只取看得见的那一句；时长不进公式。 */
export type AppearanceVisibleEffect = {
  key: string;
  name: string;
  appearance: string;
};

/** 当前可见外观：id 用于追溯来源，text 是最终渲染值。 */
export type AppearanceState = {
  id: string;
  text: string;
};

/**
 * 情景条件：一个 actor 非穿戴的可见状态，只有一段文字。
 *
 * 它由一次借目标记忆的推理写下，外观与掉落都只读它；活着的人没有这一行。
 * 死亡与否由 `hp` 判定，这里只存细节。
 */
export type ConditionState = {
  id: string;
  text: string;
};

/** 外观动态那一格的来源：由状态效果的可见文本合成，或由调用方直接给一段。 */
export type AppearanceVisibleState = { kind: "effects" } | { kind: "given"; text: string };

export const EQUIPMENT_SLOT_LABELS: Record<EquipmentSlot, string> = {
  weapon: "武器",
  armor: "护甲",
  accessory: "饰品",
};

/** 可穿戴大类与槽一一对应，且同名；反查因此不需要翻译表。 */
export const EQUIPMENT_SLOT_KINDS: Record<EquipmentSlot, readonly ItemKind[]> = {
  weapon: ["weapon"],
  armor: ["armor"],
  accessory: ["accessory"],
};

/**
 * 世界职能：世界级单例，只有一份宪法文本，没有 memory。
 *
 * 例外是压缩——它作用于某个主体的记忆，而三类主体记住的东西不同（actor 是感知与认知、
 * stage 是环境仲裁、world 是通知与裁决），所以宪法可再按 `compact.<主体>` 细分。
 */
export const WORLD_FUNCTION_TYPES = ["affixes", "story", "compact", "dialogueAudit"] as const;

export type WorldFunction = (typeof WORLD_FUNCTION_TYPES)[number];

/** 按记忆主体细分的职能宪法键；内容层不写就回落到该职能的主宪法。 */
export const FUNCTION_PROMPT_VARIANTS = [
  "compact.actor",
  "compact.stage",
  "compact.world",
] as const;

export type FunctionPromptVariant = (typeof FUNCTION_PROMPT_VARIANTS)[number];

/** 每个职能必有一份主宪法，压缩还允许再按主体分口径。 */
export type FunctionPrompts = Record<WorldFunction, string> &
  Partial<Record<FunctionPromptVariant, string>>;

/** 锚点的实例身份与寻址。 */
export type StageAnchorIdentity = {
  /** 本局内唯一标识。 */
  id: string;
  /** 本局内唯一的实体序号。 */
  seq: number;
  /** 本舞台内的稳定标识：道具挂在它上面，改名不换 key。 */
  key: string;
};

/** 运行时状态；展示名、外观与描述可被舞台改写，items 从侧表装配。 */
export type StageAnchorRuntimeFields = {
  /** 世界面展示名，舞台内唯一。 */
  name: string;
  /** 锚点此刻看起来的样子；整段覆盖，必填。 */
  look: string;
  /** 可选的表面之外特殊信息；不复述 look。 */
  description?: string;
  /** 挂在这个锚点上的舞台道具，按实体序号排序。 */
  items: ItemState[];
};

/** 舞台内的可交互锚点：只是可供性索引，不承载效果；`use` 只从当前舞台的锚点里选。 */
export type StageAnchorState = StageAnchorIdentity & StageAnchorRuntimeFields;

/** 舞台边的通行状态；sealed 表示两侧在剧情上相连，但当前不能通过。 */
export type PassageState = "open" | "sealed";

/** 一条通道的单个方向：open / sealed 可通行，none 表示这个方向不存在。 */
export type TraversalState = PassageState | "none";

/**
 * 词缀：短名字 + 一段规则文本，按触发舞台挂在道具上。
 *
 * `mode` 省略等于 `static`：由引擎按 `ops` 纯计算，必然出结果；
 * `agent` 交给推理端判定，允许携带条件、能做工具允许的任何追加。
 */
export type AffixMode = "static" | "agent";

/**
 * 词缀可引用的数值：`attack` 是结算期的攻击力（源属性现算 + 装备终值），
 * `item.damage` 是道具终值原值。角色没有 `damage`——它是顺时输出，不能当输入引用。
 */
export type AffixStatRef = "attack" | "item.damage";

/** 一次静态伤害贡献：常量或属性引用（可乘系数）。多条词缀的求和由结算统一做。 */
export type DamageAmount = number | { ref: AffixStatRef; factor?: number };

/**
 * 静态词缀可读取的引擎事实。
 *
 * 它不是内容层的自由条件：只有引擎已经能判定的状态才能进来，目前只有伏击。
 */
export const AFFIX_CONDITIONS = ["ambush"] as const;

export type AffixCondition = (typeof AFFIX_CONDITIONS)[number];

/** 见证模板可引用的引擎事实；文本段不解析花括号。 */
export const WITNESS_REFS = ["source", "target", "anchor", "item"] as const;

export type WitnessRef = (typeof WITNESS_REFS)[number];

export type WitnessSegment = { text: string } | { ref: WitnessRef };

export type WitnessTemplate = readonly WitnessSegment[];

/** 静态词缀的指令；`witness` 用分段模板渲染后写舞台记忆与观察。 */
export type AffixOp =
  | { kind: "damage"; amount: DamageAmount; when?: AffixCondition }
  | { kind: "witness"; template: WitnessTemplate; visibility?: "stage" | "target" };

export type Affix = {
  key: string;
  name: string;
  /** static：渲染模板；agent：规则原文。 */
  content: string;
  /** 省略等于 `static`。 */
  mode?: AffixMode;
  /** 只有 static 允许；agent 词缀的效果由工具决定。 */
  ops?: readonly AffixOp[];
};

/**
 * 道具能触发的动作。新增一个触发只在这里加一项：类型、内容校验、归一化与道具派发
 * 都从这份清单派生，不再逐处适配。
 */
export const AFFIX_TRIGGERS = ["strike", "cleave", "use", "fit"] as const;

export type AffixTrigger = (typeof AFFIX_TRIGGERS)[number];

/** 会造成一次命中的动作；只影响文案，不影响结算。 */
export type HitAction = AffixTrigger | "brawl";

/** 道具按触发舞台声明的词缀；空列表等于该触发不可用。 */
export type AffixTriggers = Partial<Record<AffixTrigger, readonly Affix[]>>;

/** 静态阶段交给词缀判定的结果：只有渲染后的文本与每个目标两个数。 */
export type AffixStaticSummary = {
  /** 静态词缀逐条渲染后的文本。 */
  lines: readonly string[];
  hasDamage: boolean;
  /** 静态伤害合计（减防前）。 */
  intendedDamage: number;
};

export type AffixTargetOutcome = {
  actorId: string;
  dealtDamage: number;
  targetDied: boolean;
};

/** 落账之后该补一次词缀判定：哪个动作、什么触发、静态阶段已经造成了什么。 */
export type AffixFollowUp = {
  actorId: string;
  itemId: string;
  trigger: AffixTrigger;
  /** 这次动作作用到的角色；单体动作一项，多目标一份名单。 */
  targetActorIds?: readonly string[];
  defaultFeedback: string;
  /** 没有静态词缀时省略。 */
  staticSummary?: AffixStaticSummary;
  /** 每个目标的静态实际结果；没有命中时省略。 */
  targetOutcomes?: readonly AffixTargetOutcome[];
};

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
  /** 玩家/控制面按舞台 id 或真名给出的原始入口；在 settle 期解析并校验。 */
  targetStageName?: string;
  /** 本端通道口锚点 key；外部入口必填，进程内便捷入口可省略。 */
  fromAnchorKey?: string;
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
 * 名字不带对象，看的对象由参数说明：现在只有 `targetSignatureSeq`，
 * 以后要看锚点或舞台时加对应字段即可，不必再造一个动作。
 *
 * 这是一次要占行动的动作，不是免费读取：它与 `steal` / `loot` 同组，
 * 得到的清单进自己的行动事实（写进记忆）；查看一律留痕，目标会知道。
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
};

/**
 * 把自己持有的一件道具对上当前舞台的一个锚点：对上了才会动的地方，靠的是东西与地方的吻合。
 *
 * 只指向锚点——作用于角色的通用使用走 `use`。能不能试由角色有没有这个动作决定，
 * 试了会发生什么写在道具的 `affixes.fit` 里。
 */
export type FitAction = {
  kind: "fit";
  itemSeq: ItemSeq;
  /** 当前舞台的可交互锚点 key；必须来自该舞台的 `anchors`。 */
  targetAnchorKey: string;
};

/**
 * 穿上：按道具序号寻址，槽位一律由大类推出（`EQUIPMENT_SLOT_KINDS` 一一对应），没有槽位参数。
 *
 * 一次可以给多件——「把这一套换上」是一个动作，不是几个。同一批里两件要进同一个槽会被
 * 整批拒绝：一个槽只放得下一件，让「后到的赢」等于把结果交给数组顺序。
 */
export type EquipAction = {
  kind: "equip";
  itemSeqs: ItemSeq[];
};

/**
 * 脱下：给道具序号或槽位，至少一个，可以混着给。
 *
 * 两种写法指的都是槽（道具按索引反查占着哪一格），所以同一个槽被说两遍只是同一件事，
 * 不构成矛盾。一次可以脱多件，同样只算一个动作。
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

/** 一次 actor 行动；具体动作平级，不再有中间分类层。 */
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

/**
 * 四个沟通动作；观察与提示词按这组区分「对谁说话、谁能听见」。
 * 从 `ActorAction` 派生，新增沟通动作时不会和动作清单脱钩。
 */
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
  | { kind: "add_anchor"; key: string; name: string; look: string; description?: string }
  | { kind: "remove_anchor"; targetAnchorKey: string }
  | {
      kind: "update_anchor";
      targetAnchorKey: string;
      name: string;
      look: string;
      description?: string;
    };

/** 舞台能执行的动作；能力清单成员，由 `StageAction` 派生。 */
export type StageActionKind = StageAction["kind"];

/** 把某个引用记成自己当前的称呼；只改自己的记忆。 */
export type IdentityBinding = {
  targetSignatureSeq: SignatureSeq;
  /** 观察者当前想怎么称呼这个签名；不必是真名。 */
  name: string;
};

/** 回忆路线：端点 id 由引擎解析后写入；结论只进自己的记忆。 */
export type RouteQuery = {
  fromStageId: string;
  toStageId: string;
};

/**
 * 一次失败的路线回忆：端点真名解析不到舞台。
 *
 * 只存结构（起点 id 或原始引用、终点原始引用、失败类别），文案由引擎在落账时渲染——
 * 记忆里不接模型转述的整句文本。
 */
export type RouteFailure = {
  /** 起点已解析时是舞台 id；起点自己就解析失败时为 undefined。 */
  fromStageId?: string;
  /** 起点原始引用；只在起点解析失败时有值。 */
  fromStageRef?: string;
  toStageRef: string;
  /** 解析失败的原因，只用于选择一句固定文案，不透露地形。 */
  reason: "empty" | "unknown_stage" | "ambiguous";
};

/**
 * 一个回合的计划：对话段在前、动作段在后，结算前按类别稳定分区。
 *
 * 动作段从自身 / 换装 / 对外 / 位置四类里只取一类；段内保持提交顺序。
 */
export type ActorPlan = {
  actions: ActorAction[];
  /** 认知更新：与动作同事务落账，但不产生公共事件、不占行动名额。 */
  identities?: IdentityBinding[];
  /** 路线回忆：同样是自己的认知，端点必须是已解析的舞台 id。 */
  routes?: RouteQuery[];
  /** 失败的路线回忆：终点真名查不到舞台，留一条“寻路失败”的认知。 */
  routeFailures?: RouteFailure[];
};

/** 舞台一个回合的仲裁计划：按提交顺序更新 environment 或向 world 发通知。 */
export type StagePlan = {
  actions: StageAction[];
};

/** world 对 stage 的下行动作；world 不结束游戏，生命周期只属于运维。 */
export type WorldAction = { kind: "notify_stage"; stageSeq: StageSeq; content: string };

/** world 的能力清单成员；由 `WorldAction` 派生。 */
export type WorldActionKind = WorldAction["kind"];

/** world 一个回合的计划。 */
export type WorldPlan = {
  actions: WorldAction[];
};

/** 道具的实例身份与寻址。 */
export type ItemIdentity = {
  id: string;
  /** 本局内唯一的排序号；身份仍用 id。 */
  seq: number;
};

/** 道具诞生时冻结的内容字段；运行时不回写。 */
export type ItemFrozenFields = Readonly<{
  /** 世界内稳定 key；旧数据缺失时由 toItemState 回退到 name。 */
  key: string;
  name: string;
  /** 一眼可见的样子；单行，与锚点 look 同形。 */
  look: string;
  /** 可选的表面之外特殊信息；不复述 look。 */
  description?: string;
  kind: ItemKind;
  /** 按触发舞台声明的词缀；`strike` / `cleave` / `use` 各自独立。 */
  affixes: AffixTriggers;
  /**
   * 道具的动作清单：只承载槽位动作 `strike` / `cleave`，穿戴中才借给角色。
   * `use` 与 `fit` 都由别处授权（词缀 / 技艺），写进来会被内容校验拒掉。
   */
  actions: readonly CarriedActionKind[];
  /** 归一化后的完整属性；所有大类都携带，未用到的字段为 0。 */
  stats: Stats;
  /**
   * 这个道具授予的动作一次最多指向几个目标；只有武器会大于 1，其余恒为 1。
   * 是否需要这个上限由动作自己决定，道具只提供数值。
   */
  maxTargets: number;
}>;

/** 只在特定大类上出现的冻结字段。 */
type ItemVariantFrozenFields =
  | { readonly source: string | null }
  | { readonly participatesInAppearance: boolean };

/** 运行时状态；堆叠合并会改 count。 */
export type ItemRuntimeFields = {
  count: number;
};

/** 所有道具状态的公共根字段。 */
export type ItemBaseState = ItemIdentity & ItemFrozenFields & ItemRuntimeFields;

/** 武器：`strike` 与 `cleave` 读它的 `damage`；`cleave` 还读 `maxTargets`。穿戴后 `block` 与其它槽一样计入减伤。 */
export type WeaponState = ItemBaseState & { kind: "weapon" };

/** 护甲：不能用于出手，但穿戴后 `block` 计入减伤。 */
export type ArmorState = ItemBaseState & { kind: "armor" };

/**
 * 饰品：随身携带的非战斗道具。
 * 同一个槽位在不同题材里可能是项链，也可能是看不见的植入物。
 */
export type AccessoryState = ItemBaseState & {
  kind: "accessory";
  /** 是否让旁人被动感知：进外观推理、同舞台名单与换装广播。 */
  readonly participatesInAppearance: boolean;
};

/** 可穿戴道具状态的联合，用于外观推理筛选。 */
export type WearableItemState = WeaponState | ArmorState | AccessoryState;

/** 消耗品：数量语义保留；当前 `use` 不自动扣除 count。 */
export type ConsumableState = ItemBaseState & { kind: "consumable" };

/** 贵重道具：无战斗数值的剧情道具。 */
export type ValuableState = ItemBaseState & { kind: "valuable" };

/** 材料：尸体留下的物理素材；不可穿戴、词缀为空，只能搬运与堆叠。 */
export type MaterialState = ItemBaseState & {
  kind: "material";
  /** 源于哪个角色；只有死亡掉落会填，内容声明的材料可以为 null。 */
  readonly source: string | null;
};

export type ItemState =
  | WeaponState
  | ArmorState
  | AccessoryState
  | ConsumableState
  | ValuableState
  | MaterialState;

/** 控制面展示与工具枚举用的道具备选：稳定引用配展示名。 */
export type ItemChoice = { seq: ItemSeq; name: string };

/**
 * actor 当前可被看见的签名。
 *
 * 状态快照里只保留寻址需要的字段；形态由 `ActorState.signature` 携带，
 * 当前外观记录由 `ActorState.appearance` 携带。
 */
export type SignatureState = {
  id: string;
  /** 本局内唯一的签名序号；观测者以它作为目标引用。 */
  seq: number;
  /** 稳定形态，`种族:描述`；换装不改写它。 */
  form: string;
};

/** Actor 的实例身份与寻址；建局分配，不再改。 */
export type ActorIdentity = {
  id: string;
  /** 本局内唯一的排序号；身份仍用 id。 */
  seq: number;
};

/** 建局时从内容定义冻结；运行时不回写。 */
export type ActorFrozenFields = Readonly<{
  /** 内容层稳定 key。 */
  key: string;
  name: string;
  profile: string;
  stats: Stats;
  /** 内容指认的默认可控角色；建局时默认绑定给玩家端。 */
  isDefaultPlayerActor: boolean;
  /** 出身带来的知识标签；读取受限知识时任一命中即可。 */
  knowledgeAccess: readonly string[];
  /** 角色声明并物化的动作（含事件动作）；携带者（武器）授予的动作不在这里，要从穿戴中取。 */
  actions: readonly DeclaredActionKind[];
}>;

/** 运行时状态；由具名持久化原语写，这里只是当前快照（归属见 `docs/state-model.md`）。 */
export type ActorRuntimeFields = {
  /** 当前外观；`text` 是最终渲染值，`id` 用于追溯生成来源。 */
  appearance: AppearanceState;
  /** 当前情景条件；与外观同为一个 actor 的当前行，活着的人没有这一行。 */
  conditions: ConditionState | null;
  /** 当前正在使用的签名；目标序号与名字绑定都以它为单位。 */
  signature: SignatureState;
  /** 当前生命；扣血只写这个字段，不再重写整块属性。`hp === 0` 即死亡。 */
  hp: number;
  /** 是否对旁人隐匿：不进名单与被动观察，但仍能自己行动。 */
  concealed: boolean;
  equipment: EquipmentSlots;
  /**
   * 状态效果：建局可由内容注入，之后只由舞台的 `apply_status_effect` 新增或刷新；
   * 它是属性来源而不是属性本身，不进 `stats`。
   */
  statusEffects: readonly StatusEffect[];
  items: ItemState[];
  /** 尸体掉落背包；装备类留在原背包，不进入这里。 */
  dropBagItems: ItemState[];
};

/** Actor 的运行时读模型；新增字段先入组（规则见 `docs/state-model.md`）。 */
export type ActorState = ActorIdentity & ActorFrozenFields & ActorRuntimeFields;

/**
 * 舞台的开场简报：一行「标签：值」；写什么由内容决定，引擎不解释。
 */
export type StageOpeningBriefingEntry = {
  key: string;
  label: string;
  value: string;
};

/**
 * 舞台施予的效果：定义随调用一起给——文本、时长、可见外观与结算模式。
 * 属性调整与每回合数值后果不在这里，一次工具调用改不了角色属性。
 */
export type GrantedStatusEffect = Pick<
  StatusEffectInput,
  "key" | "name" | "content" | "appearance" | "mode"
> & { duration: number };

/** 舞台的实例身份与寻址。 */
export type StageIdentity = {
  id: string;
  /** 本局内唯一的舞台序号；未到访舞台以序号与展示占位出现。 */
  seq: number;
};

/** 建局时从内容定义冻结；运行时不回写。 */
export type StageFrozenFields = Readonly<{
  /** 世界内稳定 key；旧数据缺失时回退到 name。 */
  key: string;
  name: string;
  profile: string;
  /** 这一场的开场简报；非空时在第一次回合把它写进记忆。 */
  openingBriefing: readonly StageOpeningBriefingEntry[];
  ordinal: number;
  teleportBlocked: boolean;
  actions: readonly StageActionKind[];
}>;

/** 运行时状态；environment 与 anchors 由内容给初值、运行时可写，actors 从侧表装配。 */
export type StageRuntimeFields = {
  environment: string;
  anchors: StageAnchorState[];
  actors: ActorState[];
};

export type StageState = StageIdentity & StageFrozenFields & StageRuntimeFields;

export type ConnectionState = {
  id: string;
  fromStageId: string;
  toStageId: string;
  passage: PassageState;
};

/** 通道的实例身份与寻址。 */
export type StagePassageIdentity = {
  id: string;
};

/** 建局时写入的端点与通道口；运行时不改。 */
export type StagePassageFrozenFields = Readonly<{
  fromStageId: string;
  toStageId: string;
  /** 起点舞台上的通道口。 */
  fromAnchorKey: string;
  /** 终点舞台上的通道口。 */
  toAnchorKey: string;
}>;

/** 两个方向的通行状态；运行时可由舞台打开。 */
export type StagePassageRuntimeFields = {
  /** from → to。 */
  forward: TraversalState;
  /** to → from。 */
  backward: TraversalState;
};

/** 物理通道：两端舞台与通道口，两个方向各自独立。 */
export type StagePassageState = StagePassageIdentity &
  StagePassageFrozenFields &
  StagePassageRuntimeFields;

export type MessageState = {
  id: string;
  sequence: number;
  /**
   * 落账时的逻辑时刻，与同事务记忆的 `at` 同源。
   *
   * 是「写下这一行」的刻，不是「导致这件事的回合」：回合之后单独落账的观察可能更晚。
   */
  clock: number;
  kind: string;
  stageId: string | null;
  sourceActorId: string | null;
  targetActorId: string | null;
  /** 结构化附加参数；形状按 `kind` 约定，见 `MessagePayloadByKind`。 */
  payload: MessagePayload;
  content: string;
  createdAt: string;
};

export type PlayerState = {
  id: string;
  userId: string;
};

/** world 的实例身份与寻址。 */
export type WorldIdentity = {
  id: string;
  /** 本局内唯一的排序号；身份仍用 id。 */
  seq: number;
};

/** 建局时冻结的世界宪法与规则快照；运行时不回写。 */
export type WorldFrozenFields = Readonly<{
  name: string;
  profile: string;
  key: string;
  campaignSetting: string;
  globalRules: string;
  /** 开局时定档的世界职能宪法：每个职能一份完整 system prompt，运行时直接用。 */
  functionPrompts: FunctionPrompts;
  /** 本局冻结的玩法规则快照。 */
  gameplayRules: GameplayRules;
  actions: readonly WorldActionKind[];
}>;

/** 运行时子状态与装配投影。 */
export type WorldRuntimeFields = {
  stages: StageState[];
  /** 物理通道。 */
  passages: StagePassageState[];
  /** 由 `passages` 派生的有向边。 */
  connections: ConnectionState[];
};

/** 运行时 world 状态；由 worlds/stages/stage_passages 表水合得到。 */
export type WorldState = WorldIdentity & WorldFrozenFields & WorldRuntimeFields;

/** 编译期守卫：各状态字段必须全部归组且组间不重名；导出只让这些类型参与检查。 */
type AssertTrue<T extends true> = T;
type UnionKeys<T> = T extends unknown ? keyof T : never;
type KeyCheck<Keys, Allowed extends PropertyKey> = [Exclude<Keys, Allowed>] extends [never]
  ? true
  : false;
type PartitionCoverage<State, Groups extends readonly object[]> = KeyCheck<
  keyof State,
  UnionKeys<Groups[number]>
>;
type GroupOverlap<A extends object, B extends object> = KeyCheck<Extract<keyof A, keyof B>, never>;
export type StatePartitionChecks = [
  AssertTrue<PartitionCoverage<ActorState, [ActorIdentity, ActorFrozenFields, ActorRuntimeFields]>>,
  AssertTrue<GroupOverlap<ActorIdentity, ActorFrozenFields>>,
  AssertTrue<GroupOverlap<ActorIdentity, ActorRuntimeFields>>,
  AssertTrue<GroupOverlap<ActorFrozenFields, ActorRuntimeFields>>,
  AssertTrue<PartitionCoverage<WorldState, [WorldIdentity, WorldFrozenFields, WorldRuntimeFields]>>,
  AssertTrue<GroupOverlap<WorldIdentity, WorldFrozenFields>>,
  AssertTrue<GroupOverlap<WorldIdentity, WorldRuntimeFields>>,
  AssertTrue<GroupOverlap<WorldFrozenFields, WorldRuntimeFields>>,
  AssertTrue<PartitionCoverage<StageState, [StageIdentity, StageFrozenFields, StageRuntimeFields]>>,
  AssertTrue<GroupOverlap<StageIdentity, StageFrozenFields>>,
  AssertTrue<GroupOverlap<StageIdentity, StageRuntimeFields>>,
  AssertTrue<GroupOverlap<StageFrozenFields, StageRuntimeFields>>,
  AssertTrue<PartitionCoverage<StageAnchorState, [StageAnchorIdentity, StageAnchorRuntimeFields]>>,
  AssertTrue<GroupOverlap<StageAnchorIdentity, StageAnchorRuntimeFields>>,
  AssertTrue<
    PartitionCoverage<
      StagePassageState,
      [StagePassageIdentity, StagePassageFrozenFields, StagePassageRuntimeFields]
    >
  >,
  AssertTrue<GroupOverlap<StagePassageIdentity, StagePassageFrozenFields>>,
  AssertTrue<GroupOverlap<StagePassageIdentity, StagePassageRuntimeFields>>,
  AssertTrue<GroupOverlap<StagePassageFrozenFields, StagePassageRuntimeFields>>,
  AssertTrue<PartitionCoverage<ItemBaseState, [ItemIdentity, ItemFrozenFields, ItemRuntimeFields]>>,
  AssertTrue<GroupOverlap<ItemIdentity, ItemFrozenFields>>,
  AssertTrue<GroupOverlap<ItemIdentity, ItemRuntimeFields>>,
  AssertTrue<GroupOverlap<ItemFrozenFields, ItemRuntimeFields>>,
  AssertTrue<
    KeyCheck<
      UnionKeys<ItemState>,
      | UnionKeys<[ItemIdentity, ItemFrozenFields, ItemRuntimeFields][number]>
      | UnionKeys<ItemVariantFrozenFields>
    >
  >,
];

/**
 * actor 去过哪些舞台：舞台认知的唯一账本，不是通行证。
 *
 * 建局时起点算一次到访，之后每次 move / teleport 到达都记一条（同一舞台只刷新
 * `lastVisitedAt`）。名字认知只来自到访：没走过的舞台对 actor 而言只有展示占位。
 * 它只影响地图、方向名显示与查看；move 的权限在邻接边，teleport 只要求真名能对应到舞台。
 */
export type StageVisitState = {
  actorId: string;
  stageId: string;
  firstVisitedAt: string;
  lastVisitedAt: string;
};

/** 顺位的生命周期：这一遍还在走，或者已经收尾。 */
export type ActionOrderStatus = "active" | "completed";

/** 这一回合由谁执行：引擎跑 agent 循环，还是客户端直接提交一个已决定好的动作。 */
export type ActionOrderControl = "agent" | "player";

/**
 * 两个策略按布局分开；判别符既在 payload 里，也在库上留一列。
 * 读出归一成车道，`line` 是只有一条车道的那种。
 */
export type ActionOrderStrategy = "line" | "lanes";

/**
 * 快照里的一个槽位：它在数组里的下标就是执行次序，不再另存名次。
 *
 * `stats` 是开顺位那一刻的源属性现值（含穿戴与状态效果），只用于排序与留证；
 * 之后的属性变化不回写——快照落库之后没有任何路径会写它。
 */
export type ActionOrderSlot = {
  actorId: string;
  actorName: string;
  stats: Stats;
};

/** 策略 1 · 直线：全员按敏捷拉成的一条直线，客户端顺着数组推。 */
export type LineActionOrderSnapshot = {
  strategy: "line";
  slots: ActionOrderSlot[];
};

/** 一条车道：一个舞台与它自己的一条线。车道之间没有先后，先走完的先空着。 */
export type ActionOrderLane = {
  stageId: string;
  stageName: string;
  slots: ActionOrderSlot[];
};

/**
 * 策略 2 · 分车道：每个舞台一条线，线内按敏捷，线与线之间无序。
 * 车道按舞台序号排只为读出可复现，不构成执行次序。
 */
export type LanesActionOrderSnapshot = {
  strategy: "lanes";
  lanes: ActionOrderLane[];
};

/** 顺位快照：开顺位那一刻写下的人与次序，一次写成、不再更新。 */

export type ActionOrderSnapshot = LineActionOrderSnapshot | LanesActionOrderSnapshot;

/** 账上的一行是哪一层：角色、空回合（也是角色的一回合）、舞台、世界。 */
export type ActionOrderTurnKind = "actor" | "pass" | "stage" | "world";

/** 槽位 + 读出时补的当下事实 + **这一遍**的事实。 */
export type ActionOrderSlotState = Omit<ActionOrderSlot, "stats"> & {
  /** `stats.agility` 的读出投影：客户端只展示这一个数。 */
  agility: number;
  /** 哪条车道；`line` 没有车道，为 null。读出时从布局算，不落库。 */
  laneId: string | null;
  /** 起顺位之后死掉的人留在快照里，但不再被选中。读出时补。 */
  alive: boolean;
  /** 顺位不区分玩家与 agent，只区分谁执行。读出时补。 */
  control: ActionOrderControl;
  /** 这一遍他走过（有 `actor` 或 `pass` 行）。 */
  acted: boolean;
  /** 走过但没动手：那一行是 `pass`。 */
  empty: boolean;
};

/**
 * 一条行动顺位：一份快照 + 从回合账折出来的读数。
 *
 * 走得怎么样不存状态，全部从回合账折出来——所以这里只有「快照」与「折出来的读数」。
 * `clock` 归局：顺位收工、删掉、重开都不影响它。
 */
export type ActionOrderState = {
  strategy: ActionOrderStrategy;
  id: string;
  status: ActionOrderStatus;
  createdAt: string;
  completedAt: string | null;
  /** 读出这一刻的游戏时刻；回合落账时 +1，被拒的回合不动。 */
  clock: number;
  /** 读出这一刻的世界版本：客户端据此判断自己手上的视图过不过期。 */
  gameVersion: number;
  /** 快照（人与次序），按执行次序展开；`line` 的下标即名次。 */
  slots: ActionOrderSlotState[];
  /**
   * 此刻可以推进的人：每条车道第一个还没走过账的槽位。
   * 是一份名单——`line` 只有一条车道，长度因此恒不超过一。
   */
  nextActors: {
    actorId: string;
    actorName: string;
    control: ActionOrderControl;
    /** 已经死了：轮到他也是一回合，但客户端替他记空回合，不替他编动作。 */
    alive: boolean;
    /** 哪条车道；`line` 为 null。 */
    laneId: string | null;
  }[];
  /** 每条车道的槽位都走过、world 还没收：true 时编排补一次 world，它落账即这条顺位收尾。 */
  worldPending: boolean;
  /** 这一遍推过的舞台与次数（从账上折）。舞台只回答「推过没有」，不占次序。 */
  stages: { stageId: string; name: string; turns: number }[];
};

/** 收尾待办的状态：待收尾 / 已处理 / 失败。 */
export type CorpseTaskStatus = "pending" | "done" | "failed";

/**
 * 一次尸体任务：谁死了、由哪次行动触发、收尾做到哪一步。
 *
 * 死亡本身仍由 `hp <= 0` 表达，`death_declared_at` 表示已宣布；
 * 状态只记收尾进度，不重复这两个事实。这张投影不参与「谁该行动」。
 */
export type CorpseTaskState = {
  id: string;
  gameId: string;
  actorId: string;
  actorName: string;
  stageId: string;
  /** 触发这次死亡的 actor；脱离行动顺位的死亡为 null。 */
  triggerActorId: string | null;
  triggerActorName: string | null;
  triggerOrderId: string | null;
  triggerActionIndex: number | null;
  /** 致死动作种类：收尾按它还原死因；没有直接杀人动作时为 null。 */
  cause: string | null;
  status: CorpseTaskStatus;
  /** 掉落写进背包的时刻；null 表示还没写。 */
  droppedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  createdAt: string;
};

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
    /** 逻辑时钟：已落账的回合数；0 是开局。 */
    clock: number;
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
 * 公共事件流（`messages`）只服务控制面（回合交付、快照、故事整理）。
 * 内部读路径用这个切片，不要为了拿一个 id 去装配事件流。
 */
export type GameStateSlice = Omit<GameState, "messages">;

/** 一条签名称呼：观察者当前把某个签名叫作什么；名字不要求是真名。 */
export type SignatureNameState = {
  observerActorId: string;
  signatureId: string;
  name: string;
  /** 这条称呼从哪来：内容预设，还是角色自己起的。 */
  source: SignatureNameSource;
  /**
   * 写这条称呼时所在的舞台；内容预设为 null。
   *
   * 同一「观察者 × 签名」只有一条当前名字，改名会覆盖它——所以这里是**最近一次**下笔的
   * 舞台，不是第一次认得的时机。
   */
  learnedStageId: string | null;
};

/** 称呼的来源：内容预设与角色自己改写。 */
export type SignatureNameSource = "content" | "self";

/** 宣布那一段：认领赢了才算宣布成功。 */
export type DeathDeclaration = {
  declared: boolean;
  /** 宣布失败、需要重试的原因；这类失败不写标记，下次扫描会再来。 */
  failure?: string;
};

/** 收尾那一段：情景条件、尸体外观与掉落各自的缺口。业务失败只落在这里。 */
export type DeathSettlement = {
  /** 情景条件没写下来的原因；后两段照跑。 */
  conditionFailure?: string;
  /** 死亡已宣布、但尸体外观快照没推成的原因；按设计放着不管。 */
  corpseAppearanceFailure?: string;
  /** 这次死亡掉落写进掉落背包的材料名；靠 `loot` 取走。 */
  dropped: string[];
  /** 宣布成功但掉落没跑成、或返回物不合法的原因；按设计放着不管。 */
  dropFailure?: string;
};

/**
 * 一个死者的交付记录：宣布与收尾各占一段。
 *
 * 收尾逐人推进——调用方先取名单再逐个调用，所以这里不聚合多人，也不表达「这一局
 * 死了几个」。没宣布成功就没有 `settlement`；没跑收尾（交给作业）时也没有。
 */
export type DeathReport = {
  actorName: string;
  declaration: DeathDeclaration;
  settlement?: DeathSettlement;
};

/**
 * 回合结果的交付形状：活状态切片 + 公共事件流游标。
 *
 * 事件流不再随结果整份下发——它随局线性增长。调用方用 `messageCursor` 作为
 * `afterSequence` 增量拉取本回合产生的事件（`listGameMessages`），需要整份再显式取。
 */
export type TurnDelivery = {
  state: GameStateSlice;
  /** 回合结束时公共事件流里最大的 `sequence`；没有事件时为 0。 */
  messageCursor: number;
};

export type ActorTurnResult = TurnDelivery & {
  ok: boolean;
  plan: ActorPlan | null;
  /** agent loop 有没有按计划收尾；玩家提交的回合没有循环，省略。 */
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
  /** 这一回合要补的词缀判定；跑哪一份、失败怎么记归编排层。 */
  affixFollowUps?: readonly AffixFollowUp[];
};

/** 本次回合打死的目标：登记尸体任务时用它还原触发动作与致死方式。 */
export type DeathTrigger = {
  actorId: string;
  stageId: string;
  actionIndex: number;
  /** 致死动作种类；情景条件用它还原死因。 */
  kind: ActionKind;
};

/** 一次施予的落账结果；`appearanceChanged` 的那些还要由推理端重算外观。 */
export type StageEffectOutcome = {
  actorId: string;
  actorName: string;
  effectName: string;
  /** 新增 / 只刷新了时长 / 什么都没变。 */
  change: "added" | "refreshed" | "unchanged";
  /** 这次变化改变了别人看得见的样子，需要重算外观。 */
  appearanceChanged: boolean;
};

export type StageTurnResult = TurnDelivery & {
  ok: boolean;
  plan: StagePlan | null;
  loopSuccess: boolean;
  /** 本轮施予的回执；`appearanceChanged` 的那些由 `advanceStage` 补外观重算。 */
  effects: StageEffectOutcome[];
};

export type WorldTurnResult = TurnDelivery & {
  ok: boolean;
  plan: WorldPlan | null;
  loopSuccess: boolean;
};

/** 回合的三个阶段：出计划（模型）、落账（写事务）、`finalizing`（落账之后的结算与送达）。 */
export type TurnStep = "planning" | "applying" | "finalizing";

/** 阶段回调：`detail` 只放一句人能读的补充（例如「第 2/4 轮」）。 */
export type TurnStepReporter = (step: TurnStep, detail?: string) => void | Promise<void>;
