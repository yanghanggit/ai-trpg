import { describe, expect, it } from "vitest";
import { stepWarning } from "./stepOutcome";

describe("stepWarning", () => {
  it("模型走了终结工具时什么都不提示", () => {
    expect(stepWarning({ ok: true, loopSuccess: true })).toBeUndefined();
  });

  it("没走终结工具时报一句人话，且不否定落账", () => {
    expect(stepWarning({ ok: true, loopSuccess: false })).toContain("最后一次暂存");
  });

  it("没有结果或没这一位时沉默：不是每个作业都有 loop", () => {
    expect(stepWarning(null)).toBeUndefined();
    expect(stepWarning({ ok: true })).toBeUndefined();
  });
});
