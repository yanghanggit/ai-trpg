/** 内容定义：建局时物化为数据库行；定义侧用 `key` 相互引用，运行时状态（`*State`）用 id。 */

import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import type { Stats } from "@ai-trpg/engine/stats";
import type {
  CarriedActionKind,
  DeclaredActionKind,
  StageActionKind,
} from "../kernel/actor-action";
import type { AffixesByTriggerKind } from "../kernel/affixes";
import type { EquipmentSlot, ItemKind } from "../kernel/item-kinds";
import type { WorldActionKind } from "../kernel/plan/world";
import type { TraversalState } from "../kernel/stage-gate";
import type { StatusEffectInput } from "../kernel/status-effects";
import type { FunctionPrompts } from "../kernel/world-function";

export type World = {
  contentVersion: string;
  /** 稳定内容标识（剧本 slug）：知识库 collection 用它寻址，改展示名不会断链。 */
  key: string;
  name: string;
  /** 世界的自我设定：本剧本里它是什么、负责什么、什么算收束。 */
  profile: string;
  campaignSetting: string;
  globalRules: string;
  /** 世界职能宪法：每职能一份 system prompt，内容层定档，建局时冻结。 */
  functionPrompts: FunctionPrompts;
  /** 玩法规则覆盖；省略走默认，建局时归一化快照。插件只引用名字与参数。 */
  gameplayRules?: Partial<GameplayRules>;
  stages: readonly Stage[];
  passages: readonly Passage[];
  actors: readonly Actor[];
  /** 开局时已经建立的名字绑定：观察者与对象都用 `Actor.key` 引用。 */
  signatureNames?: readonly WorldSignatureName[];
  /** 开局前到访过但非当前所在的舞台：让角色认出相邻的封门，不改变通行。 */
  visitedStages?: readonly WorldVisitedStage[];
  /** 世界实体可用的动作；必须显式列出。 */
  actions: readonly WorldActionKind[];
};

/** 开局已建立的名字绑定：`observer` / `subject` 用内容 key，`name` 是观察者当前称呼。 */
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

/** 区域定义：舞台内的道具容器；`key` 与 `name` 建局后冻结，只有 `situation` 可被舞台更新。 */
export type StageZone = {
  /** 舞台内稳定标识；全局身份路径为 `<stage-key>/<zone-key>`。 */
  key: string;
  /** 舞台内展示名，所属舞台内唯一。 */
  name: string;
  /** 可选的初始区域现状；建局写入后由舞台回合改写。 */
  situation?: string;
  /** 开局就摆在这个区域里的可拾取道具；建局时物化为 `stage_items.zone_key`。 */
  items?: readonly Item[];
  /** 可选的布景道具：必须属于 scenery 大类，至多一件；建局时物化为 `stage_items.zone_key`。 */
  scenery?: Item;
};

/** 通路定义：与区域平级的舞台连接面；可选挂一件 scenery 布景提供具象外观。 */
export type StageGate = {
  /** 舞台内稳定标识；全局身份路径为 `<stage-key>/<gate-key>`，通道端点与移动按它寻址。 */
  key: string;
  /** 所属舞台内唯一的展示名。 */
  name: string;
  /** 可选的初始通路现状；建局写入后由舞台回合改写。 */
  situation?: string;
  /** 可选的布景道具：必须属于 scenery 大类，至多一件。 */
  scenery?: Item;
};

/**
 * 内容层的舞台开场简报：一行「标签：值」；key 与 label 在舞台内唯一。
 */
export type StageOpeningBriefingEntry = {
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
  /** 舞台内的道具区域，道具挂在其上。 */
  zones?: readonly StageZone[];
  /** 舞台内的通路实体：承载本舞台连接关系的身份与文本。 */
  gates?: readonly StageGate[];
  /** 舞台自身的能力清单；必须显式列出。 */
  actions: readonly StageActionKind[];
  /**
   * 开场时交给舞台的内容输入；写什么由内容决定，第一次回合合成进环境并进入记忆。
   */
  openingBriefing?: readonly StageOpeningBriefingEntry[];
  /** 是否禁止 teleport 进出；普通 move 不受影响。 */
  teleportBlocked?: boolean;
};

/** 内容层的物理通道；`from` / `to` 只是两端，方向状态见 `forward` / `backward`。 */
export type Passage = {
  from: string;
  to: string;
  /** 两端舞台上的通路实体局部 key（舞台内唯一）。 */
  fromGate: string;
  toGate: string;
  forward?: TraversalState;
  backward?: TraversalState;
};

/** 初始角色定义；`signature` 是开局形态与外观。 */
export type Actor = {
  /** 内容层稳定标识；引用角色用它，不用展示名。 */
  key: string;
  stageKey: string;
  name: string;
  profile: string;
  /** 开局注入该角色的私有简报；只写 actor memory，不落 actors 表。 */
  openingBriefing?: string;
  /** 开局签名：稳定形态 + 预制外观快照；外观省略时回退到 `form`。 */
  signature: {
    form: string;
    appearance?: string;
  };
  /** 初始穿戴：槽位 → 背包内道具 key；建局时物化为道具实例序号。 */
  equipment?: Partial<Record<EquipmentSlot, string>>;
  /** 源属性；省略按 0 补齐。`damage` / `block` 是终值，写上会被校验拒绝。 */
  stats: Stats;
  /** 初始当前生命；省略时等于 `stats.maxHp`。`hp` 为 0 就是尸体。 */
  hp?: number;
  /** 默认可控角色；每个世界恰好一个。 */
  isDefaultPlayerActor?: boolean;
  /** 开局对旁人隐匿；仍能自己行动。 */
  concealed?: boolean;
  /** 随身携带的道具；建局时物化成 `actor_items` 行。 */
  inventory: readonly Item[];
  /** 出身带来的知识标签，读取受限知识任一命中即可；建局时冻结，缺省只读无门槛知识。 */
  knowledgeAccess?: readonly string[];
  /** 技艺；建局时并入 `actions`，不落库。同一动作只能有一个来源。 */
  proficiencies?: readonly Skill[];
  /** 开局状态效果；建局时物化进 actor 行，之后以行为准。 */
  statusEffects?: readonly StatusEffectInput[];
  /** 角色声明的行动（含事件动作）；必须显式列出，一个动作只在一个出处声明。 */
  actions: readonly DeclaredActionKind[];
};

/** 技艺：把几个动作捆在一个名字下的内容单元；机制只看 `actions`。 */
export type Skill = {
  /** 角色内稳定标识；同一角色下不重复，改 `name` 不影响它。 */
  key: string;
  name: string;
  description: string;
  /** 这项技艺授予的动作；只含无携带者的动作。 */
  actions: readonly DeclaredActionKind[];
};

/** 角色固有动作：自己的声明 ∪ 技艺授予的；直接拼接，不去重。 */
export function actorInnateActions(
  actor: Pick<Actor, "actions" | "proficiencies">,
): DeclaredActionKind[] {
  return [...actor.actions, ...(actor.proficiencies ?? []).flatMap((skill) => skill.actions)];
}

/** 道具定义；建局物化为 `actor_items` 或 `stage_items` 行。 */
export type Item = {
  /** 世界内稳定 key；行为与内容判定用它，不用展示名。 */
  key: string;
  name: string;
  /** 一眼可见的样子；单行。 */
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
  affixes?: AffixesByTriggerKind;
  /** 道具能提供的槽位动作，穿戴中才借给角色；`use` 由 `affixes.use` 派生，不写在这里。 */
  actions?: readonly CarriedActionKind[];
  /** 材料来源；只有 `material` 可以声明，其它大类声明会被内容校验拒绝。 */
  source?: string;
  /** 饰品是否参与外观与同舞台名单；`accessory` 必填，其它大类不得声明。 */
  participatesInAppearance?: boolean;
};
