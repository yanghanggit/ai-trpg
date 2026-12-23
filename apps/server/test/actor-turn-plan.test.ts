import { describe, expect, it } from "vitest";
import { ACTION_KINDS } from "../src/game/actions";
import { ACTOR_ACTIONS, createPlanSession } from "../src/game/agents/actor-turn";
import { describePlanProgress } from "../src/game/agents/actor-turn/plan-session";
import { signatureSeqOf } from "../src/game/kernel/addressing";
import {
  MAX_COGNITION_PER_TURN,
  MAX_DIALOGUE_ACTIONS_PER_TURN,
  MAX_NON_DIALOGUE_ACTIONS_PER_TURN,
} from "../src/game/kernel/limits";

const wait = () => ({ kind: "wait" }) as const;
const say = (message: string) =>
  ({ kind: "say", targetSignatureSeq: signatureSeqOf(2), message }) as const;

describe("turn plan session", () => {
  it("没提交也保留已暂存的行动：轮次用尽时计划不丢", () => {
    const session = createPlanSession();
    session.addAction(wait());

    // 模型忘了调 finish_turn：计划仍然是刚才那一条，而不是空计划。
    expect(session.finished).toBe(false);
    expect(session.plan).toEqual({ actions: [{ kind: "wait" }] });
  });

  it("从没写过任何东西时没有计划", () => {
    expect(createPlanSession().plan).toBeNull();
  });

  it("提交后计划就是提交的那一份，再写要拒绝", () => {
    const session = createPlanSession();
    session.addAction(wait());
    session.finish();

    expect(session.finished).toBe(true);
    expect(() => session.addAction(wait())).toThrow("计划已收尾");
    expect(() => session.finish()).toThrow("计划已收尾");
  });

  it("空计划与超过条数上限都不成立", () => {
    expect(() => createPlanSession().finish()).toThrow("计划中没有行动");

    const session = createPlanSession();
    for (let index = 0; index < MAX_NON_DIALOGUE_ACTIONS_PER_TURN; index += 1) {
      session.addAction(wait());
    }
    expect(() => session.addAction(wait())).toThrow(
      `本轮最多 ${MAX_NON_DIALOGUE_ACTIONS_PER_TURN} 个非对话动作`,
    );
  });

  it("对话动作不占非对话名额，两类各自有上限", () => {
    const session = createPlanSession();
    session.addAction(wait());
    for (let index = 0; index < MAX_DIALOGUE_ACTIONS_PER_TURN; index += 1) {
      session.addAction(say(`第 ${index + 1} 句`));
    }
    // 一个非对话动作 + 四句对话可以同在一个计划里。
    expect(session.plan?.actions).toHaveLength(MAX_DIALOGUE_ACTIONS_PER_TURN + 1);
    expect(() => session.addAction(say("多出来的一句"))).toThrow(
      `本轮最多 ${MAX_DIALOGUE_ACTIONS_PER_TURN} 句对话`,
    );
    // 对话不占用那个名额：再塞一个非对话动作仍然被拒。
    expect(() => session.addAction(wait())).toThrow(
      `本轮最多 ${MAX_NON_DIALOGUE_ACTIONS_PER_TURN} 个非对话动作`,
    );
  });

  it("同一目标序号重复记称呼是覆盖，不是新增", () => {
    const session = createPlanSession();
    expect(session.addIdentity({ targetSignatureSeq: signatureSeqOf(3), name: "卫兵" })).toBe(
      "added",
    );
    expect(session.addIdentity({ targetSignatureSeq: signatureSeqOf(3), name: "老卫兵" })).toBe(
      "updated",
    );
    expect(session.plan).toEqual({
      actions: [],
      identities: [{ targetSignatureSeq: signatureSeqOf(3), name: "老卫兵" }],
    });
  });

  it("同一条路线问题只记一次，失败路线同理", () => {
    const session = createPlanSession();
    const route = { fromStageId: "a", toStageId: "b" };
    expect(session.noteRoute(route)).toBe(true);
    expect(session.noteRoute(route)).toBe(false);

    const failure = { toStageRef: "不存在的地方", reason: "unknown_stage" } as const;
    expect(session.noteRouteFailure(failure)).toBe(true);
    expect(session.noteRouteFailure(failure)).toBe(false);
    expect(session.plan?.routes).toEqual([route]);
    expect(session.plan?.routeFailures).toEqual([failure]);
  });

  it("认知有上限：改名、路线与寻路失败共用一份额度", () => {
    const session = createPlanSession();
    for (let index = 0; index < MAX_COGNITION_PER_TURN; index += 1) {
      session.addIdentity({
        targetSignatureSeq: signatureSeqOf(index + 1),
        name: `人${index + 1}`,
      });
    }
    expect(() =>
      session.addIdentity({ targetSignatureSeq: signatureSeqOf(99), name: "多出来的人" }),
    ).toThrow(`本轮最多 ${MAX_COGNITION_PER_TURN} 条认知`);
    // 覆盖已有目标序号不算新增，满额时仍然可以改称呼。
    expect(session.addIdentity({ targetSignatureSeq: signatureSeqOf(1), name: "改过的人" })).toBe(
      "updated",
    );

    const mixed = createPlanSession();
    for (let index = 0; index < MAX_COGNITION_PER_TURN; index += 1) {
      mixed.noteRoute({ fromStageId: "a", toStageId: `b${index}` });
    }
    expect(() => mixed.noteRouteFailure({ toStageRef: "不存在", reason: "unknown_stage" })).toThrow(
      `本轮最多 ${MAX_COGNITION_PER_TURN} 条认知`,
    );
  });

  it("计划是快照：取出来之后再写不会改到已取出的那份", () => {
    const session = createPlanSession();
    session.addAction({ kind: "say", targetSignatureSeq: signatureSeqOf(2), message: "你好" });
    const first = session.plan;
    session.addIdentity({ targetSignatureSeq: signatureSeqOf(2), name: "提灯修士" });

    expect(first).toEqual({
      actions: [{ kind: "say", targetSignatureSeq: signatureSeqOf(2), message: "你好" }],
    });
    expect(session.plan?.identities).toEqual([
      { targetSignatureSeq: signatureSeqOf(2), name: "提灯修士" },
    ]);
  });

  it("工具返回的计划摘要给出已排动作与剩余对话额度", () => {
    const session = createPlanSession();
    session.addAction(say("第一句"));
    expect(describePlanProgress(session.plan)).toBe("当前计划（对话 1/4 句，剩余 3 句）：say→2");

    session.addAction(say("第二句"));
    session.addAction(wait());
    const progress = describePlanProgress(session.plan);
    expect(progress).toContain("对话 2/4 句，剩余 2 句");
    expect(progress).toContain("say→2×2");
    expect(progress).toContain("wait");
  });

  it("每个动作都有工具与解析器，一个不漏", () => {
    // 编译期由 `Record<ActionKind, …>` 保证；这里再确认运行时表与 kind 清单同长。
    expect(Object.keys(ACTOR_ACTIONS).sort()).toEqual([...ACTION_KINDS].sort());
  });
});
