import type { ActorState } from "./actor-state";
import type { StageActionKind } from "./stage-action";
import type { StageGateState } from "./stage-gate";
import type { StageZoneState } from "./stage-zone";

/**
 * 舞台的开场简报：一行「标签：值」；`key` 与 `label` 在舞台内唯一，写什么由内容决定，引擎不解释。
 */
export type StageOpeningBriefingEntry = {
  key: string;
  label: string;
  value: string;
};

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

/** 运行时状态；environment、zones 与 gates 由内容给初值、运行时可写，actors 从侧表装配。 */
export type StageRuntimeFields = {
  environment: string;
  zones: StageZoneState[];
  gates: StageGateState[];
  actors: ActorState[];
};

export type StageState = StageIdentity & StageFrozenFields & StageRuntimeFields;
