import { ApiError } from "@ai-trpg/api-client/errors";
import { JobFailure } from "@ai-trpg/api-client/job";
import { describe, expect, it } from "vitest";
import { describeApiError, describeApiFailure } from "./describeApiError";

describe("describeApiFailure", () => {
  it("4xx：引擎按规则拒绝了这一步，原话照说", () => {
    const failure = describeApiFailure(new ApiError(400, { message: "这个角色不会换装" }));

    expect(failure).toEqual({ message: "这个角色不会换装", kind: "rejected" });
  });

  it("5xx 与没有 message 的响应算设施问题", () => {
    expect(describeApiFailure(new ApiError(500, {}))).toEqual({
      message: "请求失败（HTTP 500）",
      kind: "unavailable",
    });
  });

  it("回合作业失败按失败码分类；连不上、超时算设施问题", () => {
    expect(describeApiFailure(new JobFailure("model_failed", "模型调用失败")).kind).toBe(
      "unavailable",
    );
    expect(describeApiFailure(new JobFailure("dialogue_blocked", "这个世界没有手机。")).kind).toBe(
      "rejected",
    );
    expect(
      describeApiFailure(new JobFailure("dialogue_audit_unavailable", "审核暂不可用")).kind,
    ).toBe("unavailable");
    expect(describeApiFailure(new JobFailure("stale_view", "视图已过期")).kind).toBe("unavailable");
    expect(describeApiFailure(new TypeError("fetch failed")).kind).toBe("unavailable");
    expect(describeApiFailure(new Error("回合超时")).kind).toBe("unavailable");
  });

  it("只要一句话的地方拿到的是同一句", () => {
    expect(describeApiError(new ApiError(404, { message: "没有这一局" }))).toBe("没有这一局");
  });
});
