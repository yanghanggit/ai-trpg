import type { CorpseTaskState, DeathReport } from "../../game";

/** 一具已宣布的尸体的收尾产物：情景条件、尸体外观与掉落各自的缺口。 */
export type DeathWork = {
  conditionFailure?: string;
  corpseAppearanceFailure?: string;
  /** 这次写进尸体的材料名。 */
  dropped: string[];
  dropFailure?: string;
};

/** 一次宣布的结果：报告、任务行与致死方式；收尾由调用方决定同步跑还是入队。 */
export type DeclaredDeath = {
  report: DeathReport;
  task: CorpseTaskState;
  cause: string | null;
};

/** 把一次收尾的产物写进报告的收尾段：材料与三段失败。 */
export function applyDeathWork(report: DeathReport, work: DeathWork): void {
  report.settlement = {
    dropped: work.dropped,
    ...(work.conditionFailure === undefined ? {} : { conditionFailure: work.conditionFailure }),
    ...(work.corpseAppearanceFailure === undefined
      ? {}
      : { corpseAppearanceFailure: work.corpseAppearanceFailure }),
    ...(work.dropFailure === undefined ? {} : { dropFailure: work.dropFailure }),
  };
}

/** 三段失败的统一写法；没有失败时返回 null。 */
export function deathFailureText(failures: {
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
