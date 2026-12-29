import type { ItemState } from "./item-state";

/** 锚点的实例身份与寻址。 */
export type StageAnchorIdentity = {
  /** 本局内唯一标识。 */
  id: string;
  /** 本局内唯一的实体序号。 */
  seq: number;
  /** 本舞台内的稳定标识：道具挂在它上面，改名不换 key。 */
  key: string;
};

/** 创建后冻结的外观，用作立绘源。 */
export type StageAnchorFrozenFields = Readonly<{
  /** 整段文本；创建后不再改写。 */
  look: string;
}>;

/** 运行时状态；展示名、描述与现状可被舞台改写，items 从侧表装配。 */
export type StageAnchorRuntimeFields = {
  /** 世界面展示名，舞台内唯一。 */
  name: string;
  /** 可选的表面之外特殊信息；长期成立的稳定事实，不复述 look。 */
  description?: string;
  /** 可选的锚点现状：此刻的状态与变化，不复述 look。 */
  situation?: string;
  /** 挂在这个锚点上的舞台道具，按实体序号排序。 */
  items: ItemState[];
};

/** 舞台内的可交互锚点：只是可供性索引，不承载效果；`use` 只从当前舞台的锚点里选。 */
export type StageAnchorState = StageAnchorIdentity &
  StageAnchorFrozenFields &
  StageAnchorRuntimeFields;

/** 舞台边的通行状态；sealed 表示两侧在剧情上相连，但当前不能通过。 */
export type PassageState = "open" | "sealed";

/** 一条通道的单个方向：open / sealed 可通行，none 表示这个方向不存在。 */
export type TraversalState = PassageState | "none";
