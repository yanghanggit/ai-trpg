import type { ItemState } from "./item-state";

/** 通路的实例身份与寻址。 */
export type StageGateIdentity = {
  /** 本局内唯一标识。 */
  id: string;
  /** 本局内唯一的实体序号。 */
  seq: number;
};

/** 创建后冻结的语义标识；改名不换 key。 */
export type StageGateFrozenFields = Readonly<{
  /** 全剧本唯一的稳定标识：通道端点与移动按它寻址。 */
  key: string;
}>;

/** 运行时状态；展示名、现状与可选布景由内容给初值、运行时可写。 */
export type StageGateRuntimeFields = {
  /** 世界面展示名，全剧本唯一。 */
  name: string;
  /** 可选的通路现状：此刻的状态与变化。 */
  situation?: string;
  /** 可选的布景道具；通路本身不必具象。 */
  scenery?: ItemState;
};

/** 舞台内的通路实体：承载本端的连接身份与文本。 */
export type StageGateState = StageGateIdentity & StageGateFrozenFields & StageGateRuntimeFields;

/** 舞台边的通行状态；sealed 表示两侧在剧情上相连，但当前不能通过。 */
export type PassageState = "open" | "sealed";

/** 一条通道的单个方向：open / sealed 可通行，none 表示这个方向不存在。 */
export type TraversalState = PassageState | "none";
