import { describe, expect, it } from "vitest";
import { describeStep } from "./stepWords";

/** 我此刻眼前的人：名单里有的按我的称呼写，没起过称呼的写未命名者。 */
const roster = [
  { actorId: "w1", name: "温娜", signatureSeq: 2 },
  { actorId: "g1", name: "未命名者", signatureSeq: 3 },
];

describe("describeStep", () => {
  it("这一局还没有顺位", () => {
    expect(describeStep(null, roster)).toEqual({
      parts: ["顺位没跑起来"],
      hint: "名单里没有人能动",
      idle: true,
    });
  });

  it("顺位在、名单空：没人能行动", () => {
    expect(describeStep([], roster)).toEqual({
      parts: ["没人能行动"],
      hint: "名单里没有人能动",
      idle: true,
    });
  });

  it("一个人：名字与「行动」连写", () => {
    expect(describeStep([{ actorId: "w1" }], roster)).toEqual({
      parts: ["温娜#2 行动"],
      hint: "按下去走他这一步",
      idle: false,
    });
  });

  it("同舞台、我起过称呼与没起过称呼，各写各的", () => {
    expect(describeStep([{ actorId: "g1" }], roster).parts).toEqual(["未命名者#3 行动"]);
  });

  it("不在感知名单里：写 ??，不拿真名填空", () => {
    expect(describeStep([{ actorId: "x9" }], roster).parts).toEqual(["?? 行动"]);
  });

  it("多个车道：名字并列，动词归全句", () => {
    expect(describeStep([{ actorId: "w1" }, { actorId: "x9" }, { actorId: "g1" }], roster)).toEqual(
      {
        parts: ["温娜#2", "??", "未命名者#3", "行动"],
        hint: "按下去走他们这几步",
        idle: false,
      },
    );
  });

  it("重名的段合并：好几个陌生人同时动不排一列问号", () => {
    expect(describeStep([{ actorId: "x9" }, { actorId: "y8" }], roster).parts).toEqual([
      "?? ×2",
      "行动",
    ]);
  });

  it("超过三个人只列前三个，余下的报数", () => {
    expect(
      describeStep([{ actorId: "a" }, { actorId: "b" }, { actorId: "c" }, { actorId: "d" }], roster)
        .parts,
    ).toEqual(["?? ×3", "还有 1 人", "行动"]);
  });
});
