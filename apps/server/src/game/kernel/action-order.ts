import type { Stats } from "@ai-trpg/engine/stats";

/** 顺位的生命周期：这一遍还在走，或者已经收尾。 */
export type ActionOrderStatus = "active" | "completed";

/** 这一回合由谁执行：引擎跑 agent 循环，还是客户端直接提交一个已决定好的动作。 */
export type ActionOrderControl = "agent" | "player";

/**
 * 两个策略按布局分开；判别符既在 payload 里，也在库上留一列。
 * 读出归一成车道，`line` 是只有一条车道的那种。
 */
export type ActionOrderStrategy = "line" | "lanes";

/**
 * 快照里的一个槽位：它在数组里的下标就是执行次序，不再另存名次。
 *
 * `stats` 是开顺位那一刻的源属性现值（含穿戴与状态效果），只用于排序与留证；
 * 之后的属性变化不回写——快照落库之后没有任何路径会写它。
 */
export type ActionOrderSlot = {
  actorId: string;
  actorName: string;
  stats: Stats;
};

/** 策略 1 · 直线：全员按敏捷拉成的一条直线，客户端顺着数组推。 */
export type LineActionOrderSnapshot = {
  strategy: "line";
  slots: ActionOrderSlot[];
};

/** 一条车道：一个舞台与它自己的一条线。车道之间没有先后，先走完的先空着。 */
export type ActionOrderLane = {
  stageId: string;
  stageName: string;
  slots: ActionOrderSlot[];
};

/**
 * 策略 2 · 分车道：每个舞台一条线，线内按敏捷，线与线之间无序。
 * 车道按舞台序号排只为读出可复现，不构成执行次序。
 */
export type LanesActionOrderSnapshot = {
  strategy: "lanes";
  lanes: ActionOrderLane[];
};

/** 顺位快照：开顺位那一刻写下的人与次序，一次写成、不再更新。 */
export type ActionOrderSnapshot = LineActionOrderSnapshot | LanesActionOrderSnapshot;

/** 账上的一行是哪一层：角色、空回合（也是角色的一回合）、舞台、世界。 */
export type ActionOrderTurnKind = "actor" | "pass" | "stage" | "world";

/** 槽位 + 读出时补的当下事实 + **这一遍**的事实。 */
export type ActionOrderSlotState = Omit<ActionOrderSlot, "stats"> & {
  /** `stats.agility` 的读出投影：客户端只展示这一个数。 */
  agility: number;
  /** 哪条车道；`line` 没有车道，为 null。读出时从布局算，不落库。 */
  laneId: string | null;
  /** 起顺位之后死掉的人留在快照里，但不再被选中。读出时补。 */
  alive: boolean;
  /** 顺位不区分玩家与 agent，只区分谁执行。读出时补。 */
  control: ActionOrderControl;
  /** 这一遍他走过（有 `actor` 或 `pass` 行）。 */
  acted: boolean;
  /** 走过但没动手：那一行是 `pass`。 */
  empty: boolean;
};

/**
 * 一条行动顺位：一份快照 + 从回合账折出来的读数（走得怎么样不存状态）。
 *
 * `clock` 归局：顺位收工、删掉、重开都不影响它。
 */
export type ActionOrderState = {
  strategy: ActionOrderStrategy;
  id: string;
  status: ActionOrderStatus;
  createdAt: string;
  completedAt: string | null;
  /** 读出这一刻的游戏时刻；回合落账时 +1，被拒的回合不动。 */
  clock: number;
  /** 读出这一刻的世界版本：客户端据此判断自己手上的视图过不过期。 */
  gameVersion: number;
  /** 快照（人与次序），按执行次序展开；`line` 的下标即名次。 */
  slots: ActionOrderSlotState[];
  /**
   * 此刻可以推进的人：每条车道第一个还没走过账的槽位。
   * 是一份名单——`line` 只有一条车道，长度因此恒不超过一。
   */
  nextActors: {
    actorId: string;
    actorName: string;
    control: ActionOrderControl;
    /** 已经死了：轮到他也是一回合，但客户端替他记空回合，不替他编动作。 */
    alive: boolean;
    /** 哪条车道；`line` 为 null。 */
    laneId: string | null;
  }[];
  /** 每条车道的槽位都走过、world 还没收：true 时编排补一次 world，它落账即这条顺位收尾。 */
  worldPending: boolean;
  /** 这一遍推过的舞台与次数（从账上折）。舞台只回答「推过没有」，不占次序。 */
  stages: { stageId: string; name: string; turns: number }[];
};
