import type { GameGraph } from "../../features/games/useGameGraph";

/** 编排表的一行：顺位上的一个名次，与它对应的舞台、以及这一行动轮的状态。 */
export type AdvanceRow = {
  actorId: string;
  actorName: string;
  position: number;
  control: "agent" | "player";
  alive: boolean;
  /** 这个角色在这一行动轮上已经落过账。 */
  actedThisRound: boolean;
  /** 他是这一行动轮里空过的（轮到过、没动手）。 */
  emptyThisRound: boolean;
  /** 他现在所在的舞台。 */
  stageId?: string;
  stageName?: string;
  /** 顺位上的下一位就是他。 */
  isNext: boolean;
};

/** 推进面板的读数：编排表 + 行动轮状态，全部由顺位、回合账与图谱导出来。 */
export type AdvanceReadings = {
  hasOrder: boolean;
  /** 最近一笔账所属的行动轮编号；没有顺位时为 0。 */
  roundIndex: number;
  rows: AdvanceRow[];
  /** 点了会被拦住的原因；没有就是能点。 */
  blocked?: string;
  /** 下一次点击会做什么，一句话。 */
  nextStep: string;
};

/**
 * 从图谱与行动轮读出「这一轮怎么走」。
 *
 * 两件事各有出处：`rows` 来自顺位（名次是权威的），`stageName` 来自 actor 的摊位，
 * `actedThisRound` 来自回合账。
 *
 * 按钮能不能点与「会做什么」是两件事：顺位上没人时按钮仍然能点，那一下是收工。
 */
export function advanceReadings(
  graph: GameGraph | undefined,
  round: GameGraph["round"] | undefined,
): AdvanceReadings {
  const order = graph?.order ?? null;
  if (order === null) {
    return {
      hasOrder: false,
      roundIndex: 0,
      rows: [],
      nextStep: "开一条顺位",
    };
  }

  const acted = new Map<string, boolean>();
  for (const row of round?.actors ?? []) {
    acted.set(row.actorId, row.empty);
  }
  const next = order.nextActor;
  const rows: AdvanceRow[] = order.entries.map((entry) => {
    const actor = graph?.actors.find((item) => item.id === entry.actorId);
    const stage = graph?.stages.find((item) => item.id === actor?.stageId);
    return {
      actorId: entry.actorId,
      actorName: entry.actorName,
      position: entry.position,
      control: entry.control,
      alive: entry.alive,
      actedThisRound: acted.has(entry.actorId),
      emptyThisRound: acted.get(entry.actorId) === true,
      ...(stage === undefined ? {} : { stageId: stage.id, stageName: stage.name }),
      isNext: next !== null && next.actorId === entry.actorId,
    };
  });

  const nextStage = rows.find((row) => row.isNext)?.stageName;

  const blocked =
    next === null
      ? undefined
      : next.control === "player"
        ? `轮到 ${next.actorName}：玩家席位由玩家端自己决定`
        : undefined;

  const nextStep =
    next === null
      ? "收工（顺位上没有活着的人）"
      : blocked !== undefined
        ? "停在玩家席位"
        : `NPC ${next.actorName} → 舞台 ${nextStage ?? "（认不出）"}`;

  return {
    hasOrder: true,
    roundIndex: round?.index ?? 1,
    rows,
    ...(blocked === undefined ? {} : { blocked }),
    nextStep,
  };
}
