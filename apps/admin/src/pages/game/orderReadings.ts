import type { GameGraph } from "../../features/games/useGameGraph";

/** 编排表的一行：快照上的一个槽位，与它这一遍的状态。 */
export type OrderRow = {
  actorId: string;
  actorName: string;
  /** 名次：槽位在快照里的下标 + 1。 */
  position: number;
  control: "agent" | "player";
  alive: boolean;
  /** 这个角色在这一遍上已经落过账。 */
  acted: boolean;
  /** 他是这一遍里空过的（轮到过、没动手；死者也算）。 */
  empty: boolean;
  /** 他现在所在的舞台。 */
  stageId?: string;
  stageName?: string;
  /** 哪条车道；`line` 没有车道。 */
  laneId: string | null;
  /** 车道的名字（舞台）；`line` 没有。 */
  laneName?: string;
  /** 名单上轮到他：这一遍该他动。 */
  isNext: boolean;
};

/** 顺位面板的读数：编排表 + 这一遍的状态，全部由顺位与图谱导出来。 */
export type OrderReadings = {
  hasOrder: boolean;
  /** 在跑的那条顺位用的是哪种布局：决定这张表怎么摆。 */
  layout?: "line" | "lanes";
  /** 这一局的世界名：world 行要写明是哪个世界在收尾。 */
  worldName?: string;
  rows: OrderRow[];
  /** 这一遍的 world 收尾回合记过没有。 */
  worldPushed: boolean;
  /** 每个槽位都走过：这一遍的人都走完了。 */
  allActed: boolean;
  /** 推不下去的原因；没有就是名单上还有人能动。 */
  blocked?: string;
  /** 名单上轮到、但要等人拿主意的人。 */
  waiting: string[];
  /** 这一遍此刻站在哪里，一句话；推不下去时看 `blocked`。 */
  state: string;
};

/**
 * 从图谱与顺位读出「这一遍走到哪」。
 *
 * 两件事各有出处：`rows` 来自快照（次序是权威的），`stageName` 来自 actor 的摊位，
 * `acted` / `empty` / `worldPushed` 来自账——它们已经在投影里折好了。
 *
 * `state` 读的是「此刻站在哪里」，不是「下一次点击会做什么」：这一页不推进。
 */
export function orderReadings(graph: GameGraph | undefined): OrderReadings {
  const order = graph?.order ?? null;
  /** 车道的名字就是舞台名：图谱是当下的权威。 */
  const laneNameOf = (stageId: string) =>
    graph?.stages.find((stage) => stage.id === stageId)?.name ??
    order?.stageTurns.find((stage) => stage.stageId === stageId)?.name;
  if (order === null) {
    return {
      hasOrder: false,
      rows: [],
      worldPushed: false,
      allActed: false,
      waiting: [],
      state: "没有进行中的顺位",
    };
  }

  const heads = order.nextActors;
  const rows: OrderRow[] = order.slots.map((slot, index) => {
    const actor = graph?.actors.find((item) => item.id === slot.actorId);
    const stage = graph?.stages.find((item) => item.id === actor?.stageId);
    return {
      actorId: slot.actorId,
      actorName: slot.actorName,
      position: index + 1,
      control: slot.control,
      alive: slot.alive,
      acted: slot.acted,
      empty: slot.empty,
      ...(stage === undefined ? {} : { stageId: stage.id, stageName: stage.name }),
      laneId: slot.laneId,
      ...(slot.laneId === null ? {} : { laneName: laneNameOf(slot.laneId) }),
      isNext: heads.some((head) => head.actorId === slot.actorId),
    };
  });

  const allActed = order.worldTurnPending;
  const worldPushed = order.status === "completed";
  const players = heads.filter((head) => head.alive && head.control === "player");
  const waiting = players.map((head) => head.actorName);
  const stageNameOf = (actorId: string) =>
    rows.find((row) => row.actorId === actorId)?.stageName ?? "（认不出）";

  // 死者照样有一下能点（空回合），所以「什么都做不了」只看活着的那些是不是都在等人。
  const actionable = heads.some((head) => !head.alive || head.control === "agent");
  const blocked =
    heads.length === 0 || allActed || actionable
      ? undefined
      : `名单上只剩下玩家控制的角色：${waiting.join("、")} 由玩家决定`;

  // 收尾先于「没人了」：每个车道的槽位都走过时 heads 也是空的，但这一遍还差 world。
  const planned = heads
    .filter((head) => head.alive && head.control === "agent")
    .map((head) => `agent ${head.actorName} → 舞台 ${stageNameOf(head.actorId)}`);
  const dead = heads
    .filter((head) => !head.alive)
    .map((head) => `空回合 ${head.actorName}（已死，时间照走一格）`);
  const state = worldPushed
    ? "这一遍已收尾：world 收尾记过了"
    : allActed
      ? `每个车道的槽位都走过了，world 收尾还没记（${graph?.world.name ?? "世界"}）`
      : heads.length === 0
        ? "名单上已经没人了：这一遍可以收工"
        : [...planned, ...dead, ...players.map((head) => `等 ${head.actorName} 自己动手`)].join(
            "；",
          );

  return {
    hasOrder: true,
    layout: order.layout,
    ...(graph?.world.name === undefined ? {} : { worldName: graph.world.name }),
    rows,
    worldPushed,
    allActed,
    ...(blocked === undefined ? {} : { blocked }),
    waiting,
    state,
  };
}
