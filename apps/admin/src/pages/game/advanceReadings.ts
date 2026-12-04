import type { GameGraph } from "../../features/games/useGameGraph";

/** 编排表的一行：计划上的一个槽位，与它这一遍的状态。 */
export type AdvanceRow = {
  actorId: string;
  actorName: string;
  /** 名次：槽位在计划里的下标 + 1。 */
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
  /** 计划上的下一位就是他。 */
  isNext: boolean;
};

/** 推进面板的读数：编排表 + 这一遍的状态，全部由顺位与图谱导出来。 */
export type AdvanceReadings = {
  hasOrder: boolean;
  /** 这一局的世界名：world 行要写明是哪个世界在收尾。 */
  worldName?: string;
  rows: AdvanceRow[];
  /** 这一遍的 world 收尾回合推过没有。 */
  worldPushed: boolean;
  /** 每个槽位都走过：这一遍的人都走完了。 */
  allActed: boolean;
  /** 这一遍已经收尾。 */
  closed: boolean;
  /** 点了会被拦住的原因；没有就是能点。 */
  blocked?: string;
  /** 下一次点击会做什么，一句话。 */
  nextStep: string;
};

/**
 * 从图谱与顺位读出「这一遍怎么走」。
 *
 * 两件事各有出处：`rows` 来自计划（次序是权威的），`stageName` 来自 actor 的摊位，
 * `acted` / `empty` / `worldPushed` 来自账——它们已经在投影里折好了。
 *
 * 按钮能不能点与「会做什么」是两件事：计划上没人时按钮仍然能点，那一下是收工。
 */
export function advanceReadings(graph: GameGraph | undefined): AdvanceReadings {
  const order = graph?.order ?? null;
  if (order === null) {
    return {
      hasOrder: false,
      rows: [],
      worldPushed: false,
      allActed: false,
      closed: false,
      nextStep: "开一条顺位",
    };
  }

  const next = order.nextActor;
  const rows: AdvanceRow[] = order.slots.map((slot, index) => {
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
      isNext: next !== null && next.actorId === slot.actorId,
    };
  });

  const allActed = order.worldPending;
  const worldPushed = order.status === "completed";
  const nextStage = rows.find((row) => row.isNext)?.stageName;

  const blocked =
    next === null || allActed
      ? undefined
      : next.control === "player"
        ? `轮到 ${next.actorName}：玩家席位由玩家端自己决定`
        : undefined;

  // 收尾先于「没人了」：每个槽位都走过时 next 也是 null，但下一步是补 world。
  const nextStep = allActed
    ? `world 收尾回合（${graph?.world.name ?? "世界"}）`
    : next === null
      ? "收工（计划上已经没人了）"
      : blocked !== undefined
        ? "停在玩家席位"
        : next.alive
          ? `NPC ${next.actorName} → 舞台 ${nextStage ?? "（认不出）"}`
          : `空回合 ${next.actorName}（已死，时间照走一格）`;

  return {
    hasOrder: true,
    ...(graph?.world.name === undefined ? {} : { worldName: graph.world.name }),
    rows,
    worldPushed,
    allActed,
    closed: allActed || worldPushed,
    ...(blocked === undefined ? {} : { blocked }),
    nextStep,
  };
}
