import type { Database } from "../../../db/pool";
import { runAppearance } from "./compose";
import type { AppearanceOptions, AppearanceOutcome } from "./types";

/**
 * 默认入口：按状态效果的可见文本重渲染，覆盖当前记录，并广播这次可见变化。
 *
 * 输入没变（key 相同）就什么都不做：不写库、不广播、不调模型。
 * 外观不读写记忆，也不改 system prompt；签名上的 `form` 才是稳定身份。
 */
export async function updateAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: AppearanceOptions,
): Promise<AppearanceOutcome> {
  return runAppearance(
    db,
    gameRef,
    actorRef,
    { visibleState: { kind: "effects" }, notify: true, label: "外观" },
    options,
  );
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
  return runAppearance(
    db,
    gameRef,
    actorRef,
    { visibleState: { kind: "effects" }, notify: false, label: "外观重推" },
    options,
  );
}

/**
 * 状态效果之后的外观：看得见的集合变了才重算，其余情况返回 null。
 * 与换装同一条路径，要广播；要不要重算由调用方判定。
 */
export async function refreshAppearanceForEffects(
  db: Database,
  gameRef: string,
  actorRef: string,
  changed: boolean,
  options: AppearanceOptions,
): Promise<AppearanceOutcome | null> {
  if (!changed) {
    return null;
  }
  return updateAppearance(db, gameRef, actorRef, options);
}
