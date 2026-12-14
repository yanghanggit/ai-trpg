import { describe, expect, it } from "vitest";
import type { DeathReport } from "../src/game/kernel/types";
import { deathReportSchema } from "../src/routes/schemas/corpse-tasks";

/**
 * 报告的响应契约：三段缺口一个都不能在序列化时被吞掉。
 *
 * 样例按 `DeathReport` 标注，字段名由类型检查；比对解析结果，抓 schema 与类型的漂移。
 */
describe("death report schema", () => {
  it("keeps every settlement gap", () => {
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
