/** 收尾待办的状态：待收尾 / 已处理 / 失败。 */
export type CorpseTaskStatus = "pending" | "done" | "failed";

/**
 * 一次尸体任务：谁死了、由哪次行动触发、收尾做到哪一步。
 *
 * 死亡本身仍由 `hp <= 0` 表达，`death_declared_at` 表示已宣布；
 * 状态只记收尾进度，不重复这两个事实。这张投影不参与「谁该行动」。
 */
export type CorpseTaskState = {
  id: string;
  gameId: string;
  actorId: string;
  actorName: string;
  stageId: string;
  /** 触发这次死亡的 actor；脱离行动轮的死亡为 null。 */
  triggerActorId: string | null;
  triggerActorName: string | null;
  triggerRoundId: string | null;
  triggerActionIndex: number | null;
  /** 致死动作种类：收尾按它还原死因；没有直接杀人动作时为 null。 */
  cause: string | null;
  status: CorpseTaskStatus;
  /** 掉落写进掉落道具的时刻；null 表示还没写。 */
  droppedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  createdAt: string;
};
