import type { ItemKind } from "./item-kinds";
import type { ItemState } from "./item-state";

/** 通路容器当前只允许 scenery；其它大类尚无运行时入口。 */
export const GATE_ITEM_KINDS: ReadonlySet<ItemKind> = new Set(["scenery"]);

/** 通路的实例身份与寻址。 */
export type StageGateIdentity = {
  /** 本局内唯一标识。 */
  id: string;
  /** 本局内唯一的实体序号。 */
  seq: number;
};

/** 创建后冻结的语义标识与展示文本；全局身份路径为 `<stage-key>/<gate-key>`。 */
export type StageGateFrozenFields = Readonly<{
  /** 舞台内稳定标识：通道端点与移动按它寻址。 */
  key: string;
  /** 世界面展示名，只在所属舞台内唯一。 */
  name: string;
}>;

/** 运行时状态：situation 可由 update_gate 整段改写，items 从侧表装配。 */
export type StageGateRuntimeFields = {
  /** 可选的通路现状：此刻的状态与变化。 */
  situation?: string;
  /** 挂载在通路上的全部道具（当前为 scenery 布景），按实体序号排序。 */
  items: ItemState[];
};

/** 舞台内的通路实体：承载本端的连接身份与文本，可挂道具。 */
export type StageGateState = StageGateIdentity & StageGateFrozenFields & StageGateRuntimeFields;

/** 舞台边的通行状态；sealed 表示两侧在剧情上相连，但当前不能通过。 */
export type PassageState = "open" | "sealed";

/** 一条通道的单个方向：open / sealed 可通行，none 表示这个方向不存在。 */
export type TraversalState = PassageState | "none";
