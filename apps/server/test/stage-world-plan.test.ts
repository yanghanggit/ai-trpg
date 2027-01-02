import { describe, expect, it } from "vitest";
import { createStagePlanSession } from "../src/game/agents/stage-turn/plan-session";
import { createWorldPlanSession } from "../src/game/agents/world-turn/plan-session";
import { stageSeqOf } from "../src/game/kernel/addressing/refs";

describe("stage plan session", () => {
  it("environment 是快照：同一回合写两次只留后一次", () => {
    const session = createStagePlanSession();
    session.setEnvironment("地上有灰。");
    session.setEnvironment("地上有灰，还有一串新脚印。");
    expect(session.plan).toEqual({
      actions: [{ kind: "submit_environment", environment: "地上有灰，还有一串新脚印。" }],
    });
  });

  it("写入即落账：没调 finish_stage_turn 也不会丢", () => {
    const session = createStagePlanSession();
    session.setEnvironment("门开着。");
    expect(session.plan?.actions).toHaveLength(1);
  });

  it("一次都没写时没有计划；显式提交空计划是合法的 no-op", () => {
    const empty = createStagePlanSession();
    expect(empty.plan).toBeNull();
    empty.finish();
    expect(empty.plan).toEqual({ actions: [] });
  });

  it("终结后不能再写，也不能重复终结", () => {
    const session = createStagePlanSession();
    session.finish();
    expect(() => session.setEnvironment("迟到的环境。")).toThrow("计划已终结");
    expect(() => session.addNotification("迟到的报告。")).toThrow("计划已终结");
    expect(() =>
      session.addStatusEffect({
        kind: "add_status_effect",
        targetActorKey: "actor-a",
        statusEffect: { key: "wet", name: "淋湿", content: "淋湿。", duration: 2 },
      }),
    ).toThrow("计划已终结");
    expect(() => session.addPassage(stageSeqOf(1))).toThrow("计划已终结");
    expect(() =>
      session.addZone({ kind: "update_zone", targetZoneKey: "late", situation: "迟到。" }),
    ).toThrow("计划已终结");
    expect(() => session.finish()).toThrow("计划已终结");
  });

  it("world 通知是快照：同一回合写两次只留后一次", () => {
    const session = createStagePlanSession();
    session.addNotification("第一条报告。");
    session.addNotification("第二条报告。");
    expect(session.plan).toEqual({
      actions: [{ kind: "notify_world", notification: "第二条报告。" }],
    });
  });

  it("有上限的动作在写入时就拒绝", () => {
    const passages = createStagePlanSession();
    passages.addPassage(stageSeqOf(1));
    expect(() => passages.addPassage(stageSeqOf(2))).toThrow("本回合最多打开一条通道");
  });

  it("区域写入不设每回合条数上限", () => {
    const session = createStagePlanSession();
    session.addZone({ kind: "update_zone", targetZoneKey: "zone-0", situation: "第一处。" });
    session.addZone({
      kind: "update_zone",
      targetZoneKey: "another-zone",
      situation: "第二处。",
    });
    expect(session.plan?.actions).toHaveLength(2);
  });

  it("施予不设条数上限：同一个人也可以被施予多次", () => {
    const session = createStagePlanSession();
    for (const [targetActorKey, name] of [
      ["actor-a", "淋湿"],
      ["actor-a", "发冷"],
      ["actor-b", "淋湿"],
    ] as const) {
      session.addStatusEffect({
        kind: "add_status_effect",
        targetActorKey,
        statusEffect: { key: name, name, content: `${name}。`, duration: 2 },
      });
    }
    expect(session.plan?.actions).toHaveLength(3);
  });
});

describe("world plan session", () => {
  it("同一舞台的通知后一次覆盖前一次，不同舞台各自保留", () => {
    const session = createWorldPlanSession();
    session.add({ kind: "notify_stage", stageSeq: stageSeqOf(1), content: "第一版" });
    session.add({ kind: "notify_stage", stageSeq: stageSeqOf(2), content: "给二号台" });
    session.add({ kind: "notify_stage", stageSeq: stageSeqOf(1), content: "第二版" });
    expect(session.plan).toEqual({
      actions: [
        { kind: "notify_stage", stageSeq: stageSeqOf(1), content: "第二版" },
        { kind: "notify_stage", stageSeq: stageSeqOf(2), content: "给二号台" },
      ],
    });
  });

  it("终结后不能再写，也不能重复终结", () => {
    const done = createWorldPlanSession();
    done.finish();
    expect(() =>
      done.add({ kind: "notify_stage", stageSeq: stageSeqOf(1), content: "迟到的通知" }),
    ).toThrow("计划已终结");
    expect(() => done.finish()).toThrow("计划已终结");
  });

  it("没写也没提交就没有计划，空提交才是合法 no-op", () => {
    expect(createWorldPlanSession().plan).toBeNull();
    const session = createWorldPlanSession();
    session.finish();
    expect(session.plan).toEqual({ actions: [] });
  });
});
