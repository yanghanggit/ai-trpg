/**
 * 世界定义：建局时读一次、物化成数据库行，之后以数据库为唯一真相。
 *
 * 与运行时的 `WorldState` / `StageState` / `ActorState` 是两份 shape：定义侧用 `key` 引用彼此，
 * 状态侧用 id。形状在 `schema.ts`，跨实体规则在 `invariants.ts`，入口在 `index.ts`。
 */

import type { GameplayRules } from "@ai-trpg/engine/rules/gameplay-rules";
import type { Stats } from "@ai-trpg/engine/stats";
import type { StatusEffectInput } from "../kernel/status-effects";
import type {
  AffixTriggers,
  CarriedActionKind,
  DeclaredActionKind,
  EquipmentSlot,
  FunctionPrompts,
  ItemKind,
  StageActionKind,
  TraversalState,
  WorldActionKind,
} from "../kernel/types";

export type World = {
  contentVersion: string;
  /** 稳定内容标识（剧本 slug）：知识库 collection 用它寻址，改展示名不会断链。 */
  key: string;
  name: string;
  /** 世界的自我设定：本剧本里它是什么、负责什么、什么算收束。 */
  profile: string;
  campaignSetting: string;
  globalRules: string;
  /**
   * 世界职能宪法：每个职能一份完整 system prompt，建局前在内容层定档、之后直接使用。
   *
   * 与 `globalRules` 一样属于开局快照：改代码或内容不影响已存在的局。
   */
  functionPrompts: FunctionPrompts;
  /**
   * 开局定档的玩法规则覆盖；省略的字段走默认，建局时归一化成完整快照。
   * 插件只引用名字与参数，实现留在代码里。
   */
  gameplayRules?: Partial<GameplayRules>;
  stages: readonly Stage[];
  passages: readonly Passage[];
  actors: readonly Actor[];
  /** 开局时已经建立的名字绑定：观察者与对象都用 `Actor.key` 引用。 */
  signatureNames?: readonly WorldSignatureName[];
  /**
   * 开局前就去过、但不是此刻所在的舞台。
   *
   * 到访是记忆而不是通行证：它让角色在自己相邻的出口里认出一道封着的门
   * （写名字而不是展示占位），但 `sealed` 边仍然走不过去。
   */
  visitedStages?: readonly WorldVisitedStage[];
  /** 世界实体可用的动作；必须显式列出。 */
  actions: readonly WorldActionKind[];
};

/**
 * 开局时就已建立的名字绑定。
 *
 * 等价于建局时让观察者认一次脸：`observer` 与 `subject` 用内容 key，
 * `name` 是观察者当前对这个签名的称呼；允许是真名、称号、误认或听来的叫法。
 */
export type WorldSignatureName = {
  observer: string;
  subject: string;
  name: string;
};

/** 开局前就去过的舞台：`actor` / `stage` 都用内容 key。 */
export type WorldVisitedStage = {
  actor: string;
  stage: string;
};

/**
 * 内容层的锚点定义：锚点承载道具，道具不能脱离锚点。
 *
 * `key` 是舞台内稳定标识，改名不会让挂在上面的道具失联。
 */
export type StageAnchorDefinition = {
  /** 舞台内稳定标识；改名不会让挂在上面的道具失联。 */
  key: string;
  name: string;
  /** 锚点此刻看起来的样子；运行时整段覆盖。 */
  look: string;
  /** 可选的特殊信息，不复述 look。 */
  description?: string;
  /** 开局就摆在这个锚点上的道具；建局时物化为 `stage_items.anchor_key`。 */
  items?: readonly ItemDefinition[];
};

/**
 * 内容层的舞台开场简报：一行「标签：值」；key 与 label 在舞台内唯一。
 */
export type StageOpeningBriefingEntryInput = {
  key: string;
  label: string;
  value: string;
};

/** World 内的初始舞台定义；`key` 仅在创建时用于连接与 actor 归属。 */
export type Stage = {
  key: string;
  name: string;
  profile: string;
  environment: string;
  /** 舞台内可交互的锚点；道具只能挂在锚点上。 */
  anchors?: readonly StageAnchorDefinition[];
  /** 舞台自身的能力清单；必须显式列出。 */
  actions: readonly StageActionKind[];
  /**
   * 开场时交给舞台的内容输入；写什么由内容决定，第一次回合合成进环境并进入记忆。
   */
  openingBriefing?: readonly StageOpeningBriefingEntryInput[];
  /** 是否禁止 teleport 进出；普通 move 不受影响。 */
  teleportBlocked?: boolean;
};

/** 内容层的物理通道；`from` / `to` 只是两端，方向状态见 `forward` / `backward`。 */
export type Passage = {
  from: string;
  to: string;
  fromAnchor: string;
  toAnchor: string;
  forward?: TraversalState;
  backward?: TraversalState;
};

/**
 * World 内的初始 actor 定义。
 *
 * `signature` 是它开局时的形态与外观；`form` 必须写成 `种族:描述`，
 * 之后与穿戴、记忆一起渲染成 appearance。
 */
export type Actor = {
  /**
   * 内容层稳定标识：连接、开场知识等引用角色时用它，不用展示名。
   * 与 `Stage.key` / `ItemDefinition.key` 同义。
   */
  key: string;
  stageKey: string;
  name: string;
  profile: string;
  /**
   * 本局开局注入给该角色的私有简报；只写入 actor memory，不进入 actors 表。
   * 可以承载目标、任务、处境、约束与初始知识，不要求是目标列表。
   */
  openingBriefing?: string;
  /** 开局签名：稳定形态 + 预制外观快照；外观省略时回退到 `form`。 */
  signature: {
    form: string;
    appearance?: string;
  };
  /** 初始穿戴：槽位 → 背包内道具 key；建局时物化为道具实例序号。 */
  equipment?: Partial<Record<EquipmentSlot, string>>;
  /**
   * 属性；省略的字段按 0 补齐。角色只写源属性（`maxHp` / `strength` / `wisdom` /
   * `agility`）：`damage` / `block` 是终值，结算期由源属性现算，写上会被校验拒绝。
   */
  stats: Stats;
  /** 初始当前生命；省略时等于 `stats.maxHp`。`hp` 为 0 就是尸体。 */
  hp?: number;
  /**
   * 内容指认的默认可控角色；每个世界恰好一个（跨实体校验守着）。
   * 建局时玩家端的绑定落到他身上，也是默认读取的观看者。
   */
  isDefaultPlayerActor?: boolean;
  /**
   * 开局是否对旁人隐匿。隐匿中的角色不进同舞台名单、不产生被动观察，
   * 仍能自己行动。
   */
  concealed?: boolean;
  /** 随身携带的道具；建局时物化成 `actor_items` 行。 */
  inventory: readonly ItemDefinition[];
  /**
   * 出身带来的知识标签：读取受限知识时任一命中即可。
   *
   * 建局时随 `World` 物化进 actor 行；它不是运行时状态，内容改了也不回改已建的局。
   * 空/缺省 = 只读无门槛知识。
   */
  knowledgeAccess?: readonly string[];
  /**
   * 成套的技艺：一项技艺可以带几个动作，建局时并入 `actions`。
   *
   * 它只是内容层的分组，不落库、不在运行时存在；物化后剩下的就是动作本身。
   * 同一个动作只能有一个来源：写在 `actions` 里，或者属于某一项技艺。
   */
  proficiencies?: readonly SkillDefinition[];
  /**
   * 开局带上的状态效果：建局时物化进 actor 行，之后以那一行为准。
   *
   * 运行期新增有两条路：舞台的 `apply_status_effect`，与开发期 CLI。`duration` 省略即永久，
   * 非负整数按 actor 回合递减。效果只调整有结算读点的源属性（力量 / 敏捷），写其它字段会
   * 被校验拒绝；`mode` 与词缀同分法，`ops` 是每回合的固定伤害/治疗（DOT/HOT）。
   */
  statusEffects?: readonly StatusEffectInput[];
  /**
   * 该角色声明的行动（含事件动作）；必须显式列出，不给默认值。
   *
   * 武器授予的动作不写在这里；属于某项技艺的动作也只写在技艺里，一个动作只有一个出处。
   */
  actions: readonly DeclaredActionKind[];
};

/**
 * 一项技艺：把几个动作捆在一个名字下的内容单元。
 *
 * 和道具的 `actions` 同形，但道具的授予随穿戴借还，技艺在开局时就变成角色自己的本事。
 * 名字是给内容与读者看的，机制只看 `actions`。
 */
export type SkillDefinition = {
  /** 角色内稳定标识；同一角色下不重复，改 `name` 不影响它。 */
  key: string;
  name: string;
  description: string;
  /** 这项技艺授予的动作；只含无携带者的动作。 */
  actions: readonly DeclaredActionKind[];
};

/**
 * 角色实际固有的动作：自己声明的 ∪ 技艺授予的；建局时按它物化。
 *
 * 唯一性由内容校验负责；这里直接拼接，不做运行时去重或补动作。
 */
export function actorInnateActions(
  actor: Pick<Actor, "actions" | "proficiencies">,
): DeclaredActionKind[] {
  return [...actor.actions, ...(actor.proficiencies ?? []).flatMap((skill) => skill.actions)];
}

/** Actor 的初始道具定义；创建后物化为 `actor_items` 或 `stage_items` 行。 */
export type ItemDefinition = {
  /** 世界内稳定 key；行为与内容判定用它，不用展示名。 */
  key: string;
  name: string;
  /** 一眼可见的样子；单行，与锚点 look 同形。 */
  look: string;
  /** 可选的表面之外特殊信息；不复述 look。 */
  description?: string;
  kind: ItemKind;
  count?: number;
  /** 属性；可省略，未写出的字段按 0 归一。 */
  stats?: Partial<Stats>;
  /** 这个道具授予的动作一次最多指向几个目标；省略时物化为 1。 */
  maxTargets?: number;
  /** 按触发舞台声明的词缀；可省略，创建时归一化为空对象。 */
  affixes?: AffixTriggers;
  /** 道具能提供的槽位动作，穿戴中才借给角色；`use` 由 `affixes.use` 派生，不写在这里。 */
  actions?: readonly CarriedActionKind[];
  /** 材料来源；只有 `material` 可以声明，其它大类声明会被内容校验拒绝。 */
  source?: string;
  /**
   * 这件饰品是否让旁人被动感知（外观推理、同舞台名单与换装广播）；`accessory` 必填，其它大类不得声明。
   * 题材之间饰品的语义不固定（项链 / 植入物），所以由内容表态，引擎不猜。
   */
  participatesInAppearance?: boolean;
};
