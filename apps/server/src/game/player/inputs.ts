import type { DialogueJudge } from "../agents/dialogue-audit";
import type { EquipmentSlot } from "../kernel/types";
import type { SettleActorPlanOptions } from "../settle-plan";

/**
 * `player*` 便捷入口里的输入形状。
 *
 * 传输层不用它们：路由与两条 CLI 发的是 `PlayerTurnRequest`（`./request.ts`），
 * 那里是玩家视角的引用（真名、`#编号` 或 id），由引擎归一。这里的类型只服务
 * 进程内直接驱动一个动作的调用方（测试与调试）。
 */
export type PlayerTalkInput = {
  message: string;
  targetActorRef: string;
};

export type PlayerAnnounceInput = {
  message: string;
};

/** 跨舞台传音；`targetActorName` 必须是真名，不接受引用或 id。 */
export type PlayerCallInput = {
  message: string;
  targetActorName: string;
};

export type PlayerMoveInput = {
  /** 舞台 id、名字或 `#编号`。 */
  targetStageRef: string;
  /** 本端通道口；省略时按唯一通道推导。 */
  fromAnchor?: string;
};

export type PlayerTeleportInput = {
  /** 目标舞台的真名；`#编号` 与 id 都不接受，服务端只按名字解析舞台。 */
  targetStageRef: string;
};

export type PlayerStrikeInput = {
  targetActorRef: string;
};

export type PlayerBrawlInput = {
  targetActorRef: string;
};

export type PlayerStealInput = {
  targetActorRef: string;
  itemName: string;
};

export type PlayerInspectInput = {
  targetActorRef: string;
};

export type PlayerLootInput = {
  targetActorRef: string;
  /** 省略表示搜刮尸体身上的全部道具。 */
  itemNames?: string[];
};

export type PlayerGiveInput = {
  targetActorRef: string;
  itemName: string;
};

export type PlayerPickupInput = {
  targetAnchor: string;
  itemName: string;
};

export type PlayerEquipInput = {
  /** 一次可以给多件，各占自己大类对应的那个槽。 */
  itemNames: string[];
};

export type PlayerUnequipInput = {
  /** 与 `slots` 至少给一个，可以混着给：两种写法指的都是槽。 */
  itemNames?: string[];
  slots?: EquipmentSlot[];
};

export type PlayerUseInput = {
  itemName: string;
  targetActorRef?: string;
  targetStageName?: string;
  targetAnchor?: string;
};

/** 对上：一件自己带着的道具 + 当前舞台的一个锚点。 */
export type PlayerFitInput = {
  itemName: string;
  targetAnchor: string;
};

/** 玩家替自己控制的角色记下一个名字；与模型侧的名字更新走同一份计划。 */
export type PlayerRecognizeInput = {
  /** 目标引用：真名或 `#编号`；玩家入口仍走控制面。 */
  targetActorRef: string;
  /** 角色当前想怎么称呼对方；不必是真名。 */
  name: string;
};

/** 玩家入口的依赖：结算的那份，加上台词审核器——审核发生在结算之前。 */
export type PlayerActionOptions = SettleActorPlanOptions & { judge?: DialogueJudge };
