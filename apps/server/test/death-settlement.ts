import type { DeathSettlement } from "../src/game/kernel/types";

/** 死亡收尾结果的断言助手；推进本身走 `settleDeaths` / `settleDeathsForAction`。 */

/** 认领并宣布成功的死者名。 */
export function declaredNames(settlements: readonly DeathSettlement[]): string[] {
  return settlements.filter((settlement) => settlement.declared).map(({ actorName }) => actorName);
}

/** 各段没做成的死者与原因，供用例断言「这一具在哪一段失败」。 */
export function failureReasons(
  settlements: readonly DeathSettlement[],
  phase: "announce" | "appearance" | "drop",
): { actorName: string; reason: string }[] {
  const field =
    phase === "announce" ? "failure" : phase === "appearance" ? "appearanceFailure" : "dropFailure";
  return settlements.flatMap((settlement) => {
    const reason = settlement[field];
    return reason === undefined ? [] : [{ actorName: settlement.actorName, reason }];
  });
}
