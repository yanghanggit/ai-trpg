import { describe, expect, it } from "vitest";
import type { CorpseTaskState } from "../src/game/kernel/corpse-task";
import type { DeathReport } from "../src/game/kernel/death";
import {
  corpseTaskListSchema,
  corpseTaskSchema,
  deathReportSchema,
} from "../src/routes/schemas/corpse-tasks";

/**
 * 收尾相关的响应契约：字段名由类型检查，比对解析结果，抓 schema 与类型的漂移。
 */
describe("corpse settlement schemas", () => {
  const task: CorpseTaskState = {
    id: "task-1",
    gameId: "game-1",
    actorId: "actor-1",
    actorName: "提灯修士",
    stageId: "stage-1",
    triggerActorId: "actor-2",
    triggerActorName: "守烬人",
    triggerRoundId: "order-1",
    triggerActionIndex: 3,
    cause: "strike",
    status: "failed",
    droppedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:00.000Z",
    error: "条件没写成",
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  it("尸体任务的每一格都留得住", () => {
    expect(corpseTaskSchema.parse(task)).toEqual(task);
    expect(corpseTaskListSchema.parse({ corpseTasks: [task] })).toEqual({ corpseTasks: [task] });
  });

  it("可空字段为 null 时不被吞掉", () => {
    const bare: CorpseTaskState = {
      ...task,
      triggerActorId: null,
      triggerActorName: null,
      triggerRoundId: null,
      triggerActionIndex: null,
      cause: null,
      droppedAt: null,
      finishedAt: null,
      error: null,
    };
    expect(corpseTaskSchema.parse(bare)).toEqual(bare);
  });

  it("死亡报告的三段缺口一个都不能少", () => {
    const report: DeathReport = {
      actorName: "提灯修士",
      declaration: { declared: true, failure: "认领失败" },
      settlement: {
        conditionFailure: "条件没写成",
        corpseAppearanceFailure: "外观没推成",
        dropped: ["骨片"],
        dropFailure: "掉落没生成",
      },
    };
    expect(deathReportSchema.parse(report)).toEqual(report);
  });

  it("没跑收尾就没有这一段", () => {
    const report: DeathReport = { actorName: "提灯修士", declaration: { declared: false } };
    expect(deathReportSchema.parse(report)).toEqual(report);
  });
});
