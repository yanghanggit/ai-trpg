import type { ActionOrderEntryState, ActionOrderState } from "../kernel/types";

/**
 * 谁快轮到：回合计数最少者，同值取名次靠前（条目已按名次升序，故保留先遇到的）。
 *
 * 纯函数，只看计数：能不能轮到他由调用方先筛成 `eligible`。服务端与客户端拿同一份
 * 计数算出同一个结果，这条定义就是「期望」与「偏离」的基准。
 */
export function nextEntry(
  entries: readonly ActionOrderEntryState[],
  eligible: ReadonlySet<string>,
): ActionOrderEntryState | null {
  let picked: ActionOrderEntryState | undefined;
  for (const entry of entries) {
    if (!eligible.has(entry.actorId)) {
      continue;
    }
    if (picked === undefined || entry.turnsTaken < picked.turnsTaken) {
      picked = entry;
    }
  }
  return picked ?? null;
}

/**
 * 这一轮是不是人人都动过：活人计数齐平，且不是全零（那是还没开始）。
 *
 * 与“谁该动”分开：它只回答“本轮是否可以收尾”。world 占位回合用它决定
 * 什么时候记一条 world 账，把行动轮推到下一轮。
 */
export function roundComplete(order: Pick<ActionOrderState, "entries"> | null): boolean {
  if (order === null) {
    return false;
  }
  const counts = order.entries.filter((entry) => entry.alive).map((entry) => entry.turnsTaken);
  if (counts.length === 0) {
    return false;
  }
  const first = counts[0] ?? 0;
  return first > 0 && counts.every((count) => count === first);
}
