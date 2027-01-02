import type { CorpseTaskState } from "../game/kernel/corpse-task";
import type { DeathReport, DeathSettlement } from "../game/kernel/death";

/** 一次宣布的结果：报告与收尾任务行；没有收尾执行者时不开任务行。 */
export type DeclaredDeath = {
  report: DeathReport;
  task?: CorpseTaskState;
};

/** 把一次收尾的产物写进死亡报告的收尾段：材料与三段失败。 */
export function recordDeathSettlement(report: DeathReport, settlement: DeathSettlement): void {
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
