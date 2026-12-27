import type { CorpseTaskState, DeathReport } from "../../game/kernel/types";

/** 一具尸体的收尾产物：死亡掉落写入的材料与三段的缺口。 */
export type CorpseSettlement = {
  conditionFailure?: string;
  corpseAppearanceFailure?: string;
  /** 这次死亡掉落写入掉落背包的材料名。 */
  dropped: string[];
  dropFailure?: string;
};

/** 一次宣布的结果：报告与收尾任务行；没有收尾执行者时不开任务行。 */
export type DeclaredDeath = {
  report: DeathReport;
  task?: CorpseTaskState;
};

/** 把一次收尾的产物写进报告的收尾段：材料与三段失败。 */
export function applyCorpseSettlement(report: DeathReport, settlement: CorpseSettlement): void {
  report.settlement = {
    dropped: settlement.dropped,
    ...(settlement.conditionFailure === undefined
      ? {}
      : { conditionFailure: settlement.conditionFailure }),
    ...(settlement.corpseAppearanceFailure === undefined
      ? {}
      : { corpseAppearanceFailure: settlement.corpseAppearanceFailure }),
    ...(settlement.dropFailure === undefined ? {} : { dropFailure: settlement.dropFailure }),
  };
}

/** 三段失败的统一写法；没有失败时返回 null。 */
export function corpseFailureText(failures: {
  conditionFailure?: string;
  corpseAppearanceFailure?: string;
  dropFailure?: string;
}): string | null {
  const reasons = [
    failures.conditionFailure,
    failures.corpseAppearanceFailure,
    failures.dropFailure,
  ].filter((reason): reason is string => reason !== undefined);
  return reasons.length === 0 ? null : reasons.join("；");
}
