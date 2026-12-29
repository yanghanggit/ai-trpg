import type { ItemState } from "./item-state";

/** 区域的实例身份与稳定标识；区域随舞台声明，没有独立实体序号。 */
export type StageZoneIdentity = {
  /** 本局内唯一标识。 */
  id: string;
  /** 舞台内稳定标识；全局身份路径为 `<stage-key>/<zone-key>`。 */
  key: string;
};

/** 创建即冻结的展示名；区域不参与立绘与外观。 */
export type StageZoneFrozenFields = Readonly<{
  /** 世界面展示名，只在所属舞台内唯一。 */
  name: string;
}>;

/** 运行时状态；只有 situation 可由舞台整体改写，items 从侧表装配。 */
export type StageZoneRuntimeFields = {
  /** 可选区域现状：此刻的状态与变化；不复述道具外观。 */
  situation?: string;
  /** 挂在这个区域上的舞台道具，按实体序号排序。 */
  items: ItemState[];
};

/** 舞台内的道具区域：只负责承载道具，不承载外观、立绘或可交互目标。 */
export type StageZoneState = StageZoneIdentity & StageZoneFrozenFields & StageZoneRuntimeFields;
