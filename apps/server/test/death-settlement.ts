import type { DeathReport } from "../src/game/kernel/types";

/** 死亡报告的断言助手；推进本身走 `settleDeaths`。 */

/** 认领并宣布成功的死者名。 */
export function declaredNames(reports: readonly DeathReport[]): string[] {
  return reports.filter((report) => report.declaration.declared).map(({ actorName }) => actorName);
}

/** 各段没做成的死者与原因，供用例断言「这一具在哪一段失败」。 */
export function failureReasons(
  reports: readonly DeathReport[],
  phase: "announce" | "appearance" | "drop",
): { actorName: string; reason: string }[] {
  return reports.flatMap((report) => {
    const reason =
      phase === "announce"
        ? report.declaration.failure
        : phase === "appearance"
          ? report.settlement?.appearanceFailure
          : report.settlement?.dropFailure;
    return reason === undefined ? [] : [{ actorName: report.actorName, reason }];
  });
}
