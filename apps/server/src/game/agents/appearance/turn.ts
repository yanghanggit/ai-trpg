import type { Database } from "../../../db/pool";
import { type StatusEffectTickResult, visibleEffectsChanged } from "../../status-effects";
import { runAppearanceTask } from "./compose";
import type { AppearanceOptions, AppearanceOutcome } from "./types";

/**
 * 活人的外观：按锁定公式重渲染，覆盖当前记录，并广播这次可见变化。
 *
 * 输入没变（key 相同）就什么都不做：不写库、不广播、不调模型。
 * 外观不再读写记忆，也不再改 system prompt；签名上的 `form` 才是稳定身份。
 */
export async function updateAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: AppearanceOptions,
): Promise<AppearanceOutcome> {
  return runAppearanceTask(db, gameRef, actorRef, { notify: true, label: "外观" }, options);
}

/**
 * 维护性重推：和 `updateAppearance` 走同一条公式，但不写变化事件。
 *
 * 重推的输入没变、结果也不该变，它不是世界里发生的事实；往记忆里贴一条「外观变了」
 * 只会让下一次回合读到假事件。批量维护走这里。
 */
export async function rebuildAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: AppearanceOptions,
): Promise<AppearanceOutcome> {
  return runAppearanceTask(db, gameRef, actorRef, { notify: false, label: "外观重推" }, options);
}

/**
 * 状态效果之后的外观：看得见的集合变了才重算，其余情况返回 null。
 *
 * 与换装同一条路径——都是「别人看见的样子变了」，所以要广播。
 */
export async function refreshAppearanceForEffects(
  db: Database,
  gameRef: string,
  actorRef: string,
  tick: StatusEffectTickResult,
  options: AppearanceOptions,
): Promise<AppearanceOutcome | null> {
  if (!visibleEffectsChanged(tick)) {
    return null;
  }
  return updateAppearance(db, gameRef, actorRef, options);
}

/**
 * 尸体外观：条件已经由死亡收尾写下，这里只做公式的渲染端。
 *
 * 与活人共用同一条路径，差别只在条件（`life === "dead"` 时模板会要求写成尸体）。
 * 失败保留生前那条记录，不补账、不重试；也不写变化事件——宣布阶段已经说过了。
 */
export async function refreshCorpseAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: AppearanceOptions,
): Promise<AppearanceOutcome> {
  return runAppearanceTask(db, gameRef, actorRef, { notify: false, label: "尸体外观" }, options);
}
