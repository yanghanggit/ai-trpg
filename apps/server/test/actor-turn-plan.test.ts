import { describe, expect, it } from "vitest";
import { ACTOR_ACTIONS } from "../src/game/actions/actor/registry";
import { TURN_LIMITS } from "../src/game/actions/actor/turn-limits";
import { ACTION_KINDS, actionClassOf } from "../src/game/actions/catalog";
import { canonicalizeActorPlan, normalizeActorPlan } from "../src/game/actor-plan/normalize";
import {
  createPlanSession,
  describePlanProgress,
  describeSegmentLock,
} from "../src/game/agents/actor-turn/plan-session";
import { itemSeqOf, signatureSeqOf } from "../src/game/kernel/addressing/refs";

const wait = () => ({ kind: "wait" }) as const;
const say = (message: string) =>
  ({ kind: "say", targetSignatureSeq: signatureSeqOf(2), message }) as const;

describe("turn plan session", () => {
  it("没调 finish_actor_turn 不算提交：已暂存内容只在草稿里，plan 为空", () => {
    const session = createPlanSession();
    session.addAction(wait());

    expect(session.finished).toBe(false);
    expect(session.plan).toBeNull();
    expect(session.draft).toEqual({ actions: [{ kind: "wait" }] });
  });

  it("从没写过任何东西时没有计划和草稿", () => {
    const session = createPlanSession();
    expect(session.plan).toBeNull();
    expect(session.draft).toBeNull();
  });

  it("提交后计划就是提交的那一份，再写要拒绝", () => {
    const session = createPlanSession();
    session.addAction(wait());
    session.finish();

    expect(session.finished).toBe(true);
    expect(session.plan).toEqual({ actions: [{ kind: "wait" }] });
    expect(() => session.addAction(wait())).toThrow("计划已终结");
    expect(() => session.finish()).toThrow("计划已终结");
  });

  it("空计划不成立：原地观望要显式压入 wait", () => {
    expect(() => createPlanSession().finish()).toThrow("计划中没有行动");
  });

  it("对话段与动作段可同车，对话条数另有上限", () => {
    const session = createPlanSession();
    session.addAction(wait());
    for (let index = 0; index < TURN_LIMITS.dialogue; index += 1) {
      session.addAction(say(`第 ${index + 1} 句`));
    }
    // 位置类动作 + 四句对话在同一个计划里。
    expect(session.draft?.actions).toHaveLength(TURN_LIMITS.dialogue + 1);
    expect(() => session.addAction(say("多出来的一句"))).toThrow(
      `本回合最多 ${TURN_LIMITS.dialogue} 句对话`,
    );
  });

  it("动作段四类互斥：跨类拒绝，同类除换装外每类至多一个动作", () => {
    const mixed = createPlanSession();
    mixed.addAction(wait());
    expect(() => mixed.addAction({ kind: "hide" })).toThrow(
      "动作段只能取自身、换装、对外、位置中的一类",
    );

    const duplicated = createPlanSession();
    duplicated.addAction(wait());
    expect(() => duplicated.addAction(wait())).toThrow(
      `本回合位置类最多 ${TURN_LIMITS.position} 个动作`,
    );

    const wear = createPlanSession();
    wear.addAction({ kind: "equip", itemSeqs: [itemSeqOf(1)] });
    wear.addAction({ kind: "unequip", itemSeqs: [itemSeqOf(1)] });
    expect(wear.draft?.actions.map((action) => action.kind)).toEqual(["equip", "unequip"]);
    expect(() => wear.addAction(wait())).toThrow("动作段只能取自身、换装、对外、位置中的一类");
  });

  it("锁定当前动作段类别：对话不锁定，暂存动作后锁定到该类", () => {
    const session = createPlanSession();
    expect(session.lockedSegmentClass).toBeNull();
    session.addAction(say("先说一句"));
    expect(session.lockedSegmentClass).toBeNull();
    session.addAction(wait());
    expect(session.lockedSegmentClass).toBe("position");
    expect(describeSegmentLock(session.lockedSegmentClass)).toContain("动作段已锁定为位置类");
    // 绕过工具表直接提交其它类别仍会被暂存拒绝。
    expect(() => session.addAction({ kind: "hide" })).toThrow("动作段只能取");
  });

  it("同一目标序号重复记称呼是覆盖，不是新增", () => {
    const session = createPlanSession();
    expect(
      session.addIdentity({ targetSignatureSeq: signatureSeqOf(3), name: "卫兵", note: "" }),
    ).toBe("added");
    expect(
      session.addIdentity({
        targetSignatureSeq: signatureSeqOf(3),
        name: "老卫兵",
        note: "左眉有疤",
      }),
    ).toBe("updated");
    expect(session.draft).toEqual({
      actions: [],
      identities: [
        {
          targetSignatureSeq: signatureSeqOf(3),
          name: "老卫兵",
          note: "左眉有疤",
        },
      ],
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
    expect(session.draft?.routes).toEqual([route]);
    expect(session.draft?.routeFailures).toEqual([failure]);
  });

  it("认知有上限：改名、路线与寻路失败共用一份额度", () => {
    const session = createPlanSession();
    for (let index = 0; index < TURN_LIMITS.cognition; index += 1) {
      session.addIdentity({
        targetSignatureSeq: signatureSeqOf(index + 1),
        name: `人${index + 1}`,
        note: "",
      });
    }
    expect(() =>
      session.addIdentity({
        targetSignatureSeq: signatureSeqOf(99),
        name: "多出来的人",
        note: "",
      }),
    ).toThrow(`本回合最多 ${TURN_LIMITS.cognition} 条认知`);
    // 覆盖已有目标序号不算新增，满额时仍然可以改称呼。
    expect(
      session.addIdentity({ targetSignatureSeq: signatureSeqOf(1), name: "改过的人", note: "" }),
    ).toBe("updated");

    const mixed = createPlanSession();
    for (let index = 0; index < TURN_LIMITS.cognition; index += 1) {
      mixed.noteRoute({ fromStageId: "a", toStageId: `b${index}` });
    }
    expect(() => mixed.noteRouteFailure({ toStageRef: "不存在", reason: "unknown_stage" })).toThrow(
      `本回合最多 ${TURN_LIMITS.cognition} 条认知`,
    );
  });

  it("计划是快照：取出来之后再写不会改到已取出的那份", () => {
    const session = createPlanSession();
    session.addAction({ kind: "say", targetSignatureSeq: signatureSeqOf(2), message: "你好" });
    const first = session.draft;
    session.addIdentity({ targetSignatureSeq: signatureSeqOf(2), name: "提灯修士", note: "" });

    expect(first).toEqual({
      actions: [{ kind: "say", targetSignatureSeq: signatureSeqOf(2), message: "你好" }],
    });
    session.finish();
    expect(session.plan?.identities).toEqual([
      { targetSignatureSeq: signatureSeqOf(2), name: "提灯修士", note: "" },
    ]);
  });

  it("工具返回的计划摘要给出已排动作与剩余对话额度", () => {
    const session = createPlanSession();
    session.addAction(say("第一句"));
    expect(describePlanProgress(session.draft)).toBe("当前计划（对话 1/4 句，剩余 3 句）：say→2");

    session.addAction(say("第二句"));
    session.addAction(wait());
    const progress = describePlanProgress(session.draft);
    expect(progress).toContain("对话 2/4 句，剩余 2 句");
    expect(progress).toContain("say→2×2");
    expect(progress).toContain("wait");
  });

  it("计划摘要单列认知条数，不把只有认知的草稿当成空计划", () => {
    const session = createPlanSession();
    session.addIdentity({ targetSignatureSeq: signatureSeqOf(2), name: "提灯修士", note: "" });
    const progress = describePlanProgress(session.draft);
    expect(progress).toContain(`认知 1/${TURN_LIMITS.cognition} 条`);
    expect(progress).toContain("（无动作）");
    expect(progress).not.toContain("（空）");
  });

  it("每个动作都有工具、解析器与类别，每类都有配额", () => {
    expect(Object.keys(ACTOR_ACTIONS).sort()).toEqual([...ACTION_KINDS].sort());
    for (const kind of ACTION_KINDS) {
      const actionClass = actionClassOf(kind);
      expect(["dialogue", "self", "wear", "external", "position"]).toContain(actionClass);
      expect(Object.hasOwn(TURN_LIMITS, actionClass)).toBe(true);
    }
  });
});

describe("actor plan ordering", () => {
  it("对话段恒在动作段之前，段内保持提交顺序", () => {
    const normalized = normalizeActorPlan({
      actions: [
        { kind: "wait" },
        { kind: "say", targetSignatureSeq: signatureSeqOf(2), message: "一" },
        { kind: "announce", message: "二" },
      ],
    });
    expect(normalized.actions.map((action) => action.kind)).toEqual(["say", "announce", "wait"]);
  });
});

describe("canonicalizeActorPlan", () => {
  it("已定稿的计划再定型一次：计划与附注都不变", () => {
    const first = canonicalizeActorPlan(
      { actions: [wait(), say("你好。")] },
      { loopSuccess: true },
    );
    expect(first.plan?.actions.map((action) => action.kind)).toEqual(["say", "wait"]);
    expect(first.orderNote).toBeDefined();

    const second = canonicalizeActorPlan(first.plan, {
      loopSuccess: true,
      ...(first.waitFallbackNote === undefined ? {} : { waitFallbackNote: first.waitFallbackNote }),
    });
    expect(second.plan).toEqual(first.plan);
    expect(second.waitFallbackNote).toEqual(first.waitFallbackNote);
    // 顺序已经归一，不再重算顺序附注；原来的附注由调用方带着走。
    expect(second.orderNote).toBeUndefined();
  });

  it("空计划兜底成 wait 后再定型：不重复算附注", () => {
    const first = canonicalizeActorPlan(null, { loopSuccess: false });
    expect(first.plan).toEqual({ actions: [{ kind: "wait" }] });
    expect(first.waitFallbackNote).toBeDefined();

    const second = canonicalizeActorPlan(first.plan, {
      loopSuccess: false,
      ...(first.waitFallbackNote === undefined ? {} : { waitFallbackNote: first.waitFallbackNote }),
    });
    expect(second.plan).toEqual(first.plan);
    expect(second.waitFallbackNote).toEqual(first.waitFallbackNote);
    expect(second.orderNote).toBeUndefined();
  });
});
