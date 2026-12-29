import type { Stats } from "@ai-trpg/engine/stats";
import type { DeclaredActionKind, StageActionKind } from "./actor-action";
import type { AppearanceState, ConditionState, EquipmentSlots } from "./item-kinds";
import type { ItemState } from "./item-state";
import type { StageAnchorState } from "./stage-anchor";
import type { StageGateState } from "./stage-gate";
import type { StatusEffect, StatusEffectInput } from "./status-effects";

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

/** 运行时状态；environment、anchors 与 gates 由内容给初值、运行时可写，actors 从侧表装配。 */
export type StageRuntimeFields = {
  environment: string;
  anchors: StageAnchorState[];
  gates: StageGateState[];
  actors: ActorState[];
};

export type StageState = StageIdentity & StageFrozenFields & StageRuntimeFields;
