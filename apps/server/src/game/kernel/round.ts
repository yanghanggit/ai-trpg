import type { Stats } from "@ai-trpg/engine/stats";

/** 行动轮的生命周期：进行中或已收轮。 */
export type RoundStatus = "active" | "completed";

/** 这一回合由谁执行：引擎跑 agent 循环，还是客户端直接提交一个已决定好的动作。 */
export type TurnControl = "agent" | "player";

/**
 * 两种布局分开快照形状；判别符既在 payload 里，也在库上留一列。
 * 读出归一成车道，`line` 是只有一条车道的那种。
 */
export type TurnOrderLayout = "line" | "lanes";

/**
 * 快照里的一个槽位：它在数组里的下标就是执行次序，不再另存名次。
 *
 * `stats` 是开轮那一刻的源属性现值（含穿戴与状态效果），只用于排序与留证；
 * 之后的属性变化不回写——快照落库之后没有任何路径会写它。
 */
export type TurnOrderSlot = {
  actorId: string;
  actorName: string;
  stats: Stats;
};

/** 布局 1 · 直线：全员按敏捷拉成的一条直线，客户端顺着数组推。 */
export type LineTurnOrderSnapshot = {
  layout: "line";
  slots: TurnOrderSlot[];
};

/** 一条车道：一个舞台与它自己的一条线。车道之间没有先后，先走完的先空着。 */
export type TurnOrderLane = {
  stageId: string;
  stageName: string;
  slots: TurnOrderSlot[];
};

/**
 * 布局 2 · 分车道：每个舞台一条线，线内按敏捷，线与线之间无序。
 * 车道按舞台序号排只为读出可复现，不构成执行次序。
 */
export type LanesTurnOrderSnapshot = {
  layout: "lanes";
  lanes: TurnOrderLane[];
};

/** 回合顺位：开轮那一刻写下的人与次序，一次写成、不再更新。 */
export type TurnOrderSnapshot = LineTurnOrderSnapshot | LanesTurnOrderSnapshot;

/** 账上的一行是哪一层：角色、空回合（也是角色的一回合）、舞台、世界。 */
export type RoundTurnKind = "actor" | "empty" | "stage" | "world";

/** 槽位 + 读出时补的当下事实 + **这一轮**的事实。 */
export type RoundSlotState = Omit<TurnOrderSlot, "stats"> & {
  /** `stats.agility` 的读出投影：客户端只展示这一个数。 */
  agility: number;
  /** 哪条车道；`line` 没有车道，为 null。读出时从布局算，不落库。 */
  laneId: string | null;
  /** 开轮之后死掉的人留在快照里，但不再被选中。读出时补。 */
  alive: boolean;
  /** 回合顺位不区分玩家与 agent，只区分谁执行。读出时补。 */
  control: TurnControl;
  /** 这一轮他走过（有 `actor` 或 `empty` 行）。 */
  acted: boolean;
  /** 走过但没动手：那一行是 `empty`。 */
  empty: boolean;
};

/**
 * 一个行动轮：一份快照 + 从回合账折出来的读数（走得怎么样不存状态）。
 *
 * 两个时钟都归局：`turnClock` 按落账回合走一格，收轮、删掉、重开都不影响它；
 * `roundClock` 只在收轮时走一格。
 */
export type RoundState = {
  layout: TurnOrderLayout;
  id: string;
  status: RoundStatus;
  createdAt: string;
  completedAt: string | null;
  /** 回合时刻：回合落账时 +1，被拒的回合不动。 */
  turnClock: number;
  /** 行动轮时刻：收轮时 +1，开轮与删除不动。 */
  roundClock: number;
  /** 读出这一刻的世界版本：客户端据此判断自己手上的视图过不过期。 */
  gameVersion: number;
  /** 快照（人与次序），按执行次序展开；`line` 的下标即名次。 */
  slots: RoundSlotState[];
  /**
   * 此刻可以推进的人：每条车道第一个还没走过账的槽位。
   * 是一份名单——`line` 只有一条车道，长度因此恒不超过一。
   */
  nextActors: {
    actorId: string;
    actorName: string;
    control: TurnControl;
    /** 已经死了：轮到他也是一回合，但客户端替他记空回合，不替他编动作。 */
    alive: boolean;
    /** 哪条车道；`line` 为 null。 */
    laneId: string | null;
  }[];
  /** 每条车道的槽位都走过、world 还没收：true 时编排补一次 world，它落账即收轮。 */
  worldTurnPending: boolean;
  /** 这一轮推过的舞台与次数（从账上折）。舞台只回答「推过没有」，不占次序。 */
  stageTurns: { stageId: string; name: string; turns: number }[];
};
