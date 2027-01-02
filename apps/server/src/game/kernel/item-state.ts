import type { Stats } from "@ai-trpg/engine/stats";
import type { CarriedActionKind } from "./actor-action";
import type { ItemSeq } from "./addressing/refs";
import type { AffixesByTriggerKind } from "./affixes";
import type { ItemKind } from "./item-kinds";

/**
 * 道具定义（含递归组成项）：内容定义与组成节点共用同一形状。
 * 根部 `components` 表示这件道具由哪些道具组合而成，缺省归一为空数组。
 */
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
  /** 道具能提供的槽位动作，穿戴中才借给角色；`use` / `fit` 由对应词缀派生，不写在这里。 */
  actions?: readonly CarriedActionKind[];
  /** 组成这件道具的道具；每项本身是完整道具，可递归嵌套。 */
  components?: readonly Item[];
  /** 饰品是否参与外观与同舞台名单；`accessory` 必填，其它大类不得声明。 */
  participatesInAppearance?: boolean;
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
  /** 一眼可见的样子；单行。 */
  look: string;
  /** 可选的表面之外特殊信息；不复述 look。 */
  description?: string;
  kind: ItemKind;
  /** 按触发舞台声明的词缀；`strike` / `cleave` / `use` / `fit` 各自独立。 */
  affixes: AffixesByTriggerKind;
  /**
   * 道具的动作清单：只承载槽位动作 `strike` / `cleave`，穿戴中才借给角色。
   * `use` 与 `fit` 由对应词缀派生（持有携带），写进来会被内容校验拒掉。
   */
  actions: readonly CarriedActionKind[];
  /** 归一化后的完整属性；所有大类都携带，未用到的字段为 0。 */
  stats: Stats;
  /**
   * 这个道具授予的动作一次最多指向几个目标；只有声明多目标动作的道具会大于 1，其余恒为 1。
   * 是否需要这个上限由动作自己决定，道具只提供数值。
   */
  maxTargets: number;
  /** 组成这件道具的道具树；无组合为空数组，不进入文本投影。 */
  components: readonly Item[];
}>;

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

/** 特殊道具：无战斗数值，用于剧情与机关。 */
export type SpecialState = ItemBaseState & { kind: "special" };

/** 材料：尸体留下的物理素材；不可穿戴、词缀为空，只能搬运与堆叠。 */
export type MaterialState = ItemBaseState & { kind: "material" };

/** 货币：预留大类，可堆叠、不可穿戴；目前没有价格或交易机制。 */
export type CurrencyState = ItemBaseState & { kind: "currency" };

/** 布景：挂在区域或通路上的具象外观；不可穿戴、不可堆叠、无词缀/动作/属性，也不可转移。 */
export type SceneryState = ItemBaseState & { kind: "scenery" };

export type ItemState =
  | WeaponState
  | ArmorState
  | AccessoryState
  | ConsumableState
  | SpecialState
  | MaterialState
  | CurrencyState
  | SceneryState;

/** 控制面展示与工具枚举用的道具备选：稳定引用配展示名。 */
export type ItemChoice = { seq: ItemSeq; name: string };
